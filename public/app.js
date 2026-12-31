const state = {
  loading: true,
  auth: null,
  settings: { className: '우리 반', currencyName: '미르', isDefaultTeacherPassword: false },
  authMode: 'student', // 'student' | 'teacher'
  authError: '',
  // student state
  studentTab: 'home', // 'home' | 'shop' | 'logs'
  studentLogTab: 'currency', // 'currency' | 'purchases' | 'exp'
  studentDashboard: null,
  studentProducts: [],
  studentLogs: { currencyLogs: [], expLogs: [], purchases: [] },
  // teacher state
  teacherTab: 'students', // 'students' | 'shop' | 'roles' | 'settings'
  teacherStudents: [],
  teacherRoles: [],
  teacherProducts: [],
  teacherPurchases: [],
  teacherCurrencyLogs: [],
  teacherSettings: null,
  studentSearch: '',
  selectedStudentIds: new Set(),
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatNum(n) {
  return Number(n || 0).toLocaleString('ko-KR');
}

function showToast(message, type = 'success') {
  const root = document.getElementById('toast-root');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  root.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3200);
}

async function api(url, options = {}) {
  const opts = { ...options };
  if (opts.body && !(opts.body instanceof FormData) && typeof opts.body === 'object') {
    opts.headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    opts.body = JSON.stringify(opts.body);
  }
  const res = await fetch(url, opts);
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = {};
  }
  if (!res.ok) {
    throw new Error(data.error || `요청 처리에 실패했습니다. (${res.status})`);
  }
  return data;
}

function openModal(title, bodyHtml, onMount) {
  const root = document.getElementById('modal-root');
  root.innerHTML = `
    <div class="modal-backdrop" id="modal-backdrop">
      <div class="modal-box" role="dialog" aria-modal="true">
        <div class="modal-header">
          <h3 class="modal-title">${escapeHtml(title)}</h3>
          <button type="button" class="btn btn-sm btn-outline" id="modal-close-btn">닫기</button>
        </div>
        <div id="modal-body">${bodyHtml}</div>
      </div>
    </div>
  `;
  document.getElementById('modal-close-btn').onclick = closeModal;
  document.getElementById('modal-backdrop').onclick = (e) => {
    if (e.target.id === 'modal-backdrop') closeModal();
  };
  if (onMount) onMount(document.getElementById('modal-body'));
}

function closeModal() {
  document.getElementById('modal-root').innerHTML = '';
}

// ==================== Bootstrap & Data Loaders ====================

async function bootstrap() {
  try {
    const me = await api('/api/auth/me');
    state.auth = me;
    if (me.settings) state.settings = me.settings;
    if (me.authenticated && me.userType === 'student') {
      await loadStudentData();
    } else if (me.authenticated && me.userType === 'teacher') {
      await loadTeacherData();
    }
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    state.loading = false;
    render();
  }
}

async function loadStudentData() {
  const [dash, prodRes, logsRes] = await Promise.all([
    api('/api/student/dashboard'),
    api('/api/student/products'),
    api('/api/student/logs'),
  ]);
  state.studentDashboard = dash;
  state.studentProducts = prodRes.products || [];
  state.studentLogs = logsRes;
}

async function loadTeacherData() {
  const [stRes, roleRes, prodRes, purRes, curRes, setRes] = await Promise.all([
    api('/api/teacher/students'),
    api('/api/teacher/roles'),
    api('/api/teacher/products'),
    api('/api/teacher/purchases'),
    api('/api/teacher/currency/logs'),
    api('/api/teacher/settings'),
  ]);
  state.teacherStudents = stRes.students || [];
  state.teacherRoles = roleRes.roles || [];
  state.teacherProducts = prodRes.products || [];
  state.teacherPurchases = purRes.purchases || [];
  state.teacherCurrencyLogs = curRes.logs || [];
  state.teacherSettings = setRes;
  state.settings.className = setRes.className;
  state.settings.currencyName = setRes.currencyName;
}

async function logout() {
  await api('/api/auth/logout', { method: 'POST' });
  state.auth = { authenticated: false, userType: null };
  state.studentDashboard = null;
  state.selectedStudentIds.clear();
  render();
}

// ==================== Auth View ====================

function renderAuth() {
  const isStudent = state.authMode === 'student';
  return `
    <div class="auth-page">
      <div class="auth-card">
        <div class="auth-brand">
          <span class="auth-badge">${escapeHtml(state.settings.className)}</span>
          <h1 class="auth-title">우리 반 학급 경제</h1>
          <p class="auth-subtitle">역할을 수행하고 성장하며 보상을 모아보세요</p>
        </div>

        <div class="role-switch">
          <button type="button" class="role-switch-btn ${isStudent ? 'active' : ''}" data-auth-mode="student">
            학생 접속
          </button>
          <button type="button" class="role-switch-btn ${!isStudent ? 'active' : ''}" data-auth-mode="teacher">
            교사 접속
          </button>
        </div>

        ${state.authError ? `<div class="error-banner">${escapeHtml(state.authError)}</div>` : ''}

        ${
          isStudent
            ? `
            <form id="student-login-form">
              <div class="form-group">
                <label class="form-label" for="student-number">학생 번호 (학번)</label>
                <input id="student-number" class="input" type="text" placeholder="예: 10101" autocomplete="username" required />
              </div>
              <div class="form-group">
                <label class="form-label" for="student-pin">4자리 PIN</label>
                <input id="student-pin" class="input" type="password" inputmode="numeric" maxlength="4" pattern="\\d{4}" placeholder="숫자 4자리 입력" autocomplete="current-password" required />
              </div>
              <button type="submit" class="btn btn-primary btn-lg">학생 로그인</button>
            </form>
          `
            : `
            <form id="teacher-login-form">
              <div class="form-group">
                <label class="form-label" for="teacher-password">관리자 비밀번호</label>
                <input id="teacher-password" class="input" type="password" placeholder="비밀번호 입력 (초기값: 1234)" autocomplete="current-password" required />
              </div>
              <button type="submit" class="btn btn-primary btn-lg">교사 로그인</button>
            </form>
          `
        }
      </div>
    </div>
  `;
}

function bindAuthEvents() {
  document.querySelectorAll('[data-auth-mode]').forEach((btn) => {
    btn.onclick = () => {
      state.authMode = btn.dataset.authMode;
      state.authError = '';
      render();
    };
  });

  const studentForm = document.getElementById('student-login-form');
  if (studentForm) {
    studentForm.onsubmit = async (e) => {
      e.preventDefault();
      state.authError = '';
      const studentNumber = document.getElementById('student-number').value.trim();
      const pin = document.getElementById('student-pin').value.trim();
      try {
        await api('/api/auth/student/login', {
          method: 'POST',
          body: { studentNumber, pin },
        });
        await bootstrap();
      } catch (err) {
        state.authError = err.message;
        render();
      }
    };
  }

  const teacherForm = document.getElementById('teacher-login-form');
  if (teacherForm) {
    teacherForm.onsubmit = async (e) => {
      e.preventDefault();
      state.authError = '';
      const password = document.getElementById('teacher-password').value;
      try {
        await api('/api/auth/teacher/login', {
          method: 'POST',
          body: { password },
        });
        await bootstrap();
      } catch (err) {
        state.authError = err.message;
        render();
      }
    };
  }
}

