const apiRequest = async (path, options = {}) => {
  const headers = { Accept: 'application/json', ...(options.body ? { 'Content-Type': 'application/json' } : {}) };
  const response = await fetch(path, { ...options, headers, credentials: 'same-origin', cache: 'no-store' });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
  return data;
};

const escapeRosterText = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
let currentRoster = [];
let selectedAttendanceDate = '';

const showAdminLinks = visible => {
  document.querySelectorAll('[data-screen="attendance"],[data-screen="admin"]').forEach(button => {
    button.hidden = !visible;
  });
  const attendanceLink = document.querySelector('[data-go="attendance"]');
  if (attendanceLink) attendanceLink.hidden = !visible;
};

window.go = ((originalGo) => function(screen) {
  if ((screen === 'admin' || screen === 'attendance') && !state.isAdmin) {
    toast('This area is available to the three administrators only.');
    return;
  }
  return originalGo(screen);
})(go);

window.renderRoster = function() {
  const body = document.querySelector('#rosterBody');
  if (!body) return;
  if (!state.isAdmin) {
    body.innerHTML = '<tr><td colspan="3">Attendance is managed by the course administrators.</td></tr>';
    return;
  }
  body.innerHTML = currentRoster.map(student => {
    const status = state.attendance[student.registerNumber] || 'Not marked';
    return `<tr><td><b>${escapeRosterText(student.registerNumber)}</b><div>${escapeRosterText(student.name)}</div></td><td>${escapeRosterText(state.className)}</td><td><div class="toggle-group"><button class="${status === 'Present' ? 'chosen-present' : ''}" data-register="${escapeRosterText(student.registerNumber)}" data-status="Present">Present</button><button class="${status === 'Absent' ? 'chosen-absent' : ''}" data-register="${escapeRosterText(student.registerNumber)}" data-status="Absent">Absent</button></div><small>${status === 'Not marked' ? 'Not marked yet' : `Marked ${status.toLowerCase()}`}</small></td></tr>`;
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
  currentRoster = [];
  showAdminLinks(false);
  const ownStatus = document.querySelector('#homeAttendance');
  if (ownStatus) { ownStatus.textContent = 'Managed by admin'; ownStatus.className = 'status'; }
  updateAdmin();
}

async function loadAdminState() {
  const data = await apiRequest('/api/admin/state');
  Object.assign(state, data.settings, { sessions: data.sessions || [], attendance: data.attendance || {}, isAdmin: true });
  const classSelect = document.querySelector('#classSelect');
  if (classSelect) classSelect.value = state.className;
  currentRoster = data.roster || [];
  selectedAttendanceDate = data.attendanceDate || '';
  const dateLabel = document.querySelector('#attendanceDate');
  if (dateLabel) dateLabel.textContent = selectedAttendanceDate || 'Today';
  showAdminLinks(true);
  updateAdmin();
}

async function loadPublicState() {
  applyCourseState(await apiRequest('/api/course'));
}

async function restoreBackendSession() {
  try {
    const session = await apiRequest('/api/auth/session');
    if (session.authenticated) await loadAdminState();
    else await loadPublicState();
  } catch (error) {
    showAdminLinks(false);
    toast(`${error.message} Start this app through the Vercel preview or run npm start.`);
  }
}

document.querySelector('#loginForm').onsubmit = async event => {
  event.preventDefault();
  const email = document.querySelector('#username').value.trim();
  const password = document.querySelector('#password').value;
  try {
    await apiRequest('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
    document.querySelector('#loginModal').classList.remove('open');
    document.querySelector('#password').value = '';
    await loadAdminState();
    go('admin');
    toast('Administrator access enabled.');
  } catch (error) { toast(error.message); }
};

document.querySelector('#adminLoginBtn').onclick = async () => {
  if (!state.isAdmin) {
    document.querySelector('#loginModal').classList.add('open');
    return;
  }
  try { await apiRequest('/api/auth/logout', { method: 'POST' }); }
  catch { /* The local session still gets cleared below. */ }
  state.isAdmin = false;
  await loadPublicState().catch(() => {});
  updateAdmin();
  showAdminLinks(false);
  go('home');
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

restoreBackendSession();
