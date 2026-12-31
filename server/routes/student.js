const express = require('express');
const { db, runTransaction } = require('../db');
const { requireStudent } = require('../auth');
const { calculateLevelProgress, getTodayDateString } = require('../level');

const router = express.Router();
router.use(requireStudent);

function buildStudentDashboard(studentId) {
  const student = db
    .prepare(
      `SELECT s.id, s.student_number, s.name, s.balance, s.exp, s.level, s.role_id,
              r.name AS role_name, r.description AS role_description,
              r.default_todo AS role_default_todo, r.todo_exp_reward AS role_todo_exp_reward
       FROM students s
       LEFT JOIN roles r ON s.role_id = r.id
       WHERE s.id = ? AND s.is_active = 1`
    )
    .get(studentId);

  if (!student) return null;

  const today = getTodayDateString();
  const levelInfo = calculateLevelProgress(student.exp);

  const completions = db
    .prepare(
      'SELECT todo_type, ref_id FROM todo_completions WHERE student_id = ? AND completed_date = ?'
    )
    .all(studentId, today);
  const completedSet = new Set(completions.map((c) => `${c.todo_type}:${c.ref_id}`));

  const todos = [];
  if (student.role_id && student.role_default_todo && student.role_default_todo.trim()) {
    todos.push({
      todoType: 'role',
      refId: student.role_id,
      title: student.role_default_todo.trim(),
      sourceLabel: `역할 기본 할 일 (${student.role_name})`,
      expReward: student.role_todo_exp_reward || 10,
      completed: completedSet.has(`role:${student.role_id}`),
    });
  }

  const customTodos = db
    .prepare(
      'SELECT id, title, exp_reward FROM student_todos WHERE student_id = ? AND due_date = ? ORDER BY id ASC'
    )
    .all(studentId, today);

  for (const t of customTodos) {
    todos.push({
      todoType: 'custom',
      refId: t.id,
      title: t.title,
      sourceLabel: '선생님이 추가한 할 일',
      expReward: t.exp_reward,
      completed: completedSet.has(`custom:${t.id}`),
    });
  }

  return {
    student: {
      id: student.id,
      studentNumber: student.student_number,
      name: student.name,
      balance: student.balance,
      ...levelInfo,
      role: student.role_id
        ? {
            id: student.role_id,
            name: student.role_name,
            description: student.role_description || '',
          }
        : null,
    },
    today,
    todos,
  };
}

router.get('/dashboard', (req, res) => {
  const data = buildStudentDashboard(req.auth.studentId);
  if (!data) {
    return res.status(404).json({ error: '학생 정보를 찾을 수 없습니다.' });
  }
  return res.json(data);
});

router.post('/todos/complete', (req, res) => {
  const { todoType, refId } = req.body || {};
  const numericRefId = Number(refId);
  if (!['role', 'custom'].includes(todoType) || !Number.isInteger(numericRefId) || numericRefId <= 0) {
    return res.status(400).json({ error: '올바르지 않은 할 일 정보입니다.' });
  }

  const today = getTodayDateString();
  const studentId = req.auth.studentId;

  try {
    const result = runTransaction(() => {
      const student = db
        .prepare('SELECT id, exp, level, role_id FROM students WHERE id = ? AND is_active = 1')
        .get(studentId);
      if (!student) {
        throw Object.assign(new Error('학생 정보를 찾을 수 없습니다.'), { status: 404 });
      }

      let expReward = 0;
      let todoTitle = '';

      if (todoType === 'role') {
        if (student.role_id !== numericRefId) {
          throw Object.assign(new Error('본인에게 배정된 역할의 할 일만 완료할 수 있습니다.'), { status: 403 });
        }
        const role = db
          .prepare('SELECT id, name, default_todo, todo_exp_reward FROM roles WHERE id = ?')
          .get(numericRefId);
        if (!role || !role.default_todo || !role.default_todo.trim()) {
          throw Object.assign(new Error('역할 할 일을 찾을 수 없습니다.'), { status: 404 });
        }
        expReward = Math.max(0, Number(role.todo_exp_reward) || 0);
        todoTitle = role.default_todo.trim();
      } else {
        const todo = db
          .prepare('SELECT id, student_id, title, exp_reward, due_date FROM student_todos WHERE id = ?')
          .get(numericRefId);
        if (!todo || todo.student_id !== studentId) {
          throw Object.assign(new Error('본인의 할 일만 완료할 수 있습니다.'), { status: 403 });
        }
        if (todo.due_date !== today) {
          throw Object.assign(new Error('오늘 날짜의 할 일만 완료할 수 있습니다.'), { status: 400 });
        }
        expReward = Math.max(0, Number(todo.exp_reward) || 0);
        todoTitle = todo.title;
      }

      const existing = db
        .prepare(
          'SELECT id FROM todo_completions WHERE student_id = ? AND todo_type = ? AND ref_id = ? AND completed_date = ?'
        )
        .get(studentId, todoType, numericRefId, today);
      if (existing) {
        throw Object.assign(new Error('이미 오늘 완료한 할 일입니다.'), { status: 409 });
      }

      db.prepare(
        `INSERT INTO todo_completions (student_id, todo_type, ref_id, completed_date, exp_awarded)
         VALUES (?, ?, ?, ?, ?)`
      ).run(studentId, todoType, numericRefId, today, expReward);

      const newExp = student.exp + expReward;
      const levelInfo = calculateLevelProgress(newExp);
      const leveledUp = levelInfo.level > student.level;

      db.prepare(
        "UPDATE students SET exp = ?, level = ?, updated_at = datetime('now', 'localtime') WHERE id = ?"
      ).run(newExp, levelInfo.level, studentId);

      if (expReward > 0) {
        db.prepare(
          `INSERT INTO exp_logs (student_id, amount, exp_after, level_after, reason)
           VALUES (?, ?, ?, ?, ?)`
        ).run(studentId, expReward, newExp, levelInfo.level, `할 일 완료: ${todoTitle}`);
      }

      return { expReward, leveledUp, levelInfo };
    });

    return res.json({
      ok: true,
      expAwarded: result.expReward,
      leveledUp: result.leveledUp,
      levelInfo: result.levelInfo,
    });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || '할 일 완료 처리 중 오류가 발생했습니다.' });
  }
});