// ==================== Student View ====================

function renderStudent() {
  const dash = state.studentDashboard;
  if (!dash) return '<div class="student-container">불러오는 중...</div>';
  const s = dash.student;
  const unit = state.settings.currencyName;

  let bodyHtml = '';
  if (state.studentTab === 'home') {
    const todosHtml =
      dash.todos.length === 0
        ? '<p style="color:var(--text-muted); font-size:14px; margin:0;">오늘 등록된 할 일이 없습니다.</p>'
        : dash.todos
            .map(
              (t) => `
          <div class="todo-item ${t.completed ? 'completed' : ''}">
            <div>
              <div class="todo-title">${escapeHtml(t.title)}</div>
              <div class="todo-meta">${escapeHtml(t.sourceLabel)} · 보상 +${formatNum(t.expReward)} EXP</div>
            </div>
            ${
              t.completed
                ? '<span class="badge badge-success">완료됨</span>'
                : `<button type="button" class="btn btn-sm btn-primary" data-complete-todo="${t.todoType}:${t.refId}">완료 체크</button>`
            }
          </div>
        `
            )
            .join('');

    bodyHtml = `
      <div class="hero-wallet">
        <div class="hero-wallet-top">
          <span>${escapeHtml(s.studentNumber)}번 ${escapeHtml(s.name)}</span>
          <span>나의 학급 화폐</span>
        </div>
        <div class="hero-balance">${formatNum(s.balance)} <span style="font-size:18px; font-weight:700;">${escapeHtml(unit)}</span></div>

        <div class="hero-level-card">
          <div class="level-row">
            <span>Lv. ${s.level}</span>
            <span>총 ${formatNum(s.exp)} EXP</span>
          </div>
          <div class="progress-track">
            <div class="progress-fill" style="width:${s.progressPercent}%"></div>
          </div>
          <div class="level-caption">
            <span>진행도 ${s.progressPercent}%</span>
            <span>${s.isMaxLevel ? '최고 레벨 달성!' : `다음 레벨까지 ${formatNum(s.remainingToNext)} EXP 필요`}</span>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">오늘 할 일 (${escapeHtml(dash.today)})</h2>
        </div>
        ${todosHtml}
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">나에게 배정된 역할</h2>
        </div>
        ${
          s.role
            ? `
          <div class="role-box">
            <span class="role-badge">1인 1역할</span>
            <div style="font-size:18px; font-weight:800; margin-bottom:6px;">${escapeHtml(s.role.name)}</div>
            <div style="font-size:14px; color:#4b5563;">${escapeHtml(s.role.description || '담당 역할을 성실히 수행해주세요!')}</div>
          </div>
        `
            : '<p style="color:var(--text-muted); font-size:14px; margin:0;">아직 배정된 역할이 없습니다.</p>'
        }
      </div>
    `;
  } else if (state.studentTab === 'shop') {
    const productsHtml =
      state.studentProducts.length === 0
        ? '<div class="card"><p style="color:var(--text-muted); margin:0;">현재 판매 중인 상품이 없습니다.</p></div>'
        : `<div class="product-grid">
            ${state.studentProducts
              .map((p) => {
                const canBuy = s.balance >= p.price;
                return `
                  <div class="product-card">
                    ${
                      p.image_url
                        ? `<img class="product-img" src="${escapeHtml(p.image_url)}" alt="${escapeHtml(p.name)}" />`
                        : '<div class="product-placeholder">🎁</div>'
                    }
                    <div class="product-body">
                      <div class="product-name">${escapeHtml(p.name)}</div>
                      <div class="product-desc">${escapeHtml(p.description || '학급 상점 상품')}</div>
                      <div class="product-footer">
                        <span class="price-tag">${formatNum(p.price)} ${escapeHtml(unit)}</span>
                        <button type="button" class="btn btn-sm ${canBuy ? 'btn-primary' : 'btn-outline'}"
                          data-buy-product="${p.id}" ${canBuy ? '' : 'disabled'}>
                          ${canBuy ? '구매하기' : '잔액 부족'}
                        </button>
                      </div>
                    </div>
                  </div>
                `;
              })
              .join('')}
          </div>`;

    bodyHtml = `
      <div class="card" style="display:flex; align-items:center; justify-content:space-between;">
        <div>
          <div style="font-size:12px; color:var(--text-muted); font-weight:700;">사용 가능한 잔액</div>
          <div style="font-size:22px; font-weight:800; color:var(--primary);">${formatNum(s.balance)} ${escapeHtml(unit)}</div>
        </div>
        <span class="badge badge-primary">학급 상점</span>
      </div>
      ${productsHtml}
    `;
  } else {
    let listHtml = '';
    if (state.studentLogTab === 'currency') {
      const logs = state.studentLogs.currencyLogs || [];
      listHtml =
        logs.length === 0
          ? '<p style="color:var(--text-muted);">화폐 변동 내역이 없습니다.</p>'
          : `<div class="log-list">
              ${logs
                .map(
                  (l) => `
                <div class="log-row">
                  <div>
                    <div style="font-weight:700; font-size:14px;">${escapeHtml(l.reason)}</div>
                    <div style="font-size:12px; color:var(--text-muted);">${escapeHtml(l.created_at)} · 잔액 ${formatNum(l.balance_after)} ${escapeHtml(unit)}</div>
                  </div>
                  <div class="${l.amount >= 0 ? 'amount-plus' : 'amount-minus'}">
                    ${l.amount >= 0 ? '+' : ''}${formatNum(l.amount)} ${escapeHtml(unit)}
                  </div>
                </div>
              `
                )
                .join('')}
            </div>`;
    } else if (state.studentLogTab === 'purchases') {
      const logs = state.studentLogs.purchases || [];
      listHtml =
        logs.length === 0
          ? '<p style="color:var(--text-muted);">구매 내역이 없습니다.</p>'
          : `<div class="log-list">
              ${logs
                .map(
                  (p) => `
                <div class="log-row">
                  <div>
                    <div style="font-weight:700; font-size:14px;">${escapeHtml(p.product_name)}</div>
                    <div style="font-size:12px; color:var(--text-muted);">${escapeHtml(p.created_at)}</div>
                  </div>
                  <div class="amount-minus">-${formatNum(p.price)} ${escapeHtml(unit)}</div>
                </div>
              `
                )
                .join('')}
            </div>`;
    } else {
      const logs = state.studentLogs.expLogs || [];
      listHtml =
        logs.length === 0
          ? '<p style="color:var(--text-muted);">경험치 내역이 없습니다.</p>'
          : `<div class="log-list">
              ${logs
                .map(
                  (e) => `
                <div class="log-row">
                  <div>
                    <div style="font-weight:700; font-size:14px;">${escapeHtml(e.reason)}</div>
                    <div style="font-size:12px; color:var(--text-muted);">${escapeHtml(e.created_at)} · Lv.${e.level_after} (${formatNum(e.exp_after)} EXP)</div>
                  </div>
                  <div class="${e.amount >= 0 ? 'amount-plus' : 'amount-minus'}">
                    ${e.amount >= 0 ? '+' : ''}${formatNum(e.amount)} EXP
                  </div>
                </div>
              `
                )
                .join('')}
            </div>`;
    }

    bodyHtml = `
      <div class="card">
        <div class="teacher-tabs" style="margin-bottom:14px;">
          <button type="button" class="tab-pill ${state.studentLogTab === 'currency' ? 'active' : ''}" data-slog-tab="currency">화폐 내역</button>
          <button type="button" class="tab-pill ${state.studentLogTab === 'purchases' ? 'active' : ''}" data-slog-tab="purchases">구매 내역</button>
          <button type="button" class="tab-pill ${state.studentLogTab === 'exp' ? 'active' : ''}" data-slog-tab="exp">경험치 내역</button>
        </div>
        ${listHtml}
      </div>
    `;
  }

  return `
    <header class="topbar">
      <div class="topbar-inner">
        <div class="brand-wrap">
          <div class="brand-logo">반</div>
          <div>
            <div class="brand-name">${escapeHtml(state.settings.className)}</div>
            <div class="brand-sub">${escapeHtml(s.studentNumber)}번 ${escapeHtml(s.name)}</div>
          </div>
        </div>
        <button type="button" class="btn btn-sm btn-outline" id="logout-btn">로그아웃</button>
      </div>
    </header>

    <main class="student-container">${bodyHtml}</main>

    <nav class="bottom-nav">
      <div class="bottom-nav-inner">
        <button type="button" class="nav-tab-btn ${state.studentTab === 'home' ? 'active' : ''}" data-student-tab="home">
          <span>🏠</span><span>홈</span>
        </button>
        <button type="button" class="nav-tab-btn ${state.studentTab === 'shop' ? 'active' : ''}" data-student-tab="shop">
          <span>🛍️</span><span>상점</span>
        </button>
        <button type="button" class="nav-tab-btn ${state.studentTab === 'logs' ? 'active' : ''}" data-student-tab="logs">
          <span>📜</span><span>내역</span>
        </button>
      </div>
    </nav>
  `;
}

