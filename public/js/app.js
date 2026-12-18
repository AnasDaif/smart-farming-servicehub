// app.js - wires events -> state -> render
import { api, ApiError } from './api.js';
import { getState, setState, subscribe, openCountByField } from './state.js';
import { renderStats, renderFields, fillFieldSelects, renderRequests, renderUser, showFieldErrors, toast } from './render.js';

// keep the staff session for this tab only
const saved = sessionStorage.getItem('staff');
if (saved) setState({ user: JSON.parse(saved) });

// one render function: the interface always matches the state
subscribe((s) => {
  renderStats(s.stats);
  renderFields(s.fields, s.filters.fieldId, openCountByField(s.requests));
  renderRequests(s.requests, s.fields, s.user, s.loading);
  renderUser(s.user);
});

async function loadRequests() {
  setState({ loading: true });
  try {
    const [requests, stats] = await Promise.all([api.listRequests(getState().filters), api.stats()]);
    setState({ requests, stats, loading: false, error: '' });
  } catch (e) {
    setState({ loading: false, error: e.message });
    toast(`Could not load requests: ${e.message}`);
  }
}

async function init() {
  try {
    const fields = await api.fields();
    fillFieldSelects(fields);
    setState({ fields });
  } catch (e) {
    toast('Could not reach the server.');
  }
  await loadRequests();
}

// ---------- J1: browse / filter ----------
const filterForm = document.getElementById('filters');
let searchTimer;
function readFilters() {
  const fd = new FormData(filterForm);
  return { q: fd.get('q').trim(), status: fd.get('status'), category: fd.get('category'), fieldId: fd.get('fieldId') };
}
filterForm.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    setState({ filters: readFilters() });
    loadRequests();
  }, 250);
});
filterForm.addEventListener('submit', (e) => e.preventDefault());
filterForm.addEventListener('reset', () => {
  setTimeout(() => {
    setState({ filters: readFilters() });
    loadRequests();
  });
});

// clicking a field card filters by that field (click again to clear)
document.getElementById('field-grid').addEventListener('click', (e) => {
  const card = e.target.closest('[data-field]');
  if (!card) return;
  const id = card.dataset.field === getState().filters.fieldId ? '' : card.dataset.field;
  document.getElementById('f-field').value = id;
  setState({ filters: { ...getState().filters, fieldId: id } });
  loadRequests();
  if (id) document.getElementById('requests').scrollIntoView();
});

// ---------- J2: submit a request ----------
const requestForm = document.getElementById('request-form');
const formStatus = document.getElementById('form-status');

function clientCheck(data) {
  // quick checks for fast feedback - the server validates everything again
  const errors = {};
  if (data.title.length < 5) errors.title = 'Title must be at least 5 characters.';
  if (!data.fieldId) errors.fieldId = 'Choose a field.';
  if (!data.category) errors.category = 'Choose a category.';
  if (data.description.length < 10) errors.description = 'Description must be at least 10 characters.';
  if (data.requester.length < 2) errors.requester = 'Enter your name.';
  if (!data.email.includes('@')) errors.email = 'Enter a valid email address.';
  return errors;
}

requestForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(requestForm);
  const data = Object.fromEntries([...fd.entries()].map(([k, v]) => [k, String(v).trim()]));
  const errors = clientCheck(data);
  showFieldErrors(errors);
  formStatus.className = 'form-status';
  if (Object.keys(errors).length) {
    formStatus.textContent = 'Please fix the highlighted fields.';
    formStatus.classList.add('bad');
    return;
  }
  const btn = requestForm.querySelector('button[type="submit"]');
  btn.disabled = true;
  formStatus.textContent = 'Sending…';
  try {
    const created = await api.createRequest(data);
    requestForm.reset();
    showFieldErrors({});
    formStatus.textContent = `Request ${created.id} saved. An agronomist will review it soon.`;
    formStatus.classList.add('ok');
    await loadRequests();
  } catch (err) {
    if (err instanceof ApiError && err.status === 422) {
      showFieldErrors(err.fields);
      formStatus.textContent = 'The server rejected some fields. Please check them.';
    } else {
      formStatus.textContent = `Could not save: ${err.message}`;
    }
    formStatus.classList.add('bad');
  } finally {
    btn.disabled = false;
  }
});

// ---------- staff login ----------
const dialog = document.getElementById('login-dialog');
const loginForm = document.getElementById('login-form');
const loginError = document.getElementById('login-error');

document.getElementById('staff-btn').addEventListener('click', async () => {
  const user = getState().user;
  if (user) {
    await api.logout(user.token).catch(() => {});
    sessionStorage.removeItem('staff');
    setState({ user: null });
    toast('Logged out.');
    return;
  }
  loginError.textContent = '';
  loginForm.reset();
  dialog.showModal();
});
document.getElementById('login-cancel').addEventListener('click', () => dialog.close());

loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(loginForm);
  try {
    const res = await api.login(fd.get('username').trim(), fd.get('password'));
    const user = { username: res.username, role: res.role, token: res.token };
    sessionStorage.setItem('staff', JSON.stringify(user));
    setState({ user });
    dialog.close();
    toast(`Logged in as ${user.username}. You can now update requests.`);
  } catch (err) {
    loginError.textContent = err.message;
  }
});

// ---------- J3: update / delete (agronomist) ----------
function handleAuthError(err) {
  if (err instanceof ApiError && err.status === 401) {
    sessionStorage.removeItem('staff');
    setState({ user: null });
    toast('Your session expired. Please log in again.');
    return true;
  }
  return false;
}

const list = document.getElementById('request-list');
list.addEventListener('submit', async (e) => {
  const form = e.target.closest('[data-update]');
  if (!form) return;
  e.preventDefault();
  const fd = new FormData(form);
  try {
    const updated = await api.updateRequest(form.dataset.update, { status: fd.get('status'), note: fd.get('note') }, getState().user.token);
    toast(`${updated.id} is now ${updated.status.replace('_', ' ')}.`);
    await loadRequests();
  } catch (err) {
    if (handleAuthError(err)) return;
    toast(err.fields && Object.values(err.fields)[0] ? Object.values(err.fields)[0] : err.message);
  }
});

list.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-delete]');
  if (!btn) return;
  if (!confirm(`Delete request ${btn.dataset.delete}? This cannot be undone.`)) return;
  try {
    await api.deleteRequest(btn.dataset.delete, getState().user.token);
    toast('Request deleted.');
    await loadRequests();
  } catch (err) {
    if (!handleAuthError(err)) toast(err.message);
  }
});

init();