router.get('/logs', (req, res) => {
  const studentId = req.auth.studentId;
  const currencyLogs = db
    .prepare(
      'SELECT id, amount, balance_after, reason, log_type, created_at FROM currency_logs WHERE student_id = ? ORDER BY id DESC LIMIT 100'
    )
    .all(studentId);
  const expLogs = db
    .prepare(
      'SELECT id, amount, exp_after, level_after, reason, created_at FROM exp_logs WHERE student_id = ? ORDER BY id DESC LIMIT 100'
    )
    .all(studentId);
  const purchases = db
    .prepare(
      'SELECT id, product_id, product_name, price, created_at FROM purchases WHERE student_id = ? ORDER BY id DESC LIMIT 100'
    )
    .all(studentId);

  return res.json({ currencyLogs, expLogs, purchases });
});

router.get('/products', (req, res) => {
  const student = db
    .prepare('SELECT balance FROM students WHERE id = ? AND is_active = 1')
    .get(req.auth.studentId);
  if (!student) {
    return res.status(404).json({ error: '학생 정보를 찾을 수 없습니다.' });
  }
  const products = db
    .prepare(
      'SELECT id, name, price, description, image_url, is_active FROM products WHERE is_active = 1 ORDER BY id DESC'
    )
    .all();

  return res.json({
    balance: student.balance,
    products,
  });
});

router.post('/products/:id/purchase', (req, res) => {
  const productId = Number(req.params.id);
  if (!Number.isInteger(productId) || productId <= 0) {
    return res.status(400).json({ error: '올바르지 않은 상품 ID입니다.' });
  }

  const studentId = req.auth.studentId;

  try {
    const result = runTransaction(() => {
      const product = db
        .prepare('SELECT id, name, price, is_active FROM products WHERE id = ?')
        .get(productId);

      if (!product) {
        throw Object.assign(new Error('상품을 찾을 수 없습니다.'), { status: 404 });
      }
      if (!product.is_active) {
        throw Object.assign(new Error('현재 판매 중지된 상품입니다.'), { status: 400 });
      }

      const student = db
        .prepare('SELECT id, balance, is_active FROM students WHERE id = ?')
        .get(studentId);
      if (!student || !student.is_active) {
        throw Object.assign(new Error('학생 계정을 찾을 수 없습니다.'), { status: 404 });
      }
      if (student.balance < product.price) {
        throw Object.assign(new Error('보유한 학급 화폐가 부족합니다.'), { status: 400 });
      }

      const newBalance = student.balance - product.price;
      const updateResult = db
        .prepare(
          "UPDATE students SET balance = ?, updated_at = datetime('now', 'localtime') WHERE id = ? AND balance >= ?"
        )
        .run(newBalance, studentId, product.price);

      if (updateResult.changes === 0) {
        throw Object.assign(new Error('잔액 차감에 실패했습니다. 다시 시도해주세요.'), { status: 409 });
      }

      db.prepare(
        `INSERT INTO currency_logs (student_id, amount, balance_after, reason, log_type)
         VALUES (?, ?, ?, ?, 'purchase')`
      ).run(studentId, -product.price, newBalance, `상점 구매: ${product.name}`);

      const purchaseInsert = db
        .prepare(
          'INSERT INTO purchases (student_id, product_id, product_name, price) VALUES (?, ?, ?, ?)'
        )
        .run(studentId, product.id, product.name, product.price);

      return {
        purchaseId: Number(purchaseInsert.lastInsertRowid),
        productName: product.name,
        price: product.price,
        balanceAfter: newBalance,
      };
    });

    return res.json({ ok: true, ...result });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || '상품 구매 중 오류가 발생했습니다.' });
  }
});

module.exports = router;
