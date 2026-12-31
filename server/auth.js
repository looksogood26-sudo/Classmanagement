const crypto = require('node:crypto');
const { db } = require('./db');

const SESSION_COOKIE = 'class_session';
const MAX_LOGIN_FAILS = 5;
const LOCK_MINUTES = 5;
const SESSION_DAYS = 7;

function getLockStatus(attemptKey) {
  const row = db
    .prepare('SELECT fail_count, locked_until FROM login_attempts WHERE attempt_key = ?')
    .get(attemptKey);
  if (!row || !row.locked_until) {
    return { locked: false, remainingSeconds: 0, failCount: row ? row.fail_count : 0 };
  }
  const lockedUntilMs = Date.parse(row.locked_until);
  const nowMs = Date.now();
  if (Number.isNaN(lockedUntilMs) || lockedUntilMs <= nowMs) {
    db.prepare('DELETE FROM login_attempts WHERE attempt_key = ?').run(attemptKey);
    return { locked: false, remainingSeconds: 0, failCount: 0 };
  }
  return {
    locked: true,
    remainingSeconds: Math.ceil((lockedUntilMs - nowMs) / 1000),
    failCount: row.fail_count,
  };
}

function recordLoginFailure(attemptKey) {
  const row = db
    .prepare('SELECT fail_count FROM login_attempts WHERE attempt_key = ?')
    .get(attemptKey);
  const nextCount = (row ? row.fail_count : 0) + 1;
  let lockedUntil = null;
  if (nextCount >= MAX_LOGIN_FAILS) {
    lockedUntil = new Date(Date.now() + LOCK_MINUTES * 60 * 1000).toISOString();
  }
  db.prepare(
    `INSERT INTO login_attempts (attempt_key, fail_count, locked_until)
     VALUES (?, ?, ?)
     ON CONFLICT(attempt_key) DO UPDATE SET
       fail_count = excluded.fail_count,
       locked_until = excluded.locked_until`
  ).run(attemptKey, nextCount, lockedUntil);

  return {
    failCount: nextCount,
    locked: Boolean(lockedUntil),
    remainingAttempts: Math.max(0, MAX_LOGIN_FAILS - nextCount),
  };
}

function clearLoginFailures(attemptKey) {
  db.prepare('DELETE FROM login_attempts WHERE attempt_key = ?').run(attemptKey);
}

function createSession(userType, studentId = null) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  db.prepare(
    'INSERT INTO sessions (token, user_type, student_id, expires_at) VALUES (?, ?, ?, ?)'
  ).run(token, userType, studentId, expiresAt);
  return { token, expiresAt };
}

function deleteSession(token) {
  if (!token) return;
  db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
}

function setSessionCookie(res, token) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_DAYS * 24 * 60 * 60 * 1000,
  });
}

function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
  });
}

function attachSession(req, _res, next) {
  req.auth = null;
  const token = req.cookies?.[SESSION_COOKIE];
  if (!token) return next();

  const session = db
    .prepare('SELECT token, user_type, student_id, expires_at FROM sessions WHERE token = ?')
    .get(token);

  if (!session) return next();

  const expiresMs = Date.parse(session.expires_at);
  if (Number.isNaN(expiresMs) || expiresMs <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return next();
  }

  if (session.user_type === 'student') {
    const student = db
      .prepare('SELECT id, is_active FROM students WHERE id = ?')
      .get(session.student_id);
    if (!student || !student.is_active) {
      db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
      return next();
    }
  }

  req.auth = {
    token: session.token,
    userType: session.user_type,
    studentId: session.student_id,
  };
  return next();
}

function requireTeacher(req, res, next) {
  if (!req.auth) {
    return res.status(401).json({ error: '로그인이 필요합니다.' });
  }
  if (req.auth.userType !== 'teacher') {
    return res.status(403).json({ error: '교사 권한이 필요합니다.' });
  }
  return next();
}

function requireStudent(req, res, next) {
  if (!req.auth) {
    return res.status(401).json({ error: '로그인이 필요합니다.' });
  }
  if (req.auth.userType !== 'student' || !req.auth.studentId) {
    return res.status(403).json({ error: '학생 계정으로만 접근할 수 있습니다.' });
  }
  return next();
}

module.exports = {
  SESSION_COOKIE,
  getLockStatus,
  recordLoginFailure,
  clearLoginFailures,
  createSession,
  deleteSession,
  setSessionCookie,
  clearSessionCookie,
  attachSession,
  requireTeacher,
  requireStudent,
};