function bindStudentEvents() {
  document.getElementById('logout-btn').onclick = logout;

  document.querySelectorAll('[data-student-tab]').forEach((btn) => {
    btn.onclick = () => {
      state.studentTab = btn.dataset.studentTab;
      render();
    };
  });

  document.querySelectorAll('[data-slog-tab]').forEach((btn) => {
    btn.onclick = () => {
      state.studentLogTab = btn.dataset.slogTab;
      render();
    };
  });

  document.querySelectorAll('[data-complete-todo]').forEach((btn) => {
    btn.onclick = async () => {
      const [todoType, refId] = btn.dataset.completeTodo.split(':');
      btn.disabled = true;
      try {
        const res = await api('/api/student/todos/complete', {
          method: 'POST',
          body: { todoType, refId: Number(refId) },
        });
        await loadStudentData();
        render();
        if (res.leveledUp) {
          showToast(`축하합니다! Lv.${res.levelInfo.level}로 레벨업했습니다! (+${res.expAwarded} EXP)`);
        } else {
          showToast(`할 일 완료! +${res.expAwarded} EXP를 획득했습니다.`);
        }
      } catch (err) {
        showToast(err.message, 'error');
        btn.disabled = false;
      }
    };
  });

  document.querySelectorAll('[data-buy-product]').forEach((btn) => {
    btn.onclick = () => {
      const pid = Number(btn.dataset.buyProduct);
      const product = state.studentProducts.find((p) => p.id === pid);
      if (!product) return;
      const unit = state.settings.currencyName;

      openModal(
        '상품 구매 확인',
        `
          <p style="margin-top:0;"><strong>${escapeHtml(product.name)}</strong> 상품을 구매하시겠습니까?</p>
          <p style="color:var(--primary); font-weight:800; font-size:18px;">가격: ${formatNum(product.price)} ${escapeHtml(unit)}</p>
          <p style="font-size:13px; color:var(--text-muted);">구매 시 보유한 학급 화폐에서 즉시 차감됩니다.</p>
          <div class="modal-actions">
            <button type="button" class="btn btn-outline" id="cancel-buy">취소</button>
            <button type="button" class="btn btn-primary" id="confirm-buy">구매 확정</button>
          </div>
        `,
        () => {
          document.getElementById('cancel-buy').onclick = closeModal;
          document.getElementById('confirm-buy').onclick = async () => {
            const confirmBtn = document.getElementById('confirm-buy');
            confirmBtn.disabled = true;
            try {
              await api(`/api/student/products/${pid}/purchase`, { method: 'POST' });
              closeModal();
              await loadStudentData();
              render();
              showToast(`${product.name} 구매가 완료되었습니다!`);
            } catch (err) {
              showToast(err.message, 'error');
              confirmBtn.disabled = false;
            }
          };
        }
      );
    };
  });
}

// ==================== Teacher View ====================

