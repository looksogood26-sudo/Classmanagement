const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const XLSX = require('xlsx');

// 테스트 전용 임시 DB 사용
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'class-mgmt-test-'));
process.env.DB_PATH = path.join(tmpDir, 'test.db');

const { createApp } = require('../server/index');

let server;
let baseUrl;

function createClient() {
  let cookie = '';
  return {
    async req(method, urlPath, body) {
      const headers = {};
      if (cookie) headers.Cookie = cookie;
      let payload;
      if (body instanceof FormData) {
        payload = body;
      } else if (body !== undefined) {
        headers['Content-Type'] = 'application/json';
        payload = JSON.stringify(body);
      }
      const res = await fetch(`${baseUrl}${urlPath}`, { method, headers, body: payload });
      const setCookie = res.headers.get('set-cookie');
      if (setCookie) {
        const pair = setCookie.split(';')[0];
        if (pair.endsWith('=')) cookie = '';
        else cookie = pair;
      }
      const text = await res.text();
      let data = {};
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        data = { raw: text };
      }
      return { status: res.status, data };
    },
  };
}

test.before(async () => {
  const app = createApp();
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

test.after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  const { db } = require('../server/db');
  try {
    db.close();
  } catch (_) {}
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch (_) {}
});

test('PRD 통합 검증: 인증, 권한 분리, 화폐, 경험치/레벨, 역할/할일, 상점, 엑셀, 백업', async () => {
  const anon = createClient();
  const teacher = createClient();
  const student1 = createClient();
  const student2 = createClient();

  // 1. 미인증 접근 차단
  const unauthTeacher = await anon.req('GET', '/api/teacher/students');
  assert.equal(unauthTeacher.status, 401);
  const unauthStudent = await anon.req('GET', '/api/student/dashboard');
  assert.equal(unauthStudent.status, 401);

  // 2. 교사 로그인 & 비밀번호 변경
  const tLogin = await teacher.req('POST', '/api/auth/teacher/login', { password: '1234' });
  assert.equal(tLogin.status, 200);
  const tPw = await teacher.req('POST', '/api/auth/teacher/password', {
    currentPassword: '1234',
    newPassword: 'pass9999',
  });
  assert.equal(tPw.status, 200);

  // 3. 역할 등록 & 학생 단일 등록
  const roleRes = await teacher.req('POST', '/api/teacher/roles', {
    name: '칠판 지우개',
    description: '쉬는 시간마다 칠판 정리',
    defaultTodo: '수업 후 칠판 깨끗이 지우기',
    todoExpReward: 120,
  });
  assert.equal(roleRes.status, 201);
  const roleId = roleRes.data.role.id;

  const st1Res = await teacher.req('POST', '/api/teacher/students', {
    studentNumber: '10101',
    name: '김민준',
    pin: '1111',
    balance: 100,
    roleId,
  });
  assert.equal(st1Res.status, 201);
  const st1Id = st1Res.data.student.id;

  // 4. 엑셀 파일 일괄 등록
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ['학생번호', '이름', 'PIN', '초기잔액', '역할'],
    ['10102', '이서연', '2222', 50, '에너지 지킴이'],
  ]);
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
  const xlsxBuf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  const fd = new FormData();
  fd.append('file', new Blob([xlsxBuf]), 'students.xlsx');
  const importRes = await teacher.req('POST', '/api/teacher/students/import', fd);
  assert.equal(importRes.status, 200);
  assert.equal(importRes.data.added, 1);

  // 5. 학생 로그인 & 권한 격리 확인
  const s1Login = await student1.req('POST', '/api/auth/student/login', {
    studentNumber: '10101',
    pin: '1111',
  });
  assert.equal(s1Login.status, 200);

  // 학생이 교사 API 호출 시 403
  const forbidden = await student1.req('GET', '/api/teacher/students');
  assert.equal(forbidden.status, 403);

  // 6. PIN 5회 오류 시 잠금(429) 및 교사 PIN 재설정 시 해제
  for (let i = 0; i < 4; i++) {
    const fail = await student2.req('POST', '/api/auth/student/login', {
      studentNumber: '10102',
      pin: '9999',
    });
    assert.equal(fail.status, 401);
  }
  const locked = await student2.req('POST', '/api/auth/student/login', {
    studentNumber: '10102',
    pin: '9999',
  });
  assert.equal(locked.status, 429);

  const resetRes = await teacher.req('POST', `/api/teacher/students/${st1Id + 1}/reset-pin`, {
    pin: '3333',
  });
  assert.equal(resetRes.status, 200);
  const s2Login = await student2.req('POST', '/api/auth/student/login', {
    studentNumber: '10102',
    pin: '3333',
  });
  assert.equal(s2Login.status, 200);

  // 7. 화폐 지급/차감 & 음수 방지
  const grantRes = await teacher.req('POST', `/api/teacher/students/${st1Id}/currency`, {
    type: 'grant',
    amount: 50,
    reason: '발표 우수',
  });
  assert.equal(grantRes.status, 200);
  assert.equal(grantRes.data.balanceAfter, 150);

  const overDeduct = await teacher.req('POST', `/api/teacher/students/${st1Id}/currency`, {
    type: 'deduct',
    amount: 999,
    reason: '초과 차감 테스트',
  });
  assert.equal(overDeduct.status, 400);

  // 8. 오늘 할 일 완료 시 자동 경험치 지급 & 레벨업 + 중복 완료 방지
  const todoComplete = await student1.req('POST', '/api/student/todos/complete', {
    todoType: 'role',
    refId: roleId,
  });
  assert.equal(todoComplete.status, 200);
  assert.equal(todoComplete.data.expAwarded, 120);
  assert.equal(todoComplete.data.leveledUp, true);
  assert.equal(todoComplete.data.levelInfo.level, 2);

  const dupTodo = await student1.req('POST', '/api/student/todos/complete', {
    todoType: 'role',
    refId: roleId,
  });
  assert.equal(dupTodo.status, 409);

  // 9. 상점 상품 등록 & 구매 & 잔액 부족 / 판매 중지 차단
  const prodRes = await teacher.req('POST', '/api/teacher/products', {
    name: '숙제 면제권',
    price: 120,
    description: '1회 숙제 면제',
    isActive: true,
  });
  assert.equal(prodRes.status, 201);
  const prodId = prodRes.data.product.id;

  const buyRes = await student1.req('POST', `/api/student/products/${prodId}/purchase`);
  assert.equal(buyRes.status, 200);
  assert.equal(buyRes.data.balanceAfter, 30);

  const buyFail = await student1.req('POST', `/api/student/products/${prodId}/purchase`);
  assert.equal(buyFail.status, 400);

  // 10. 백업 데이터 생성 확인
  const backupRes = await teacher.req('GET', '/api/teacher/backup');
  assert.equal(backupRes.status, 200);
  assert.ok(Array.isArray(backupRes.data.tables.students));
  assert.equal(backupRes.data.tables.students.length, 2);
});
