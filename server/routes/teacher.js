const express = require('express');
const multer = require('multer');
const XLSX = require('xlsx');
const path = require('node:path');
const fs = require('node:fs');
const { db, hashSecret, runTransaction } = require('../db');
const { requireTeacher } = require('../auth');
const { calculateLevelProgress, getLevelRules, getTodayDateString } = require('../level');

const router = express.Router();
router.use(requireTeacher);

const UPLOADS_DIR = path.join(__dirname, '..', '..', 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const memoryUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

const imageStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase() || '.png';
    const safeExt = ['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext) ? ext : '.png';
    cb(null, `product_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${safeExt}`);
  },
});

const imageUpload = multer({
  storage: imageStorage,
  limits: { fileSize: 5 * 1024 * 1024 },
});

function formatStudentRow(row) {
  const levelInfo = calculateLevelProgress(row.exp);
  return {
    id: row.id,
    studentNumber: row.student_number,
    name: row.name,
    balance: row.balance,
    exp: row.exp,
    level: levelInfo.level,
    levelInfo,
    roleId: row.role_id,
    roleName: row.role_name || null,
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
  };
}

// ==================== 학생 관리 ====================

router.get('/students', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT s.*, r.name AS role_name
       FROM students s
       LEFT JOIN roles r ON s.role_id = r.id
       ORDER BY CAST(s.student_number AS INTEGER) ASC, s.student_number ASC`
    )
    .all();

  return res.json({ students: rows.map(formatStudentRow) });
});

router.get('/students/template', (_req, res) => {
  const wsData = [
    ['학생번호', '이름', 'PIN', '초기잔액', '역할'],
    ['10101', '김민준', '1234', 100, '칠판 지우개'],
    ['10102', '이서연', '5678', 100, '에너지 지킴이'],
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(wsData);
  XLSX.utils.book_append_sheet(wb, ws, '학생목록');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  res.setHeader('Content-Disposition', 'attachment; filename="student_template.xlsx"');
  return res.send(buf);
});

router.post('/students', (req, res) => {
  const studentNumber = String(req.body?.studentNumber || '').trim();
  const name = String(req.body?.name || '').trim();
  const pin = String(req.body?.pin || '').trim();
  const initialBalance = Math.max(0, Math.floor(Number(req.body?.balance || 0)));
  const roleId = req.body?.roleId ? Number(req.body.roleId) : null;

  if (!studentNumber || !name) {
    return res.status(400).json({ error: '학생 번호와 이름은 필수입니다.' });
  }
  if (!/^\d{4}$/.test(pin)) {
    return res.status(400).json({ error: 'PIN은 4자리 숫자여야 합니다.' });
  }

  const dup = db
    .prepare('SELECT id FROM students WHERE student_number = ?')
    .get(studentNumber);
  if (dup) {
    return res.status(409).json({ error: `이미 등록된 학생 번호(${studentNumber})입니다.` });
  }

  if (roleId) {
    const role = db.prepare('SELECT id FROM roles WHERE id = ?').get(roleId);
    if (!role) {
      return res.status(400).json({ error: '선택한 역할을 찾을 수 없습니다.' });
    }
  }

  const pinHash = hashSecret(pin);
  const created = runTransaction(() => {
    const info = db
      .prepare(
        'INSERT INTO students (student_number, name, pin_hash, balance, role_id) VALUES (?, ?, ?, ?, ?)'
      )
      .run(studentNumber, name, pinHash, initialBalance, roleId);
    const studentId = Number(info.lastInsertRowid);
    if (initialBalance > 0) {
      db.prepare(
        `INSERT INTO currency_logs (student_id, amount, balance_after, reason, log_type)
         VALUES (?, ?, ?, ?, 'grant')`
      ).run(studentId, initialBalance, initialBalance, '초기 잔액 지급');
    }
    return studentId;
  });

  const row = db
    .prepare('SELECT s.*, r.name AS role_name FROM students s LEFT JOIN roles r ON s.role_id = r.id WHERE s.id = ?')
    .get(created);
  return res.status(201).json({ student: formatStudentRow(row) });
});

router.post('/students/import', memoryUpload.single('file'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: '업로드할 엑셀 또는 CSV 파일을 선택해주세요.' });
  }

  try {
    const workbook = XLSX.read(req.file.buffer, { type: 'buffer' });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) {
      return res.status(400).json({ error: '파일에 시트가 없습니다.' });
    }
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets[firstSheetName], { defval: '' });
    if (rows.length === 0) {
      return res.status(400).json({ error: '등록할 학생 데이터가 비어 있습니다.' });
    }

    const pick = (obj, keys) => {
      for (const k of keys) {
        if (obj[k] !== undefined && String(obj[k]).trim() !== '') {
          return String(obj[k]).trim();
        }
      }
      return '';
    };

    const roles = db.prepare('SELECT id, name FROM roles').all();
    const roleMap = new Map(roles.map((r) => [r.name.trim(), r.id]));

    let added = 0;
    const skipped = [];

    runTransaction(() => {
      for (let idx = 0; idx < rows.length; idx++) {
        const raw = rows[idx];
        const studentNumber = pick(raw, ['학생번호', '번호', '학번', 'studentNumber', 'student_number']);
        const name = pick(raw, ['이름', '성명', '학생이름', 'name']);
        const rawPin = pick(raw, ['PIN', 'pin', '비밀번호']);
        const pin = rawPin.padStart(4, '0');
        const balance = Math.max(0, Math.floor(Number(pick(raw, ['초기잔액', '잔액', '화폐', 'balance']) || 0)));
        const roleName = pick(raw, ['역할', '배정역할', 'role']);

        if (!studentNumber || !name) {
          skipped.push({ row: idx + 2, reason: '학생번호 또는 이름 누락' });
          continue;
        }
        if (!/^\d{4}$/.test(pin)) {
          skipped.push({ row: idx + 2, studentNumber, reason: 'PIN은 4자리 숫자여야 함' });
          continue;
        }
        const exists = db
          .prepare('SELECT id FROM students WHERE student_number = ?')
          .get(studentNumber);
        if (exists) {
          skipped.push({ row: idx + 2, studentNumber, reason: '이미 존재하는 학생번호' });
          continue;
        }

        let roleId = null;
        if (roleName) {
          if (roleMap.has(roleName)) {
            roleId = roleMap.get(roleName);
          } else {
            const roleInfo = db
              .prepare('INSERT INTO roles (name, description) VALUES (?, ?)')
              .run(roleName, '');
            roleId = Number(roleInfo.lastInsertRowid);
            roleMap.set(roleName, roleId);
          }
        }

        const insertRes = db
          .prepare(
            'INSERT INTO students (student_number, name, pin_hash, balance, role_id) VALUES (?, ?, ?, ?, ?)'
          )
          .run(studentNumber, name, hashSecret(pin), balance, roleId);

        const newId = Number(insertRes.lastInsertRowid);
        if (balance > 0) {
          db.prepare(
            `INSERT INTO currency_logs (student_id, amount, balance_after, reason, log_type)
             VALUES (?, ?, ?, ?, 'grant')`
          ).run(newId, balance, balance, '일괄 등록 초기 잔액');
        }
        added++;
      }
    });

    return res.json({ ok: true, added, skipped });
  } catch (err) {
    return res.status(400).json({ error: `파일 파싱 실패: ${err.message}` });
  }
});

router.get('/students/:id', (req, res) => {
  const id = Number(req.params.id);
  const student = db
    .prepare(
      'SELECT s.*, r.name AS role_name FROM students s LEFT JOIN roles r ON s.role_id = r.id WHERE s.id = ?'
    )
    .get(id);
  if (!student) {
    return res.status(404).json({ error: '학생을 찾을 수 없습니다.' });
  }

  const today = getTodayDateString();
  const currencyLogs = db
    .prepare('SELECT * FROM currency_logs WHERE student_id = ? ORDER BY id DESC LIMIT 50')
    .all(id);
  const expLogs = db
    .prepare('SELECT * FROM exp_logs WHERE student_id = ? ORDER BY id DESC LIMIT 50')
    .all(id);
  const purchases = db
    .prepare('SELECT * FROM purchases WHERE student_id = ? ORDER BY id DESC LIMIT 50')
    .all(id);
  const customTodos = db
    .prepare('SELECT * FROM student_todos WHERE student_id = ? AND due_date = ? ORDER BY id ASC')
    .all(id, today);

  return res.json({
    student: formatStudentRow(student),
    currencyLogs,
    expLogs,
    purchases,
    customTodos,
    today,
  });
});

router.put('/students/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM students WHERE id = ?').get(id);
  if (!existing) {
    return res.status(404).json({ error: '학생을 찾을 수 없습니다.' });
  }

  const studentNumber =
    req.body?.studentNumber !== undefined
      ? String(req.body.studentNumber).trim()
      : existing.student_number;
  const name = req.body?.name !== undefined ? String(req.body.name).trim() : existing.name;
  const roleId =
    req.body?.roleId !== undefined
      ? req.body.roleId
        ? Number(req.body.roleId)
        : null
      : existing.role_id;
  const isActive =
    req.body?.isActive !== undefined ? (req.body.isActive ? 1 : 0) : existing.is_active;

  if (!studentNumber || !name) {
    return res.status(400).json({ error: '학생 번호와 이름은 비워둘 수 없습니다.' });
  }

  const dup = db
    .prepare('SELECT id FROM students WHERE student_number = ? AND id != ?')
    .get(studentNumber, id);
  if (dup) {
    return res.status(409).json({ error: '이미 사용 중인 학생 번호입니다.' });
  }

  db.prepare(
    `UPDATE students
     SET student_number = ?, name = ?, role_id = ?, is_active = ?, updated_at = datetime('now', 'localtime')
     WHERE id = ?`
  ).run(studentNumber, name, roleId, isActive, id);

  if (!isActive) {
    db.prepare("DELETE FROM sessions WHERE user_type = 'student' AND student_id = ?").run(id);
  }

  const updated = db
    .prepare('SELECT s.*, r.name AS role_name FROM students s LEFT JOIN roles r ON s.role_id = r.id WHERE s.id = ?')
    .get(id);
  return res.json({ student: formatStudentRow(updated) });
});

router.post('/students/:id/reset-pin', (req, res) => {
  const id = Number(req.params.id);
  const pin = String(req.body?.pin || '').trim();
  if (!/^\d{4}$/.test(pin)) {
    return res.status(400).json({ error: '새 PIN은 4자리 숫자여야 합니다.' });
  }

  const student = db.prepare('SELECT id, student_number FROM students WHERE id = ?').get(id);
  if (!student) {
    return res.status(404).json({ error: '학생을 찾을 수 없습니다.' });
  }

  db.prepare(
    "UPDATE students SET pin_hash = ?, updated_at = datetime('now', 'localtime') WHERE id = ?"
  ).run(hashSecret(pin), id);
  db.prepare('DELETE FROM login_attempts WHERE attempt_key = ?').run(
    `student:${student.student_number}`
  );
  return res.json({ ok: true });
});

router.delete('/students/:id', (req, res) => {
  const id = Number(req.params.id);
  const info = db.prepare('DELETE FROM students WHERE id = ?').run(id);
  if (info.changes === 0) {
    return res.status(404).json({ error: '학생을 찾을 수 없습니다.' });
  }
  return res.json({ ok: true });
});

// ==================== 학급 화폐 지급/차감 ====================

function applyCurrencyChange(studentId, type, rawAmount, rawReason) {
  const amount = Math.floor(Number(rawAmount));
  const reason = String(rawReason || '').trim();

  if (!['grant', 'deduct'].includes(type)) {
    throw Object.assign(new Error('유효하지 않은 작업 유형입니다.'), { status: 400 });
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    throw Object.assign(new Error('금액은 1 이상의 정수여야 합니다.'), { status: 400 });
  }
  if (!reason) {
    throw Object.assign(new Error('변동 사유를 입력해주세요.'), { status: 400 });
  }

  const student = db.prepare('SELECT id, name, balance FROM students WHERE id = ?').get(studentId);
  if (!student) {
    throw Object.assign(new Error('학생을 찾을 수 없습니다.'), { status: 404 });
  }

  const delta = type === 'grant' ? amount : -amount;
  const newBalance = student.balance + delta;
  if (newBalance < 0) {
    throw Object.assign(
      new Error(`${student.name} 학생의 잔액(${student.balance})보다 큰 금액을 차감할 수 없습니다.`),
      { status: 400 }
    );
  }

  db.prepare(
    "UPDATE students SET balance = ?, updated_at = datetime('now', 'localtime') WHERE id = ?"
  ).run(newBalance, studentId);

  db.prepare(
    `INSERT INTO currency_logs (student_id, amount, balance_after, reason, log_type)
     VALUES (?, ?, ?, ?, ?)`
  ).run(studentId, delta, newBalance, reason, type);

  return { studentId, balanceAfter: newBalance };
}

router.post('/students/:id/currency', (req, res) => {
  const id = Number(req.params.id);
  const { type, amount, reason } = req.body || {};
  try {
    const result = runTransaction(() => applyCurrencyChange(id, type, amount, reason));
    return res.json({ ok: true, ...result });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message });
  }
});

router.post('/currency/bulk', (req, res) => {
  const { studentIds, type, amount, reason } = req.body || {};
  if (!Array.isArray(studentIds) || studentIds.length === 0) {
    return res.status(400).json({ error: '대상 학생을 1명 이상 선택해주세요.' });
  }
  try {
    const results = runTransaction(() =>
      studentIds.map((sid) => applyCurrencyChange(Number(sid), type, amount, reason))
    );
    return res.json({ ok: true, count: results.length });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message });
  }
});

router.get('/currency/logs', (req, res) => {
  const studentId = req.query.studentId ? Number(req.query.studentId) : null;
  const rows = studentId
    ? db
        .prepare(
          `SELECT cl.*, s.name AS student_name, s.student_number
           FROM currency_logs cl
           JOIN students s ON cl.student_id = s.id
           WHERE cl.student_id = ?
           ORDER BY cl.id DESC LIMIT 200`
        )
        .all(studentId)
    : db
        .prepare(
          `SELECT cl.*, s.name AS student_name, s.student_number
           FROM currency_logs cl
           JOIN students s ON cl.student_id = s.id
           ORDER BY cl.id DESC LIMIT 200`
        )
        .all();

  return res.json({ logs: rows });
});

// ==================== 경험치/레벨 관리 ====================

function applyExpChange(studentId, type, rawAmount, rawReason) {
  const amount = Math.floor(Number(rawAmount));
  const reason = String(rawReason || '').trim() || (type === 'grant' ? '교사 경험치 지급' : '교사 경험치 차감');

  if (!['grant', 'deduct'].includes(type)) {
    throw Object.assign(new Error('유효하지 않은 작업 유형입니다.'), { status: 400 });
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    throw Object.assign(new Error('경험치는 1 이상의 정수여야 합니다.'), { status: 400 });
  }

  const student = db.prepare('SELECT id, name, exp, level FROM students WHERE id = ?').get(studentId);
  if (!student) {
    throw Object.assign(new Error('학생을 찾을 수 없습니다.'), { status: 404 });
  }

  const delta = type === 'grant' ? amount : -amount;
  const newExp = Math.max(0, student.exp + delta);
  const actualDelta = newExp - student.exp;
  const levelInfo = calculateLevelProgress(newExp);

  db.prepare(
    "UPDATE students SET exp = ?, level = ?, updated_at = datetime('now', 'localtime') WHERE id = ?"
  ).run(newExp, levelInfo.level, studentId);

  db.prepare(
    `INSERT INTO exp_logs (student_id, amount, exp_after, level_after, reason)
     VALUES (?, ?, ?, ?, ?)`
  ).run(studentId, actualDelta, newExp, levelInfo.level, reason);

  return { studentId, expAfter: newExp, levelAfter: levelInfo.level };
}

router.post('/students/:id/exp', (req, res) => {
  const id = Number(req.params.id);
  const { type, amount, reason } = req.body || {};
  try {
    const result = runTransaction(() => applyExpChange(id, type, amount, reason));
    return res.json({ ok: true, ...result });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message });
  }
});

router.post('/exp/bulk', (req, res) => {
  const { studentIds, type, amount, reason } = req.body || {};
  if (!Array.isArray(studentIds) || studentIds.length === 0) {
    return res.status(400).json({ error: '대상 학생을 1명 이상 선택해주세요.' });
  }
  try {
    const results = runTransaction(() =>
      studentIds.map((sid) => applyExpChange(Number(sid), type, amount, reason))
    );
    return res.json({ ok: true, count: results.length });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message });
  }
});

// ==================== 역할 및 오늘 할 일 관리 ====================

router.get('/roles', (_req, res) => {
  const roles = db
    .prepare(
      `SELECT r.*,
              (SELECT COUNT(*) FROM students s WHERE s.role_id = r.id) AS assigned_count
       FROM roles r
       ORDER BY r.id ASC`
    )
    .all();
  return res.json({ roles });
});

router.post('/roles', (req, res) => {
  const name = String(req.body?.name || '').trim();
  const description = String(req.body?.description || '').trim();
  const defaultTodo = String(req.body?.defaultTodo || '').trim();
  const todoExpReward = Math.max(0, Math.floor(Number(req.body?.todoExpReward ?? 10)));

  if (!name) {
    return res.status(400).json({ error: '역할 이름을 입력해주세요.' });
  }
  const dup = db.prepare('SELECT id FROM roles WHERE name = ?').get(name);
  if (dup) {
    return res.status(409).json({ error: '이미 존재하는 역할 이름입니다.' });
  }

  const info = db
    .prepare(
      'INSERT INTO roles (name, description, default_todo, todo_exp_reward) VALUES (?, ?, ?, ?)'
    )
    .run(name, description, defaultTodo, todoExpReward);

  const role = db.prepare('SELECT * FROM roles WHERE id = ?').get(Number(info.lastInsertRowid));
  return res.status(201).json({ role });
});

router.put('/roles/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM roles WHERE id = ?').get(id);
  if (!existing) {
    return res.status(404).json({ error: '역할을 찾을 수 없습니다.' });
  }

  const name = req.body?.name !== undefined ? String(req.body.name).trim() : existing.name;
  const description =
    req.body?.description !== undefined ? String(req.body.description).trim() : existing.description;
  const defaultTodo =
    req.body?.defaultTodo !== undefined
      ? String(req.body.defaultTodo).trim()
      : existing.default_todo;
  const todoExpReward =
    req.body?.todoExpReward !== undefined
      ? Math.max(0, Math.floor(Number(req.body.todoExpReward)))
      : existing.todo_exp_reward;

  if (!name) {
    return res.status(400).json({ error: '역할 이름을 입력해주세요.' });
  }

  db.prepare(
    `UPDATE roles
     SET name = ?, description = ?, default_todo = ?, todo_exp_reward = ?, updated_at = datetime('now', 'localtime')
     WHERE id = ?`
  ).run(name, description, defaultTodo, todoExpReward, id);

  const updated = db.prepare('SELECT * FROM roles WHERE id = ?').get(id);
  return res.json({ role: updated });
});

router.delete('/roles/:id', (req, res) => {
  const id = Number(req.params.id);
  const info = db.prepare('DELETE FROM roles WHERE id = ?').run(id);
  if (info.changes === 0) {
    return res.status(404).json({ error: '역할을 찾을 수 없습니다.' });
  }
  return res.json({ ok: true });
});

router.post('/students/:id/todos', (req, res) => {
  const studentId = Number(req.params.id);
  const title = String(req.body?.title || '').trim();
  const expReward = Math.max(0, Math.floor(Number(req.body?.expReward ?? 10)));
  const dueDate = String(req.body?.dueDate || getTodayDateString()).trim();

  if (!title) {
    return res.status(400).json({ error: '할 일 내용을 입력해주세요.' });
  }
  const student = db.prepare('SELECT id FROM students WHERE id = ?').get(studentId);
  if (!student) {
    return res.status(404).json({ error: '학생을 찾을 수 없습니다.' });
  }

  const info = db
    .prepare('INSERT INTO student_todos (student_id, title, exp_reward, due_date) VALUES (?, ?, ?, ?)')
    .run(studentId, title, expReward, dueDate);

  const todo = db
    .prepare('SELECT * FROM student_todos WHERE id = ?')
    .get(Number(info.lastInsertRowid));
  return res.status(201).json({ todo });
});

router.delete('/todos/:todoId', (req, res) => {
  const todoId = Number(req.params.todoId);
  const info = db.prepare('DELETE FROM student_todos WHERE id = ?').run(todoId);
  if (info.changes === 0) {
    return res.status(404).json({ error: '할 일을 찾을 수 없습니다.' });
  }
  return res.json({ ok: true });
});

// ==================== 상점 관리 ====================

router.get('/products', (_req, res) => {
  const products = db.prepare('SELECT * FROM products ORDER BY id DESC').all();
  return res.json({ products });
});

router.post('/products', imageUpload.single('image'), (req, res) => {
  const name = String(req.body?.name || '').trim();
  const price = Math.floor(Number(req.body?.price));
  const description = String(req.body?.description || '').trim();
  const isActive = req.body?.isActive === '0' || req.body?.isActive === false ? 0 : 1;
  const imageUrl = req.file
    ? `/uploads/${req.file.filename}`
    : String(req.body?.imageUrl || '').trim();

  if (!name) {
    return res.status(400).json({ error: '상품명을 입력해주세요.' });
  }
  if (!Number.isFinite(price) || price < 0) {
    return res.status(400).json({ error: '가격은 0 이상의 숫자여야 합니다.' });
  }

  const info = db
    .prepare(
      'INSERT INTO products (name, price, description, image_url, is_active) VALUES (?, ?, ?, ?, ?)'
    )
    .run(name, price, description, imageUrl, isActive);

  const product = db
    .prepare('SELECT * FROM products WHERE id = ?')
    .get(Number(info.lastInsertRowid));
  return res.status(201).json({ product });
});

router.put('/products/:id', imageUpload.single('image'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  if (!existing) {
    return res.status(404).json({ error: '상품을 찾을 수 없습니다.' });
  }

  const name = req.body?.name !== undefined ? String(req.body.name).trim() : existing.name;
  const price =
    req.body?.price !== undefined ? Math.floor(Number(req.body.price)) : existing.price;
  const description =
    req.body?.description !== undefined
      ? String(req.body.description).trim()
      : existing.description;
  const isActive =
    req.body?.isActive !== undefined
      ? req.body.isActive === '0' || req.body.isActive === false || req.body.isActive === 0
        ? 0
        : 1
      : existing.is_active;
  const imageUrl = req.file
    ? `/uploads/${req.file.filename}`
    : req.body?.imageUrl !== undefined
      ? String(req.body.imageUrl).trim()
      : existing.image_url;

  if (!name || !Number.isFinite(price) || price < 0) {
    return res.status(400).json({ error: '상품명과 올바른 가격을 입력해주세요.' });
  }

  db.prepare(
    `UPDATE products
     SET name = ?, price = ?, description = ?, image_url = ?, is_active = ?, updated_at = datetime('now', 'localtime')
     WHERE id = ?`
  ).run(name, price, description, imageUrl, isActive, id);

  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  return res.json({ product });
});

router.delete('/products/:id', (req, res) => {
  const id = Number(req.params.id);
  const info = db.prepare('DELETE FROM products WHERE id = ?').run(id);
  if (info.changes === 0) {
    return res.status(404).json({ error: '상품을 찾을 수 없습니다.' });
  }
  return res.json({ ok: true });
});

router.get('/purchases', (req, res) => {
  const studentId = req.query.studentId ? Number(req.query.studentId) : null;
  const rows = studentId
    ? db
        .prepare(
          `SELECT p.*, s.name AS student_name, s.student_number
           FROM purchases p
           JOIN students s ON p.student_id = s.id
           WHERE p.student_id = ?
           ORDER BY p.id DESC LIMIT 200`
        )
        .all(studentId)
    : db
        .prepare(
          `SELECT p.*, s.name AS student_name, s.student_number
           FROM purchases p
           JOIN students s ON p.student_id = s.id
           ORDER BY p.id DESC LIMIT 200`
        )
        .all();
  return res.json({ purchases: rows });
});

// ==================== 학급 설정, 레벨 규칙 & 백업/복구 ====================

router.get('/settings', (_req, res) => {
  const rows = db
    .prepare("SELECT key, value FROM settings WHERE key IN ('class_name', 'currency_name')")
    .all();
  const map = {};
  for (const r of rows) map[r.key] = r.value;
  return res.json({
    className: map.class_name || '1학년 1반',
    currencyName: map.currency_name || '미르',
    levelRules: getLevelRules(),
  });
});

router.put('/settings', (req, res) => {
  const className = String(req.body?.className || '').trim();
  const currencyName = String(req.body?.currencyName || '').trim();

  if (className) {
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('class_name', ?)").run(className);
  }
  if (currencyName) {
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('currency_name', ?)").run(currencyName);
  }
  return res.json({ ok: true });
});

router.put('/level-rules', (req, res) => {
  const rules = req.body?.rules;
  if (!Array.isArray(rules) || rules.length === 0) {
    return res.status(400).json({ error: '레벨 규칙 배열이 필요합니다.' });
  }

  try {
    runTransaction(() => {
      db.prepare('DELETE FROM level_rules').run();
      const stmt = db.prepare('INSERT INTO level_rules (level, required_exp) VALUES (?, ?)');
      for (const r of rules) {
        const lv = Math.floor(Number(r.level));
        const exp = Math.floor(Number(r.required_exp));
        if (!Number.isInteger(lv) || lv < 1 || !Number.isFinite(exp) || exp < 0) {
          throw Object.assign(new Error('올바르지 않은 레벨 규칙 값입니다.'), { status: 400 });
        }
        stmt.run(lv, exp);
      }

      // 기존 학생 레벨 재계산
      const students = db.prepare('SELECT id, exp FROM students').all();
      const updateStudent = db.prepare('UPDATE students SET level = ? WHERE id = ?');
      for (const s of students) {
        const info = calculateLevelProgress(s.exp);
        updateStudent.run(info.level, s.id);
      }
    });
    return res.json({ ok: true, levelRules: getLevelRules() });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message });
  }
});

router.get('/backup', (_req, res) => {
  const backup = {
    version: 1,
    exportedAt: new Date().toISOString(),
    tables: {
      settings: db.prepare('SELECT * FROM settings').all(),
      roles: db.prepare('SELECT * FROM roles').all(),
      students: db.prepare('SELECT * FROM students').all(),
      level_rules: db.prepare('SELECT * FROM level_rules').all(),
      products: db.prepare('SELECT * FROM products').all(),
      currency_logs: db.prepare('SELECT * FROM currency_logs').all(),
      exp_logs: db.prepare('SELECT * FROM exp_logs').all(),
      purchases: db.prepare('SELECT * FROM purchases').all(),
      student_todos: db.prepare('SELECT * FROM student_todos').all(),
      todo_completions: db.prepare('SELECT * FROM todo_completions').all(),
    },
  };
  const filename = `class_backup_${getTodayDateString()}.json`;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  return res.send(JSON.stringify(backup, null, 2));
});

router.post('/restore', (req, res) => {
  const data = req.body;
  if (!data || !data.tables || !Array.isArray(data.tables.students)) {
    return res.status(400).json({ error: '유효한 백업 JSON 형식이 아닙니다.' });
  }

  try {
    runTransaction(() => {
      const t = data.tables;
      db.exec(`
        DELETE FROM todo_completions;
        DELETE FROM student_todos;
        DELETE FROM purchases;
        DELETE FROM exp_logs;
        DELETE FROM currency_logs;
        DELETE FROM sessions;
        DELETE FROM students;
        DELETE FROM roles;
        DELETE FROM products;
        DELETE FROM level_rules;
        DELETE FROM settings;
      `);

      const insSetting = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)');
      for (const r of t.settings || []) insSetting.run(r.key, r.value);

      const insRole = db.prepare(
        'INSERT INTO roles (id, name, description, default_todo, todo_exp_reward, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      );
      for (const r of t.roles || []) {
        insRole.run(r.id, r.name, r.description || '', r.default_todo || '', r.todo_exp_reward ?? 10, r.created_at, r.updated_at);
      }

      const insStudent = db.prepare(
        'INSERT INTO students (id, student_number, name, pin_hash, balance, exp, level, role_id, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      );
      for (const s of t.students || []) {
        insStudent.run(s.id, s.student_number, s.name, s.pin_hash, s.balance, s.exp, s.level, s.role_id, s.is_active, s.created_at, s.updated_at);
      }

      const insRule = db.prepare('INSERT INTO level_rules (level, required_exp) VALUES (?, ?)');
      for (const r of t.level_rules || []) insRule.run(r.level, r.required_exp);

      const insProd = db.prepare(
        'INSERT INTO products (id, name, price, description, image_url, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      );
      for (const p of t.products || []) {
        insProd.run(p.id, p.name, p.price, p.description || '', p.image_url || '', p.is_active, p.created_at, p.updated_at);
      }

      const insCur = db.prepare(
        'INSERT INTO currency_logs (id, student_id, amount, balance_after, reason, log_type, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      );
      for (const c of t.currency_logs || []) {
        insCur.run(c.id, c.student_id, c.amount, c.balance_after, c.reason, c.log_type, c.created_at);
      }

      const insExp = db.prepare(
        'INSERT INTO exp_logs (id, student_id, amount, exp_after, level_after, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      );
      for (const e of t.exp_logs || []) {
        insExp.run(e.id, e.student_id, e.amount, e.exp_after, e.level_after, e.reason, e.created_at);
      }

      const insPur = db.prepare(
        'INSERT INTO purchases (id, student_id, product_id, product_name, price, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      );
      for (const p of t.purchases || []) {
        insPur.run(p.id, p.student_id, p.product_id, p.product_name, p.price, p.created_at);
      }

      const insTodo = db.prepare(
        'INSERT INTO student_todos (id, student_id, title, exp_reward, due_date, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      );
      for (const td of t.student_todos || []) {
        insTodo.run(td.id, td.student_id, td.title, td.exp_reward, td.due_date, td.created_at);
      }

      const insComp = db.prepare(
        'INSERT INTO todo_completions (id, student_id, todo_type, ref_id, completed_date, exp_awarded, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      );
      for (const cp of t.todo_completions || []) {
        insComp.run(cp.id, cp.student_id, cp.todo_type, cp.ref_id, cp.completed_date, cp.exp_awarded, cp.created_at);
      }
    });
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: `복구 실패: ${err.message}` });
  }
});

module.exports = router;
