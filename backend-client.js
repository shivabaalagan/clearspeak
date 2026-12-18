const apiRequest = async (path, options = {}) => {
  const headers = { Accept: 'application/json', ...(options.body ? { 'Content-Type': 'application/json' } : {}) };
  const method = String(options.method || 'GET').toUpperCase();
  let retryRateLimit = method === 'GET' || path === '/api/auth/student-login' || (path === '/api/student' && method === 'POST');
  if (path === '/api/auth/login') {
    try { retryRateLimit = (JSON.parse(options.body || '{}').action || 'login') === 'login'; } catch { retryRateLimit = false; }
  }
  let response;
  for (let attempt = 0; ; attempt += 1) {
    response = await fetch(path, { ...options, headers, credentials: 'same-origin', cache: 'no-store' });
    if (response.status !== 429 || !retryRateLimit || attempt >= 7) break;
    if (attempt === 0 && typeof window.toast === 'function') window.toast('The service is busy. This request will retry automatically.');
    await response.body?.cancel().catch(() => {});
    const retryAfter = Number(response.headers.get('Retry-After'));
    const backoff = Math.min(30000, 1500 * (2 ** attempt));
    const minimum = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 0;
    const waitMs = Math.min(120000, Math.max(minimum, backoff)) + Math.random() * 750;
    await new Promise(resolve => setTimeout(resolve, waitMs));
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
  return data;
};

const escapeRosterText = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
let currentRoster = [];
let selectedAttendanceDate = '';
let studentProfile = null;
let recoveryAccessToken = '';

const showAdminLinks = visible => {
  document.querySelectorAll('[data-screen="attendance"],[data-screen="admin"]').forEach(button => {
    button.hidden = !visible;
  });
  const attendanceLink = document.querySelector('[data-go="attendance"]');
  if (attendanceLink) attendanceLink.hidden = !visible;
};

const showLearnerLinks = (visible, role = '') => {
  document.querySelectorAll('#nav button').forEach(button => {
    if (button.dataset.screen === 'attendance') return;
    if (button.id === 'studentTaskNav') button.hidden = role !== 'student';
    else button.hidden = !visible;
  });
};

const navigate = go;
window.go = ((originalGo) => function(screen) {
  if ((screen === 'admin' || screen === 'attendance') && !state.isAdmin) {
    toast('This area is available to the three administrators only.');
    return;
  }
  if (!state.isAdmin && !state.isStudent) {
    toast('Sign in with your student email or administrator account to continue.');
    return;
  }
  if (screen === 'student-task' && !state.isStudent) {
    toast('Today’s task is available to signed-in students.');
    return;
  }
  return originalGo(screen);
})(go);

window.renderRoster = function() {
  const body = document.querySelector('#rosterBody');
  if (!body) return;
  if (!state.isAdmin) {
    body.innerHTML = '<tr><td colspan="4">Attendance is managed by the course administrators.</td></tr>';
    return;
  }
  body.innerHTML = currentRoster.map(student => {
    const status = state.attendance[student.registerNumber] || 'Not marked';
    return `<tr><td><b>${escapeRosterText(student.registerNumber)}</b><div>${escapeRosterText(student.name)}</div></td><td><div class="roster-email-editor"><input type="email" aria-label="${escapeRosterText(student.name)} student email" placeholder="student@college.edu" value="${escapeRosterText(student.email || '')}" data-student-email="${escapeRosterText(student.registerNumber)}"><button data-save-student-email="${escapeRosterText(student.registerNumber)}">Save email</button></div></td><td>${escapeRosterText(state.className)}</td><td><div class="toggle-group"><button class="${status === 'Present' ? 'chosen-present' : ''}" data-register="${escapeRosterText(student.registerNumber)}" data-status="Present">Present</button><button class="${status === 'Absent' ? 'chosen-absent' : ''}" data-register="${escapeRosterText(student.registerNumber)}" data-status="Absent">Absent</button></div><small>${status === 'Not marked' ? 'Not marked yet' : `Marked ${status.toLowerCase()}`}</small></td></tr>`;
  }).join('');
  document.querySelectorAll('#rosterBody button[data-register]').forEach(button => {
    button.onclick = async () => {
      const registerNumber = button.dataset.register;
      const student = currentRoster.find(item => item.registerNumber === registerNumber);
      const previous = state.attendance[registerNumber] || 'Not marked';
      state.attendance[registerNumber] = button.dataset.status;
      renderRoster();
      try {
        await apiRequest('/api/admin/attendance', { method: 'PUT', body: JSON.stringify({ date: selectedAttendanceDate, attendance: { [registerNumber]: state.attendance[registerNumber] } }) });
        toast(`${student?.name || registerNumber} marked ${state.attendance[registerNumber].toLowerCase()}.`);
      } catch (error) {
        state.attendance[registerNumber] = previous;
        renderRoster();
        toast(error.message);
      }
    };
  });
  document.querySelectorAll('#rosterBody button[data-save-student-email]').forEach(button => {
    button.onclick = async () => {
      const registerNumber = button.dataset.saveStudentEmail;
      const input = document.querySelector(`[data-student-email="${registerNumber}"]`);
      button.disabled = true;
      try {
        await apiRequest('/api/admin/students', { method: 'PATCH', body: JSON.stringify({ registerNumber, email: input?.value || '' }) });
        await loadAdminState();
        toast('Student login email saved. Create a matching Auth user before the student signs in.');
      } catch (error) {
        button.disabled = false;
        toast(error.message);
      }
    };
  });
};

const originalAdminScheduleRenderer = renderAdminSchedule;
window.renderAdminSchedule = function() {
  originalAdminScheduleRenderer();
  document.querySelectorAll('[data-remove-session]').forEach(button => {
    button.onclick = async () => {
      try {
        await apiRequest(`/api/admin/lessons?id=${encodeURIComponent(button.dataset.removeSession)}`, { method: 'DELETE' });
        await loadAdminState();
        toast('Lesson removed from the schedule.');
      } catch (error) { toast(error.message); }
    };
  });
};

function applyCourseState(data) {
  state.className = data.className || 'CSE-D';
  state.syllabus = data.syllabus || '23ENP101';
  state.accent = data.accent || 'en-GB';
  state.level = data.level || 'Beginner';
  state.courseStarted = Boolean(data.courseStarted);
  state.startDate = data.startDate || '';
  state.classTime = data.classTime || '09:00';
  state.sessions = Array.isArray(data.sessions) ? data.sessions : [];
  state.attendance = {};
  state.isAdmin = false;
  state.isStudent = false;
  studentProfile = null;
  currentRoster = [];
  showAdminLinks(false);
  showLearnerLinks(false);
  const ownStatus = document.querySelector('#homeAttendance');
  if (ownStatus) { ownStatus.textContent = 'Managed by admin'; ownStatus.className = 'status'; }
  updateAdmin();
  updateRoleUI();
}

async function loadAdminState() {
  const data = await apiRequest('/api/admin/state');
  Object.assign(state, data.settings, { sessions: data.sessions || [], attendance: data.attendance || {}, isAdmin: true, isStudent: false });
  studentProfile = null;
  const classSelect = document.querySelector('#classSelect');
  if (classSelect) classSelect.value = state.className;
  currentRoster = data.roster || [];
  selectedAttendanceDate = data.attendanceDate || '';
  const dateLabel = document.querySelector('#attendanceDate');
  if (dateLabel) dateLabel.textContent = selectedAttendanceDate || 'Today';
  showAdminLinks(true);
  showLearnerLinks(true, 'admin');
  updateAdmin();
  updateRoleUI();
}

function taskInstructions(task) {
  const unit = task.unit.toLowerCase();
  if (unit.includes('unit i') || unit.includes('listening')) return 'Listen to the lesson, then type the main idea and two details you heard.';
  if (unit.includes('unit ii') || unit.includes('reading')) return 'Read the lesson carefully, then type a short summary in your own words.';
  if (unit.includes('unit iii') || unit.includes('writing')) return 'Write a short, clear workplace response related to today’s topic.';
  if (unit.includes('unit iv') || unit.includes('soft skills')) return 'Describe one useful communication skill and how you would use it at work.';
  if (unit.includes('unit v') || unit.includes('speaking')) return 'Practise speaking about this topic aloud, then type your main points or transcript.';
  return 'Review today’s lesson and write a short example of how you would use it in an MNC workplace.';
}

function renderStudentTasks(data) {
  const identity = document.querySelector('#studentIdentity');
  if (identity && data.student) identity.textContent = `${data.student.name} · ${data.student.registerNumber}`;
  const list = document.querySelector('#studentTaskList');
  if (!list) return;
  if (!data.courseStarted) {
    list.innerHTML = '<div class="activity-card"><h2>Waiting for your administrator</h2><p>The course has not started yet. Your task will appear here after an administrator publishes the schedule.</p></div>';
    return;
  }
  if (!data.tasks?.length) {
    list.innerHTML = '<div class="activity-card"><h2>No task scheduled for today</h2><p>There is no published lesson for your class today. Check again later.</p></div>';
    return;
  }
  list.innerHTML = data.tasks.map(task => `<article class="activity-card task-card ${task.completed ? 'completed' : ''}"><div class="panel-head"><div><div class="eyebrow">${escapeRosterText(task.unit)} · ${escapeRosterText(task.time)}</div><h2>${escapeRosterText(task.title)}</h2></div><span class="status ${task.completed ? 'present' : ''}">${task.completed ? 'Completed' : 'Today’s task'}</span></div><p>${taskInstructions(task)}</p><div class="task-entry"><label for="answer-${task.id}">Your answer</label><textarea class="textarea" id="answer-${task.id}" data-task-response="${task.id}" maxlength="5000" placeholder="Type your response here…" ${task.completed ? 'disabled' : ''}>${escapeRosterText(task.response || '')}</textarea><button class="action" data-complete-task="${task.id}" ${task.completed ? 'disabled' : ''}>${task.completed ? 'Task submitted' : 'Submit today’s task'}</button><div class="feedback">${task.completed ? 'Your completed task is saved to your student record.' : 'Your answer is visible only to you and the course administrators.'}</div></div></article>`).join('');
  document.querySelectorAll('[data-complete-task]').forEach(button => {
    button.onclick = async () => {
      const taskId = button.dataset.completeTask;
      const answer = document.querySelector(`[data-task-response="${taskId}"]`)?.value.trim() || '';
      if (!answer) return toast('Write your answer before submitting the task.');
      button.disabled = true;
      try {
        await apiRequest('/api/student', { method: 'POST', body: JSON.stringify({ taskId, response: answer }) });
        await loadStudentState();
        toast('Your task has been submitted. Well done!');
      } catch (error) {
        button.disabled = false;
        toast(error.message);
      }
    };
  });
}

async function loadStudentState() {
  const data = await apiRequest('/api/student');
  studentProfile = data.student || null;
  Object.assign(state, {
    className: 'CSE-D', syllabus: '23ENP101', accent: data.accent || 'en-GB', level: data.level || 'Beginner',
    courseStarted: Boolean(data.courseStarted), startDate: '', classTime: '09:00', sessions: data.tasks || [],
    attendance: {}, isAdmin: false, isStudent: true
  });
  currentRoster = [];
  showAdminLinks(false);
  showLearnerLinks(Boolean(state.courseStarted), 'student');
  updateAdmin();
  renderStudentTasks(data);
  updateRoleUI();
}

function updateRoleUI() {
  const gate = document.querySelector('#launchGate');
  const studentGate = document.querySelector('#studentGateLoginBtn');
  const adminGate = document.querySelector('#gateLoginBtn');
  const gateTitle = gate?.querySelector('h1');
  const gateMessage = gate?.querySelector('p');
  const studentButton = document.querySelector('#studentLoginBtn');
  const adminButton = document.querySelector('#adminLoginBtn');
  if (studentButton) { studentButton.hidden = Boolean(state.isAdmin); studentButton.textContent = state.isStudent ? 'Student sign out' : 'Student login'; }
  if (adminButton) { adminButton.hidden = Boolean(state.isStudent); adminButton.textContent = state.isAdmin ? 'Admin sign out' : 'Admin login'; }
  const avatar = document.querySelector('.avatar');
  if (avatar) avatar.textContent = state.isAdmin ? 'AD' : state.isStudent ? (studentProfile?.name?.slice(0, 2).toUpperCase() || 'ST') : 'ST';
  if (!gate) return;
  if (state.isAdmin || (state.isStudent && state.courseStarted)) gate.classList.add('hidden');
  else gate.classList.remove('hidden');
  if (state.isStudent && !state.courseStarted) {
    if (gateTitle) gateTitle.textContent = 'Waiting for today’s lesson.';
    if (gateMessage) gateMessage.textContent = 'Your student account is ready. Your administrator must publish the course and schedule today’s task.';
    if (studentGate) studentGate.hidden = true;
    if (adminGate) adminGate.hidden = true;
  } else {
    if (gateTitle) gateTitle.textContent = 'Sign in to ClearSpeak.';
    if (gateMessage) gateMessage.textContent = 'Students use an email address linked to their roster record. An administrator must publish a lesson before it can be completed.';
    if (studentGate) studentGate.hidden = Boolean(state.isAdmin || state.isStudent);
    if (adminGate) adminGate.hidden = Boolean(state.isAdmin || state.isStudent);
  }
}

async function loadPublicState() {
  applyCourseState(await apiRequest('/api/course'));
}

async function restoreBackendSession() {
  try {
    const session = await apiRequest('/api/auth/session');
    if (session.authenticated && session.role === 'admin') await loadAdminState();
    else if (session.authenticated && session.role === 'student') await loadStudentState();
    else { await loadPublicState(); showLearnerLinks(false); showAdminLinks(false); updateRoleUI(); }
  } catch (error) {
    showAdminLinks(false);
    showLearnerLinks(false);
    updateRoleUI();
    toast(`${error.message} Start this app through the Vercel preview or run npm start.`);
  }
}

let adminLoginInFlight = false;
document.querySelector('#loginForm').onsubmit = async event => {
  event.preventDefault();
  if (adminLoginInFlight) return;

  adminLoginInFlight = true;
  const form = event.currentTarget;
  const submitButton = form.querySelector('button[type="submit"]');
  const originalLabel = submitButton?.textContent || 'Sign in';
  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = 'Signing in…';
    submitButton.setAttribute('aria-busy', 'true');
  }

  const email = document.querySelector('#username').value.trim();
  const password = document.querySelector('#password').value;
  try {
    await apiRequest('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
    document.querySelector('#loginModal').classList.remove('open');
    document.querySelector('#password').value = '';
    await loadAdminState();
    go('admin');
    toast('Administrator access enabled.');
  } catch (error) {
    toast(error.message);
  } finally {
    adminLoginInFlight = false;
    if (submitButton) {
      submitButton.disabled = false;
      submitButton.textContent = originalLabel;
      submitButton.removeAttribute('aria-busy');
    }
  }
};

function openRecoveryForm(sourceEmail, sourceModal) {
  document.querySelector('#recoveryEmail').value = document.querySelector(sourceEmail).value.trim();
  document.querySelector(sourceModal).classList.remove('open');
  document.querySelector('#recoveryModal').classList.add('open');
}

document.querySelector('#adminForgotPassword').onclick = () => openRecoveryForm('#username', '#loginModal');
document.querySelector('#studentForgotPassword').onclick = () => openRecoveryForm('#studentEmail', '#studentLoginModal');
document.querySelector('#cancelRecovery').onclick = () => document.querySelector('#recoveryModal').classList.remove('open');
document.querySelector('#recoveryModal').onclick = event => { if (event.target.id === 'recoveryModal') event.currentTarget.classList.remove('open'); };
document.querySelector('#recoveryForm').onsubmit = async event => {
  event.preventDefault();
  const button = document.querySelector('#sendRecovery');
  button.disabled = true;
  try {
    await apiRequest('/api/auth/login', { method: 'POST', body: JSON.stringify({ action: 'recover', email: document.querySelector('#recoveryEmail').value.trim() }) });
    document.querySelector('#recoveryModal').classList.remove('open');
    toast('If that email has an account, a password reset link has been sent.');
  } catch (error) {
    toast(error.message);
  } finally {
    button.disabled = false;
  }
};

function openPasswordResetFromUrl() {
  const fragment = new URLSearchParams(window.location.hash.slice(1));
  const query = new URLSearchParams(window.location.search);
  const authType = fragment.get('type') || query.get('type');
  const isRecoveryCallback = authType === 'recovery' || query.get('auth') === 'recovery';
  const hasLinkError = Boolean(
    fragment.get('error') || fragment.get('error_code') || fragment.get('error_description')
    || query.get('error') || query.get('error_code') || query.get('error_description')
  );

  const clearCallbackTokens = () => {
    const cleanUrl = new URL(window.location.href);
    ['access_token', 'refresh_token', 'expires_in', 'token_type', 'type', 'error', 'error_code', 'error_description']
      .forEach(key => cleanUrl.searchParams.delete(key));
    cleanUrl.hash = '';
    window.history.replaceState({}, document.title, `${cleanUrl.pathname}${cleanUrl.search}`);
  };

  if (hasLinkError && (isRecoveryCallback || authType === 'invite')) {
    clearCallbackTokens();
    const message = isRecoveryCallback
      ? 'That reset link has expired or was already used. Request one new link, then open the newest email once.'
      : 'That account link has expired or was already used. Ask an administrator for a new link.';
    toast(message);
    if (isRecoveryCallback) document.querySelector('#recoveryModal')?.classList.add('open');
    return;
  }

  if (!['recovery', 'invite'].includes(authType)) return;
  recoveryAccessToken = fragment.get('access_token') || query.get('access_token') || '';
  clearCallbackTokens();
  if (!recoveryAccessToken) {
    toast('That reset link has expired or was already used. Request one new link, then open the newest email once.');
    if (authType === 'recovery') document.querySelector('#recoveryModal')?.classList.add('open');
    return;
  }

  document.querySelector('#passwordResetModal').classList.add('open');
}

document.querySelector('#passwordResetForm').onsubmit = async event => {
  event.preventDefault();
  const password = document.querySelector('#newPassword').value;
  const confirmation = document.querySelector('#confirmNewPassword').value;
  if (password.length < 8) return toast('Choose a password with at least 8 characters.');
  if (password !== confirmation) return toast('The passwords do not match.');
  const button = document.querySelector('#saveNewPassword');
  button.disabled = true;
  try {
    await apiRequest('/api/auth/login', { method: 'POST', body: JSON.stringify({ action: 'update-password', accessToken: recoveryAccessToken, password }) });
    recoveryAccessToken = '';
    document.querySelector('#newPassword').value = '';
    document.querySelector('#confirmNewPassword').value = '';
    document.querySelector('#passwordResetModal').classList.remove('open');
    toast('Password updated. Sign in with your new password.');
  } catch (error) {
    toast(error.message);
  } finally {
    button.disabled = false;
  }
};

let studentLoginInFlight = false;
document.querySelector('#studentLoginForm').onsubmit = async event => {
  event.preventDefault();
  if (studentLoginInFlight) return;
  studentLoginInFlight = true;
  const submitButton = event.currentTarget.querySelector('button[type="submit"]');
  const originalLabel = submitButton?.textContent || 'Student sign in';
  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = 'Signing in…';
    submitButton.setAttribute('aria-busy', 'true');
  }
  const email = document.querySelector('#studentEmail').value.trim();
  const password = document.querySelector('#studentPassword').value;
  try {
    await apiRequest('/api/auth/student-login', { method: 'POST', body: JSON.stringify({ email, password }) });
    document.querySelector('#studentLoginModal').classList.remove('open');
    document.querySelector('#studentPassword').value = '';
    await loadStudentState();
    if (state.courseStarted) go('student-task');
    toast(`Welcome, ${studentProfile?.name || 'student'}.`);
  } catch (error) { toast(error.message); }
  finally {
    studentLoginInFlight = false;
    if (submitButton) {
      submitButton.disabled = false;
      submitButton.textContent = originalLabel;
      submitButton.removeAttribute('aria-busy');
    }
  }
};

