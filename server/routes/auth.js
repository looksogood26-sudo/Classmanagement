const express = require('express');
const { db, hashSecret, verifySecret } = require('../db');
const {
  getLockStatus,
  recordLoginFailure,
  clearLoginFailures,
  createSession,
  deleteSession,
  setSessionCookie,
  clearSessionCookie,
  requireTeacher,
} = require('../auth');

const router = express.Router();

function getPublicSettings() {
  const rows = db
    .prepare("SELECT key, value FROM settings WHERE key IN ('class_name', 'currency_name', 'teacher_password_is_default')")
    .all();
  const map = {};
  for (const r of rows) map[r.key] = r.value;
  return {
    className: map.class_name || '우리 반',
    currencyName: map.currency_name || '미르',
    isDefaultTeacherPassword: map.teacher_password_is_default === '1',
  };
}

router.get('/me', (req, res) => {
  const settings = getPublicSettings();
  if (!req.auth) {
    return res.json({ authenticated: false, userType: null, settings });
  }
  if (req.auth.userType === 'teacher') {
    return res.json({
      authenticated: true,
      userType: 'teacher',
      settings,
    });
  }
  const student = db
    .prepare('SELECT id, student_number, name, balance, exp, level, role_id FROM students WHERE id = ? AND is_active = 1')
    .get(req.auth.studentId);
  if (!student) {
    return res.json({ authenticated: false, userType: null, settings });
  }
  return res.json({
    authenticated: true,
    userType: 'student',
    student: {
      id: student.id,
      studentNumber: student.student_number,
      name: student.name,
    },
    settings: {
      className: settings.className,
      currencyName: settings.currencyName,
    },
  });
});

router.post('/teacher/login', (req, res) => {
  const { password } = req.body || {};
  if (!password || typeof password !== 'string') {
    return res.status(400).json({ error: '관리자 비밀번호를 입력해주세요.' });
  }

  const attemptKey = 'teacher';
  const lock = getLockStatus(attemptKey);
  if (lock.locked) {
    return res.status(429).json({
      error: `비밀번호 입력 오류가 반복되어 잠시 잠겼습니다. ${lock.remainingSeconds}초 후 다시 시도해주세요.`,
    });
  }

  const row = db.prepare("SELECT value FROM settings WHERE key = 'teacher_password_hash'").get();
  if (!row || !verifySecret(password, row.value)) {
    const failure = recordLoginFailure(attemptKey);
    if (failure.locked) {
      return res.status(429).json({
        error: '비밀번호 입력 오류가 5회 누적되어 5분간 로그인이 제한됩니다.',
      });
    }
    return res.status(401).json({
      error: `비밀번호가 올바르지 않습니다. (남은 시도 횟수: ${failure.remainingAttempts}회)`,
    });
  }

  clearLoginFailures(attemptKey);
  if (req.auth?.token) {
    deleteSession(req.auth.token);
  }
  const { token } = createSession('teacher', null);
  setSessionCookie(res, token);
  return res.json({ ok: true, userType: 'teacher', settings: getPublicSettings() });
});

router.post('/teacher/password', requireTeacher, (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!currentPassword || !newPassword || typeof newPassword !== 'string') {
    return res.status(400).json({ error: '현재 비밀번호와 새 비밀번호를 모두 입력해주세요.' });
  }
  if (newPassword.trim().length < 4) {
    return res.status(400).json({ error: '새 비밀번호는 4자 이상이어야 합니다.' });
  }

  const row = db.prepare("SELECT value FROM settings WHERE key = 'teacher_password_hash'").get();
  if (!row || !verifySecret(currentPassword, row.value)) {
    return res.status(401).json({ error: '현재 비밀번호가 일치하지 않습니다.' });
  }

  const newHash = hashSecret(newPassword.trim());
  db.prepare("UPDATE settings SET value = ? WHERE key = 'teacher_password_hash'").run(newHash);
  db.prepare("UPDATE settings SET value = '0' WHERE key = 'teacher_password_is_default'").run();
  return res.json({ ok: true });
});

router.post('/student/login', (req, res) => {
  const studentNumber = String(req.body?.studentNumber || '').trim();
  const pin = String(req.body?.pin || '').trim();

  if (!studentNumber || !pin) {
    return res.status(400).json({ error: '학생 번호와 PIN을 모두 입력해주세요.' });
  }
  if (!/^\d{4}$/.test(pin)) {
    return res.status(400).json({ error: 'PIN은 4자리 숫자여야 합니다.' });
  }

  const attemptKey = `student:${studentNumber}`;
  const lock = getLockStatus(attemptKey);
  if (lock.locked) {
    return res.status(429).json({
      error: `PIN 입력 오류가 반복되어 잠시 잠겼습니다. ${lock.remainingSeconds}초 후 다시 시도해주세요.`,
    });
  }

  const student = db
    .prepare('SELECT id, student_number, name, pin_hash, is_active FROM students WHERE student_number = ?')
    .get(studentNumber);

  if (!student || !verifySecret(pin, student.pin_hash)) {
    const failure = recordLoginFailure(attemptKey);
    if (failure.locked) {
      return res.status(429).json({
        error: 'PIN 입력 오류가 5회 누적되어 5분간 로그인이 제한됩니다.',
      });
    }
    return res.status(401).json({
      error: `학생 번호 또는 PIN이 올바르지 않습니다. (남은 시도 횟수: ${failure.remainingAttempts}회)`,
    });
  }

  if (!student.is_active) {
    return res.status(403).json({ error: '사용 중지된 계정입니다. 교사에게 문의해주세요.' });
  }

  clearLoginFailures(attemptKey);
  if (req.auth?.token) {
    deleteSession(req.auth.token);
  }
  const { token } = createSession('student', student.id);
  setSessionCookie(res, token);
  return res.json({
    ok: true,
    userType: 'student',
    student: {
      id: student.id,
      studentNumber: student.student_number,
      name: student.name,
    },
  });
});

router.post('/logout', (req, res) => {
  if (req.auth?.token) {
    deleteSession(req.auth.token);
  }
  clearSessionCookie(res);
  return res.json({ ok: true });
});

module.exports = router;