function renderTeacher() {
  const unit = state.settings.currencyName;
  const totalBalance = state.teacherStudents.reduce((acc, s) => acc + s.balance, 0);
  const filteredStudents = state.teacherStudents.filter((s) => {
    const q = state.studentSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      s.name.toLowerCase().includes(q) ||
      s.studentNumber.toLowerCase().includes(q) ||
      (s.roleName && s.roleName.toLowerCase().includes(q))
    );
  });

  let tabContent = '';
  if (state.teacherTab === 'students') {
    const selectedCount = state.selectedStudentIds.size;
    tabContent = `
      <div class="card">
        <div class="toolbar">
          <div class="toolbar-group">
            <input id="student-search-input" class="input" style="width:220px; padding:9px 12px;"
              type="search" placeholder="이름, 번호, 역할 검색..." value="${escapeHtml(state.studentSearch)}" />
            ${
              selectedCount > 0
                ? `
                <button type="button" class="btn btn-sm btn-success" id="bulk-currency-grant">선택 ${selectedCount}명 화폐 지급</button>
                <button type="button" class="btn btn-sm btn-warning" id="bulk-currency-deduct">선택 화폐 차감</button>
                <button type="button" class="btn btn-sm btn-soft" id="bulk-exp-grant">선택 EXP 지급</button>
              `
                : ''
            }
          </div>
          <div class="toolbar-group">
            <button type="button" class="btn btn-sm btn-outline" id="btn-import-excel">엑셀 일괄 등록</button>
            <button type="button" class="btn btn-sm btn-primary" id="btn-add-student">+ 학생 추가</button>
          </div>
        </div>

        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th><input type="checkbox" id="select-all-students" ${
                  filteredStudents.length > 0 && filteredStudents.every((s) => state.selectedStudentIds.has(s.id))
                    ? 'checked'
                    : ''
                } /></th>
                <th>번호</th>
                <th>이름</th>
                <th>잔액</th>
                <th>레벨 / EXP</th>
                <th>역할</th>
                <th>관리</th>
              </tr>
            </thead>
            <tbody>
              ${
                filteredStudents.length === 0
                  ? '<tr><td colspan="7" style="text-align:center; color:var(--text-muted); padding:28px;">등록된 학생이 없습니다. 학생을 추가하거나 엑셀로 일괄 등록해보세요.</td></tr>'
                  : filteredStudents
                      .map(
                        (s) => `
                    <tr>
                      <td><input type="checkbox" class="student-checkbox" data-sid="${s.id}" ${
                        state.selectedStudentIds.has(s.id) ? 'checked' : ''
                      } /></td>
                      <td><strong>${escapeHtml(s.studentNumber)}</strong></td>
                      <td>
                        ${escapeHtml(s.name)}
                        ${!s.isActive ? '<span class="badge badge-danger">중지됨</span>' : ''}
                      </td>
                      <td><strong>${formatNum(s.balance)}</strong> ${escapeHtml(unit)}</td>
                      <td>
                        <span class="badge badge-primary">Lv.${s.level}</span>
                        <span style="font-size:12px; color:var(--text-muted); margin-left:4px;">${formatNum(s.exp)} EXP</span>
                      </td>
                      <td>${s.roleName ? `<span class="badge badge-muted">${escapeHtml(s.roleName)}</span>` : '-'}</td>
                      <td>
                        <div style="display:flex; flex-wrap:wrap; gap:4px;">
                          <button type="button" class="btn btn-sm btn-soft" data-t-currency="${s.id}">화폐</button>
                          <button type="button" class="btn btn-sm btn-outline" data-t-exp="${s.id}">EXP</button>
                          <button type="button" class="btn btn-sm btn-outline" data-t-detail="${s.id}">상세/할일</button>
                          <button type="button" class="btn btn-sm btn-outline" data-t-edit="${s.id}">수정</button>
                          <button type="button" class="btn btn-sm btn-outline" data-t-pin="${s.id}">PIN</button>
                        </div>
                      </td>
                    </tr>
                  `
                      )
                      .join('')
              }
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">최근 화폐 변동 내역</h3>
        </div>
        <div class="log-list">
          ${
            state.teacherCurrencyLogs.length === 0
              ? '<p style="color:var(--text-muted); margin:0;">기록된 내역이 없습니다.</p>'
              : state.teacherCurrencyLogs
                  .slice(0, 15)
                  .map(
                    (l) => `
                  <div class="log-row">
                    <div>
                      <strong>${escapeHtml(l.student_number)} ${escapeHtml(l.student_name)}</strong> · ${escapeHtml(l.reason)}
                      <div style="font-size:12px; color:var(--text-muted);">${escapeHtml(l.created_at)} · 잔액 ${formatNum(l.balance_after)} ${escapeHtml(unit)}</div>
                    </div>
                    <div class="${l.amount >= 0 ? 'amount-plus' : 'amount-minus'}">
                      ${l.amount >= 0 ? '+' : ''}${formatNum(l.amount)} ${escapeHtml(unit)}
                    </div>
                  </div>
                `
                  )
                  .join('')
          }
        </div>
      </div>
    `;
  } else if (state.teacherTab === 'shop') {
    tabContent = `
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">상점 상품 관리</h3>
          <button type="button" class="btn btn-sm btn-primary" id="btn-add-product">+ 상품 등록</button>
        </div>
        <div class="product-grid">
          ${
            state.teacherProducts.length === 0
              ? '<p style="color:var(--text-muted);">등록된 상품이 없습니다.</p>'
              : state.teacherProducts
                  .map(
                    (p) => `
                <div class="product-card">
                  ${
                    p.image_url
                      ? `<img class="product-img" src="${escapeHtml(p.image_url)}" alt="${escapeHtml(p.name)}" />`
                      : '<div class="product-placeholder">🎁</div>'
                  }
                  <div class="product-body">
                    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
                      <span class="product-name" style="margin:0;">${escapeHtml(p.name)}</span>
                      <span class="badge ${p.is_active ? 'badge-success' : 'badge-danger'}">${
                        p.is_active ? '판매중' : '중지'
                      }</span>
                    </div>
                    <div class="product-desc">${escapeHtml(p.description || '')}</div>
                    <div class="price-tag" style="margin-bottom:10px;">${formatNum(p.price)} ${escapeHtml(unit)}</div>
                    <div style="display:flex; gap:6px;">
                      <button type="button" class="btn btn-sm btn-outline" data-edit-product="${p.id}" style="flex:1;">수정</button>
                      <button type="button" class="btn btn-sm btn-danger" data-del-product="${p.id}">삭제</button>
                    </div>
                  </div>
                </div>
              `
                  )
                  .join('')
          }
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">학생 구매 내역</h3>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>일시</th><th>학생</th><th>상품명</th><th>결제 금액</th></tr>
            </thead>
            <tbody>
              ${
                state.teacherPurchases.length === 0
                  ? '<tr><td colspan="4" style="text-align:center; color:var(--text-muted);">구매 내역이 없습니다.</td></tr>'
                  : state.teacherPurchases
                      .map(
                        (p) => `
                    <tr>
                      <td>${escapeHtml(p.created_at)}</td>
                      <td>${escapeHtml(p.student_number)} ${escapeHtml(p.student_name)}</td>
                      <td><strong>${escapeHtml(p.product_name)}</strong></td>
                      <td>${formatNum(p.price)} ${escapeHtml(unit)}</td>
                    </tr>
                  `
                      )
                      .join('')
              }
            </tbody>
          </table>
        </div>
      </div>
    `;
  } else if (state.teacherTab === 'roles') {
    tabContent = `
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">1인 1역할 목록</h3>
          <button type="button" class="btn btn-sm btn-primary" id="btn-add-role">+ 역할 추가</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>역할명</th><th>설명</th><th>기본 오늘 할 일</th><th>완료 보상</th><th>배정 인원</th><th>관리</th></tr>
            </thead>
            <tbody>
              ${
                state.teacherRoles.length === 0
                  ? '<tr><td colspan="6" style="text-align:center; color:var(--text-muted);">등록된 역할이 없습니다.</td></tr>'
                  : state.teacherRoles
                      .map(
                        (r) => `
                    <tr>
                      <td><strong>${escapeHtml(r.name)}</strong></td>
                      <td>${escapeHtml(r.description || '-')}</td>
                      <td>${escapeHtml(r.default_todo || '-')}</td>
                      <td>+${formatNum(r.todo_exp_reward)} EXP</td>
                      <td>${r.assigned_count}명</td>
                      <td>
                        <button type="button" class="btn btn-sm btn-outline" data-edit-role="${r.id}">수정</button>
                        <button type="button" class="btn btn-sm btn-danger" data-del-role="${r.id}">삭제</button>
                      </td>
                    </tr>
                  `
                      )
                      .join('')
              }
            </tbody>
          </table>
        </div>
      </div>
    `;
  } else {
    const rules = state.teacherSettings?.levelRules || [];
    tabContent = `
      <div class="card">
        <h3 class="card-title" style="margin-bottom:14px;">학급 기본 설정</h3>
        <form id="settings-form">
          <div class="form-group">
            <label class="form-label">학급 이름</label>
            <input id="set-class-name" class="input" value="${escapeHtml(state.settings.className)}" required />
          </div>
          <div class="form-group">
            <label class="form-label">학급 화폐 단위명</label>
            <input id="set-currency-name" class="input" value="${escapeHtml(state.settings.currencyName)}" required />
          </div>
          <button type="submit" class="btn btn-primary">설정 저장</button>
        </form>
      </div>

      <div class="card">
        <h3 class="card-title" style="margin-bottom:14px;">교사 비밀번호 변경</h3>
        <form id="teacher-pw-form">
          <div class="form-group">
            <label class="form-label">현재 비밀번호</label>
            <input id="pw-current" type="password" class="input" required />
          </div>
          <div class="form-group">
            <label class="form-label">새 비밀번호 (4자 이상)</label>
            <input id="pw-new" type="password" class="input" minlength="4" required />
          </div>
          <button type="submit" class="btn btn-primary">비밀번호 변경</button>
        </form>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">데이터 백업 및 복구</h3>
        </div>
        <p style="font-size:13px; color:var(--text-muted); margin-top:0;">학생, 화폐, 경험치, 상점, 역할 데이터를 JSON 파일로 백업하거나 복원할 수 있습니다.</p>
        <div style="display:flex; flex-wrap:wrap; gap:10px; align-items:center;">
          <a href="/api/teacher/backup" class="btn btn-outline">백업 파일 다운로드 (.json)</a>
          <label class="btn btn-soft" style="cursor:pointer;">
            백업 파일 복구하기
            <input type="file" id="restore-file-input" accept=".json" class="hidden" />
          </label>
        </div>
      </div>

      <div class="card">
        <h3 class="card-title" style="margin-bottom:10px;">레벨별 누적 필요 경험치</h3>
        <p style="font-size:13px; color:var(--text-muted); margin-top:0;">현재 Lv.1 ~ Lv.${rules.length}까지 설정되어 있습니다.</p>
        <div style="display:flex; flex-wrap:wrap; gap:6px;">
          ${rules
            .slice(0, 10)
            .map((r) => `<span class="badge badge-muted">Lv.${r.level}: ${formatNum(r.required_exp)} EXP</span>`)
            .join('')}
        </div>
      </div>
    `;
  }

  return `
    <header class="topbar">
      <div class="topbar-inner">
        <div class="brand-wrap">
          <div class="brand-logo">교</div>
          <div>
            <div class="brand-name">${escapeHtml(state.settings.className)} 관리</div>
            <div class="brand-sub">교사 관리자 모드</div>
          </div>
        </div>
        <button type="button" class="btn btn-sm btn-outline" id="logout-btn">로그아웃</button>
      </div>
    </header>

    <main class="container">
      ${
        state.settings.isDefaultTeacherPassword
          ? `<div class="warning-banner">
              <span>현재 초기 교사 비밀번호(1234)를 사용 중입니다. 보안을 위해 비밀번호를 변경해주세요.</span>
              <button type="button" class="btn btn-sm btn-warning" id="go-pw-settings">변경하기</button>
            </div>`
          : ''
      }

      <div class="stats-grid">
        <div class="stat-card">
          <div class="stat-label">전체 학생</div>
          <div class="stat-value">${state.teacherStudents.length}명</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">총 유통 화폐</div>
          <div class="stat-value">${formatNum(totalBalance)} ${escapeHtml(unit)}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">등록된 상품</div>
          <div class="stat-value">${state.teacherProducts.length}개</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">운영 역할</div>
          <div class="stat-value">${state.teacherRoles.length}개</div>
        </div>
      </div>

      <div class="teacher-tabs">
        <button type="button" class="tab-pill ${state.teacherTab === 'students' ? 'active' : ''}" data-teacher-tab="students">학생 &amp; 경제 관리</button>
        <button type="button" class="tab-pill ${state.teacherTab === 'shop' ? 'active' : ''}" data-teacher-tab="shop">상점 &amp; 구매내역</button>
        <button type="button" class="tab-pill ${state.teacherTab === 'roles' ? 'active' : ''}" data-teacher-tab="roles">1인 1역할</button>
        <button type="button" class="tab-pill ${state.teacherTab === 'settings' ? 'active' : ''}" data-teacher-tab="settings">설정 &amp; 백업</button>
      </div>

      ${tabContent}
    </main>
  `;
}