document.querySelector('#studentGateLoginBtn').onclick = () => document.querySelector('#studentLoginModal').classList.add('open');
document.querySelector('#cancelStudentLogin').onclick = () => document.querySelector('#studentLoginModal').classList.remove('open');
document.querySelector('#studentLoginModal').onclick = event => { if (event.target.id === 'studentLoginModal') event.currentTarget.classList.remove('open'); };
document.querySelector('#studentLoginBtn').onclick = async () => {
  if (!state.isStudent) { document.querySelector('#studentLoginModal').classList.add('open'); return; }
  try { await apiRequest('/api/auth/logout', { method: 'POST' }); } catch { /* Clear the local role even if logout confirmation fails. */ }
  state.isStudent = false;
  studentProfile = null;
  await loadPublicState().catch(() => applyCourseState({}));
  showLearnerLinks(false);
  showAdminLinks(false);
  updateRoleUI();
  navigate('home');
  toast('You have signed out.');
};

document.querySelector('#adminLoginBtn').onclick = async () => {
  if (!state.isAdmin) {
    document.querySelector('#loginModal').classList.add('open');
    return;
  }
  try { await apiRequest('/api/auth/logout', { method: 'POST' }); }
  catch { /* The local session still gets cleared below. */ }
  state.isAdmin = false;
  state.isStudent = false;
  await loadPublicState().catch(() => {});
  updateAdmin();
  showAdminLinks(false);
  showLearnerLinks(false);
  updateRoleUI();
  navigate('home');
  toast('Signed out of administrator mode.');
};

document.querySelector('#saveSettings').onclick = async () => {
  const body = {
    className: document.querySelector('#classSelect').value,
    syllabus: document.querySelector('#syllabusSelect').value,
    accent: document.querySelector('#accentAdmin').value,
    level: document.querySelector('#levelAdmin').value
  };
  try {
    const result = await apiRequest('/api/admin/settings', { method: 'PUT', body: JSON.stringify(body) });
    Object.assign(state, result.settings);
    await loadAdminState();
    toast('Class and syllabus settings saved.');
  } catch (error) { toast(error.message); }
};

document.querySelector('#addLesson').onclick = async () => {
  const date = document.querySelector('#startDate').value;
  const time = document.querySelector('#classTime').value;
  const [moduleId, lessonIndex] = document.querySelector('#topicSelectAdmin').value.split('-');
  const module = scheduleModules.find(item => item.id === moduleId);
  const title = module?.lessons[Number(lessonIndex)];
  if (!date || !time || !title) return toast('Choose a topic, lesson date, and start time.');
  try {
    await apiRequest('/api/admin/lessons', { method: 'POST', body: JSON.stringify({ date, time, title, unit: moduleId === 'MNC' ? 'MNC Foundations' : `Unit ${moduleId}` }) });
    await loadAdminState();
    toast(`${title} added to the schedule.`);
  } catch (error) { toast(error.message); }
};

document.querySelector('#startCourse').onclick = async () => {
  try {
    await apiRequest('/api/admin/publish', { method: 'POST', body: '{}' });
    await loadAdminState();
    go('home');
    toast('Schedule published. Learner access is now open.');
  } catch (error) { toast(error.message); }
};

document.querySelector('#saveAttendance').onclick = async () => {
  const attendance = Object.fromEntries(Object.entries(state.attendance).filter(([, status]) => ['Present', 'Absent'].includes(status)));
  try {
    await apiRequest('/api/admin/attendance', { method: 'PUT', body: JSON.stringify({ date: selectedAttendanceDate, attendance }) });
    await loadAdminState();
    toast('Attendance saved to the course database.');
  } catch (error) { toast(error.message); }
};

openPasswordResetFromUrl();
restoreBackendSession();