function openCurrencyModal(studentIds, defaultType = 'grant', titleLabel = '') {
  const unit = state.settings.currencyName;
  openModal(
    titleLabel || (defaultType === 'grant' ? '학급 화폐 지급' : '학급 화폐 차감'),
    `
      <form id="currency-modal-form">
        <div class="form-group">
          <label class="form-label">작업 구분</label>
          <select id="cur-type" class="select">
            <option value="grant" ${defaultType === 'grant' ? 'selected' : ''}>지급 (+)</option>
            <option value="deduct" ${defaultType === 'deduct' ? 'selected' : ''}>차감 (-)</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">금액 (${escapeHtml(unit)})</label>
          <input id="cur-amount" class="input" type="number" min="1" step="1" placeholder="예: 50" required />
        </div>
        <div class="form-group">
          <label class="form-label">사유</label>
          <input id="cur-reason" class="input" type="text" placeholder="예: 주간 청소 우수 보상" required />
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline" id="cur-cancel">취소</button>
          <button type="submit" class="btn btn-primary">적용하기</button>
        </div>
      </form>
    `,
    () => {
      document.getElementById('cur-cancel').onclick = closeModal;
      document.getElementById('currency-modal-form').onsubmit = async (e) => {
        e.preventDefault();
        const type = document.getElementById('cur-type').value;
        const amount = Number(document.getElementById('cur-amount').value);
        const reason = document.getElementById('cur-reason').value.trim();
        try {
          if (studentIds.length === 1) {
            await api(`/api/teacher/students/${studentIds[0]}/currency`, {
              method: 'POST',
              body: { type, amount, reason },
            });
          } else {
            await api('/api/teacher/currency/bulk', {
              method: 'POST',
              body: { studentIds, type, amount, reason },
            });
          }
          closeModal();
          await loadTeacherData();
          render();
          showToast('화폐 변동이 반영되었습니다.');
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    }
  );
}

function openExpModal(studentIds, titleLabel = '경험치 지급/차감') {
  openModal(
    titleLabel,
    `
      <form id="exp-modal-form">
        <div class="form-group">
          <label class="form-label">작업 구분</label>
          <select id="exp-type" class="select">
            <option value="grant">경험치 지급 (+)</option>
            <option value="deduct">경험치 차감 (-)</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">경험치 (EXP)</label>
          <input id="exp-amount" class="input" type="number" min="1" step="1" placeholder="예: 30" required />
        </div>
        <div class="form-group">
          <label class="form-label">사유</label>
          <input id="exp-reason" class="input" type="text" placeholder="예: 발표 참여 보상" required />
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline" id="exp-cancel">취소</button>
          <button type="submit" class="btn btn-primary">적용하기</button>
        </div>
      </form>
    `,
    () => {
      document.getElementById('exp-cancel').onclick = closeModal;
      document.getElementById('exp-modal-form').onsubmit = async (e) => {
        e.preventDefault();
        const type = document.getElementById('exp-type').value;
        const amount = Number(document.getElementById('exp-amount').value);
        const reason = document.getElementById('exp-reason').value.trim();
        try {
          if (studentIds.length === 1) {
            await api(`/api/teacher/students/${studentIds[0]}/exp`, {
              method: 'POST',
              body: { type, amount, reason },
            });
          } else {
            await api('/api/teacher/exp/bulk', {
              method: 'POST',
              body: { studentIds, type, amount, reason },
            });
          }
          closeModal();
          await loadTeacherData();
          render();
          showToast('경험치가 반영되었습니다.');
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    }
  );
}

function openStudentFormModal(existing = null) {
  const roleOptions = [
    '<option value="">역할 없음</option>',
    ...state.teacherRoles.map(
      (r) =>
        `<option value="${r.id}" ${existing?.roleId === r.id ? 'selected' : ''}>${escapeHtml(r.name)}</option>`
    ),
  ].join('');

  openModal(
    existing ? '학생 정보 수정' : '학생 추가',
    `
      <form id="student-form">
        <div class="form-group">
          <label class="form-label">학생 번호</label>
          <input id="st-number" class="input" value="${escapeHtml(existing?.studentNumber || '')}" placeholder="예: 10101" required />
        </div>
        <div class="form-group">
          <label class="form-label">이름</label>
          <input id="st-name" class="input" value="${escapeHtml(existing?.name || '')}" placeholder="예: 홍길동" required />
        </div>
        ${
          existing
            ? `
            <div class="form-group">
              <label class="form-label">계정 상태</label>
              <select id="st-active" class="select">
                <option value="1" ${existing.isActive ? 'selected' : ''}>활성 (사용 가능)</option>
                <option value="0" ${!existing.isActive ? 'selected' : ''}>사용 중지</option>
              </select>
            </div>
          `
            : `
            <div class="form-group">
              <label class="form-label">초기 PIN (4자리 숫자)</label>
              <input id="st-pin" class="input" maxlength="4" pattern="\\d{4}" placeholder="예: 1234" required />
            </div>
            <div class="form-group">
              <label class="form-label">초기 잔액</label>
              <input id="st-balance" class="input" type="number" min="0" value="0" />
            </div>
          `
        }
        <div class="form-group">
          <label class="form-label">배정 역할</label>
          <select id="st-role" class="select">${roleOptions}</select>
        </div>
        <div class="modal-actions">
          ${existing ? `<button type="button" class="btn btn-danger" id="st-delete" style="margin-right:auto;">학생 삭제</button>` : ''}
          <button type="button" class="btn btn-outline" id="st-cancel">취소</button>
          <button type="submit" class="btn btn-primary">저장</button>
        </div>
      </form>
    `,
    () => {
      document.getElementById('st-cancel').onclick = closeModal;
      if (existing) {
        document.getElementById('st-delete').onclick = async () => {
          if (!confirm(`${existing.name} 학생을 정말 삭제하시겠습니까?`)) return;
          try {
            await api(`/api/teacher/students/${existing.id}`, { method: 'DELETE' });
            closeModal();
            await loadTeacherData();
            render();
            showToast('학생이 삭제되었습니다.');
          } catch (err) {
            showToast(err.message, 'error');
          }
        };
      }
      document.getElementById('student-form').onsubmit = async (e) => {
        e.preventDefault();
        const studentNumber = document.getElementById('st-number').value.trim();
        const name = document.getElementById('st-name').value.trim();
        const roleVal = document.getElementById('st-role').value;
        const roleId = roleVal ? Number(roleVal) : null;

        try {
          if (existing) {
            const isActive = document.getElementById('st-active').value === '1';
            await api(`/api/teacher/students/${existing.id}`, {
              method: 'PUT',
              body: { studentNumber, name, roleId, isActive },
            });
          } else {
            const pin = document.getElementById('st-pin').value.trim();
            const balance = Number(document.getElementById('st-balance').value || 0);
            await api('/api/teacher/students', {
              method: 'POST',
              body: { studentNumber, name, pin, balance, roleId },
            });
          }
          closeModal();
          await loadTeacherData();
          render();
          showToast(existing ? '학생 정보가 수정되었습니다.' : '새 학생이 등록되었습니다.');
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    }
  );
}

async function openStudentDetailModal(studentId) {
  try {
    const detail = await api(`/api/teacher/students/${studentId}`);
    const s = detail.student;
    const unit = state.settings.currencyName;
    openModal(
      `${s.studentNumber}번 ${s.name} 상세 정보`,
      `
        <div style="background:var(--surface-soft); padding:12px; border-radius:12px; margin-bottom:14px;">
          <div><strong>잔액:</strong> ${formatNum(s.balance)} ${escapeHtml(unit)} · <strong>Lv.${s.level}</strong> (${formatNum(s.exp)} EXP)</div>
          <div style="margin-top:4px;"><strong>역할:</strong> ${escapeHtml(s.roleName || '없음')}</div>
        </div>

        <h4 style="margin:0 0 8px;">오늘 할 일 추가 (${escapeHtml(detail.today)})</h4>
        <form id="add-todo-form" style="display:flex; gap:6px; margin-bottom:12px;">
          <input id="todo-title-input" class="input" placeholder="할 일 내용 입력" required style="flex:1;" />
          <input id="todo-exp-input" class="input" type="number" min="0" value="10" style="width:76px;" title="보상 EXP" />
          <button type="submit" class="btn btn-sm btn-primary">추가</button>
        </form>
        <div id="custom-todo-list" style="margin-bottom:16px;">
          ${
            detail.customTodos.length === 0
              ? '<p style="font-size:13px; color:var(--text-muted); margin:0;">추가된 개별 할 일이 없습니다.</p>'
              : detail.customTodos
                  .map(
                    (t) => `
                <div class="log-row" style="margin-bottom:6px; padding:8px 10px;">
                  <span>${escapeHtml(t.title)} (+${t.exp_reward} EXP)</span>
                  <button type="button" class="btn btn-sm btn-outline" data-del-todo="${t.id}">삭제</button>
                </div>
              `
                  )
                  .join('')
          }
        </div>

        <h4 style="margin:0 0 8px;">최근 구매 내역</h4>
        <div style="max-height:150px; overflow-y:auto;">
          ${
            detail.purchases.length === 0
              ? '<p style="font-size:13px; color:var(--text-muted); margin:0;">구매 내역이 없습니다.</p>'
              : detail.purchases
                  .map(
                    (p) => `<div style="font-size:13px; padding:4px 0; border-bottom:1px solid var(--border);">${escapeHtml(p.created_at)} · ${escapeHtml(p.product_name)} (${formatNum(p.price)} ${escapeHtml(unit)})</div>`
                  )
                  .join('')
          }
        </div>
      `,
      () => {
        document.getElementById('add-todo-form').onsubmit = async (e) => {
          e.preventDefault();
          const title = document.getElementById('todo-title-input').value.trim();
          const expReward = Number(document.getElementById('todo-exp-input').value || 10);
          try {
            await api(`/api/teacher/students/${studentId}/todos`, {
              method: 'POST',
              body: { title, expReward },
            });
            showToast('할 일이 추가되었습니다.');
            openStudentDetailModal(studentId);
          } catch (err) {
            showToast(err.message, 'error');
          }
        };

        document.querySelectorAll('[data-del-todo]').forEach((btn) => {
          btn.onclick = async () => {
            try {
              await api(`/api/teacher/todos/${btn.dataset.delTodo}`, { method: 'DELETE' });
              openStudentDetailModal(studentId);
            } catch (err) {
              showToast(err.message, 'error');
            }
          };
        });
      }
    );
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function openProductModal(existing = null) {
  openModal(
    existing ? '상품 수정' : '새 상품 등록',
    `
      <form id="product-form">
        <div class="form-group">
          <label class="form-label">상품명</label>
          <input id="prod-name" class="input" value="${escapeHtml(existing?.name || '')}" required />
        </div>
        <div class="form-group">
          <label class="form-label">가격 (${escapeHtml(state.settings.currencyName)})</label>
          <input id="prod-price" class="input" type="number" min="0" value="${existing?.price ?? 50}" required />
        </div>
        <div class="form-group">
          <label class="form-label">설명</label>
          <textarea id="prod-desc" class="textarea" rows="2">${escapeHtml(existing?.description || '')}</textarea>
        </div>
        <div class="form-group">
          <label class="form-label">상품 이미지 업로드 (선택)</label>
          <input id="prod-file" class="input" type="file" accept="image/*" />
        </div>
        <div class="form-group">
          <label class="form-label">판매 상태</label>
          <select id="prod-active" class="select">
            <option value="1" ${!existing || existing.is_active ? 'selected' : ''}>판매중</option>
            <option value="0" ${existing && !existing.is_active ? 'selected' : ''}>판매 중지</option>
          </select>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline" id="prod-cancel">취소</button>
          <button type="submit" class="btn btn-primary">저장</button>
        </div>
      </form>
    `,
    () => {
      document.getElementById('prod-cancel').onclick = closeModal;
      document.getElementById('product-form').onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData();
        fd.append('name', document.getElementById('prod-name').value.trim());
        fd.append('price', document.getElementById('prod-price').value);
        fd.append('description', document.getElementById('prod-desc').value.trim());
        fd.append('isActive', document.getElementById('prod-active').value);
        const file = document.getElementById('prod-file').files[0];
        if (file) fd.append('image', file);

        try {
          await api(existing ? `/api/teacher/products/${existing.id}` : '/api/teacher/products', {
            method: existing ? 'PUT' : 'POST',
            body: fd,
          });
          closeModal();
          await loadTeacherData();
          render();
          showToast(existing ? '상품이 수정되었습니다.' : '상품이 등록되었습니다.');
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    }
  );
}

function openRoleModal(existing = null) {
  openModal(
    existing ? '역할 수정' : '새 역할 등록',
    `
      <form id="role-form">
        <div class="form-group">
          <label class="form-label">역할명</label>
          <input id="role-name" class="input" value="${escapeHtml(existing?.name || '')}" placeholder="예: 에너지 지킴이" required />
        </div>
        <div class="form-group">
          <label class="form-label">역할 설명</label>
          <input id="role-desc" class="input" value="${escapeHtml(existing?.description || '')}" placeholder="예: 쉬는 시간 및 하교 시 조명/에어컨 소등 확인" />
        </div>
        <div class="form-group">
          <label class="form-label">기본 오늘 할 일 (학생 화면에 자동 연동)</label>
          <input id="role-todo" class="input" value="${escapeHtml(existing?.default_todo || '')}" placeholder="예: 교실 불 끄기 점검" />
        </div>
        <div class="form-group">
          <label class="form-label">오늘 할 일 완료 보상 (EXP)</label>
          <input id="role-exp" class="input" type="number" min="0" value="${existing?.todo_exp_reward ?? 10}" />
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline" id="role-cancel">취소</button>
          <button type="submit" class="btn btn-primary">저장</button>
        </div>
      </form>
    `,
    () => {
      document.getElementById('role-cancel').onclick = closeModal;
      document.getElementById('role-form').onsubmit = async (e) => {
        e.preventDefault();
        const body = {
          name: document.getElementById('role-name').value.trim(),
          description: document.getElementById('role-desc').value.trim(),
          defaultTodo: document.getElementById('role-todo').value.trim(),
          todoExpReward: Number(document.getElementById('role-exp').value || 0),
        };
        try {
          await api(existing ? `/api/teacher/roles/${existing.id}` : '/api/teacher/roles', {
            method: existing ? 'PUT' : 'POST',
            body,
          });
          closeModal();
          await loadTeacherData();
          render();
          showToast(existing ? '역할이 수정되었습니다.' : '새 역할이 등록되었습니다.');
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    }
  );
}

function bindTeacherEvents() {
  document.getElementById('logout-btn').onclick = logout;

  const goPwBtn = document.getElementById('go-pw-settings');
  if (goPwBtn) {
    goPwBtn.onclick = () => {
      state.teacherTab = 'settings';
      render();
    };
  }

  document.querySelectorAll('[data-teacher-tab]').forEach((btn) => {
    btn.onclick = () => {
      state.teacherTab = btn.dataset.teacherTab;
      render();
    };
  });

  // Students Tab
  const searchInput = document.getElementById('student-search-input');
  if (searchInput) {
    searchInput.oninput = (e) => {
      state.studentSearch = e.target.value;
      render();
      const el = document.getElementById('student-search-input');
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    };
  }

  const selectAll = document.getElementById('select-all-students');
  if (selectAll) {
    selectAll.onchange = (e) => {
      const checked = e.target.checked;
      document.querySelectorAll('.student-checkbox').forEach((cb) => {
        const sid = Number(cb.dataset.sid);
        if (checked) state.selectedStudentIds.add(sid);
        else state.selectedStudentIds.delete(sid);
      });
      render();
    };
  }

  document.querySelectorAll('.student-checkbox').forEach((cb) => {
    cb.onchange = (e) => {
      const sid = Number(cb.dataset.sid);
      if (e.target.checked) state.selectedStudentIds.add(sid);
      else state.selectedStudentIds.delete(sid);
      render();
    };
  });

  const bulkGrant = document.getElementById('bulk-currency-grant');
  if (bulkGrant) {
    bulkGrant.onclick = () => openCurrencyModal([...state.selectedStudentIds], 'grant', '선택 학생 화폐 일괄 지급');
  }
  const bulkDeduct = document.getElementById('bulk-currency-deduct');
  if (bulkDeduct) {
    bulkDeduct.onclick = () => openCurrencyModal([...state.selectedStudentIds], 'deduct', '선택 학생 화폐 일괄 차감');
  }
  const bulkExp = document.getElementById('bulk-exp-grant');
  if (bulkExp) {
    bulkExp.onclick = () => openExpModal([...state.selectedStudentIds], '선택 학생 경험치 일괄 지급');
  }

  const addStudentBtn = document.getElementById('btn-add-student');
  if (addStudentBtn) addStudentBtn.onclick = () => openStudentFormModal(null);

  const importBtn = document.getElementById('btn-import-excel');
  if (importBtn) {
    importBtn.onclick = () => {
      openModal(
        '엑셀 파일로 학생 일괄 등록',
        `
          <p style="font-size:13px; color:var(--text-muted); margin-top:0;">
            열 이름: <strong>학생번호, 이름, PIN, 초기잔액, 역할</strong> (xlsx, xls, csv 지원)
          </p>
          <div style="margin-bottom:14px;">
            <a href="/api/teacher/students/template" class="btn btn-sm btn-soft">샘플 엑셀 양식 다운로드</a>
          </div>
          <form id="excel-import-form">
            <div class="form-group">
              <input id="excel-file" type="file" accept=".xlsx,.xls,.csv" class="input" required />
            </div>
            <div class="modal-actions">
              <button type="button" class="btn btn-outline" id="excel-cancel">취소</button>
              <button type="submit" class="btn btn-primary">일괄 등록 실행</button>
            </div>
          </form>
        `,
        () => {
          document.getElementById('excel-cancel').onclick = closeModal;
          document.getElementById('excel-import-form').onsubmit = async (e) => {
            e.preventDefault();
            const file = document.getElementById('excel-file').files[0];
            if (!file) return;
            const fd = new FormData();
            fd.append('file', file);
            try {
              const res = await api('/api/teacher/students/import', { method: 'POST', body: fd });
              closeModal();
              await loadTeacherData();
              render();
              showToast(`${res.added}명 등록 완료${res.skipped?.length ? ` (건너뜀 ${res.skipped.length}건)` : ''}`);
            } catch (err) {
              showToast(err.message, 'error');
            }
          };
        }
      );
    };
  }

  document.querySelectorAll('[data-t-currency]').forEach((btn) => {
    btn.onclick = () => {
      const sid = Number(btn.dataset.tCurrency);
      const st = state.teacherStudents.find((s) => s.id === sid);
      openCurrencyModal([sid], 'grant', `${st?.name || ''} 화폐 지급/차감`);
    };
  });

  document.querySelectorAll('[data-t-exp]').forEach((btn) => {
    btn.onclick = () => {
      const sid = Number(btn.dataset.tExp);
      const st = state.teacherStudents.find((s) => s.id === sid);
      openExpModal([sid], `${st?.name || ''} 경험치 지급/차감`);
    };
  });

  document.querySelectorAll('[data-t-detail]').forEach((btn) => {
    btn.onclick = () => openStudentDetailModal(Number(btn.dataset.tDetail));
  });

  document.querySelectorAll('[data-t-edit]').forEach((btn) => {
    btn.onclick = () => {
      const st = state.teacherStudents.find((s) => s.id === Number(btn.dataset.tEdit));
      if (st) openStudentFormModal(st);
    };
  });

  document.querySelectorAll('[data-t-pin]').forEach((btn) => {
    btn.onclick = () => {
      const sid = Number(btn.dataset.tPin);
      const st = state.teacherStudents.find((s) => s.id === sid);
      openModal(
        `${st?.name || ''} PIN 재설정`,
        `
          <form id="reset-pin-form">
            <div class="form-group">
              <label class="form-label">새 PIN (4자리 숫자)</label>
              <input id="new-student-pin" class="input" maxlength="4" pattern="\\d{4}" placeholder="예: 0000" required />
            </div>
            <div class="modal-actions">
              <button type="button" class="btn btn-outline" id="pin-cancel">취소</button>
              <button type="submit" class="btn btn-primary">재설정</button>
            </div>
          </form>
        `,
        () => {
          document.getElementById('pin-cancel').onclick = closeModal;
          document.getElementById('reset-pin-form').onsubmit = async (e) => {
            e.preventDefault();
            const pin = document.getElementById('new-student-pin').value.trim();
            try {
              await api(`/api/teacher/students/${sid}/reset-pin`, { method: 'POST', body: { pin } });
              closeModal();
              showToast('학생 PIN이 재설정되었습니다.');
            } catch (err) {
              showToast(err.message, 'error');
            }
          };
        }
      );
    };
  });

  // Shop Tab
  const addProdBtn = document.getElementById('btn-add-product');
  if (addProdBtn) addProdBtn.onclick = () => openProductModal(null);

  document.querySelectorAll('[data-edit-product]').forEach((btn) => {
    btn.onclick = () => {
      const p = state.teacherProducts.find((item) => item.id === Number(btn.dataset.editProduct));
      if (p) openProductModal(p);
    };
  });

  document.querySelectorAll('[data-del-product]').forEach((btn) => {
    btn.onclick = async () => {
      if (!confirm('이 상품을 삭제하시겠습니까?')) return;
      try {
        await api(`/api/teacher/products/${btn.dataset.delProduct}`, { method: 'DELETE' });
        await loadTeacherData();
        render();
        showToast('상품이 삭제되었습니다.');
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  });

  // Roles Tab
  const addRoleBtn = document.getElementById('btn-add-role');
  if (addRoleBtn) addRoleBtn.onclick = () => openRoleModal(null);

  document.querySelectorAll('[data-edit-role]').forEach((btn) => {
    btn.onclick = () => {
      const r = state.teacherRoles.find((item) => item.id === Number(btn.dataset.editRole));
      if (r) openRoleModal(r);
    };
  });

  document.querySelectorAll('[data-del-role]').forEach((btn) => {
    btn.onclick = async () => {
      if (!confirm('이 역할을 삭제하시겠습니까? 배정된 학생은 역할 없음 상태가 됩니다.')) return;
      try {
        await api(`/api/teacher/roles/${btn.dataset.delRole}`, { method: 'DELETE' });
        await loadTeacherData();
        render();
        showToast('역할이 삭제되었습니다.');
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  });

  // Settings Tab
  const settingsForm = document.getElementById('settings-form');
  if (settingsForm) {
    settingsForm.onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api('/api/teacher/settings', {
          method: 'PUT',
          body: {
            className: document.getElementById('set-class-name').value.trim(),
            currencyName: document.getElementById('set-currency-name').value.trim(),
          },
        });
        await loadTeacherData();
        render();
        showToast('학급 설정이 저장되었습니다.');
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  }

  const pwForm = document.getElementById('teacher-pw-form');
  if (pwForm) {
    pwForm.onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api('/api/auth/teacher/password', {
          method: 'POST',
          body: {
            currentPassword: document.getElementById('pw-current').value,
            newPassword: document.getElementById('pw-new').value,
          },
        });
        state.settings.isDefaultTeacherPassword = false;
        pwForm.reset();
        render();
        showToast('교사 비밀번호가 변경되었습니다.');
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  }

  const restoreInput = document.getElementById('restore-file-input');
  if (restoreInput) {
    restoreInput.onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      if (!confirm('현재 데이터가 백업 파일 내용으로 덮어쓰여집니다. 계속하시겠습니까?')) {
        e.target.value = '';
        return;
      }
      try {
        const text = await file.text();
        const json = JSON.parse(text);
        await api('/api/teacher/restore', { method: 'POST', body: json });
        await loadTeacherData();
        render();
        showToast('데이터 복구가 완료되었습니다.');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        e.target.value = '';
      }
    };
  }
}

// ==================== Main Render ====================

function render() {
  const app = document.getElementById('app');
  if (state.loading) {
    app.innerHTML = '<div class="auth-page"><p>불러오는 중...</p></div>';
    return;
  }

  if (!state.auth?.authenticated) {
    app.innerHTML = renderAuth();
    bindAuthEvents();
    return;
  }

  if (state.auth.userType === 'student') {
    app.innerHTML = renderStudent();
    bindStudentEvents();
    return;
  }

  if (state.auth.userType === 'teacher') {
    app.innerHTML = renderTeacher();
    bindTeacherEvents();
  }
}

bootstrap();
