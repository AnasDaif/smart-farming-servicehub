// app.js - wires events -> state -> render
import { api, ApiError } from './api.js';
import { getState, setState, subscribe, openCountByField } from './state.js';
import { renderStats, renderFields, fillFieldSelects, renderRequests, renderUser, showFieldErrors, toast } from './render.js';

const $ = (id) => document.getElementById(id);
const canUpdate = (user) => Boolean(user && user.role === 'agronomist');

// ---------- render: the interface is always drawn from the state ----------
// Only the parts whose data changed are drawn again, so typing and keyboard focus are not lost.
let prev = {};
subscribe((s) => {
  if (s.stats !== prev.stats) renderStats(s.stats);
  if (s.fields !== prev.fields) fillFieldSelects(s.fields);
  $('f-field').value = s.filters.fieldId;
  if (s.fields !== prev.fields || s.allRequests !== prev.allRequests || s.filters.fieldId !== prev.fieldId) {
    const focused = document.activeElement?.dataset?.field;
    renderFields(s.fields, s.filters.fieldId, openCountByField(s.allRequests)); // derived data
    if (focused) document.querySelector(`[data-field="${focused}"]`)?.focus({ preventScroll: true });
  }
  if (s.requests !== prev.requests || s.user !== prev.user || s.loading !== prev.loading || s.error !== prev.error || s.fields !== prev.fields) {
    renderRequests(s.requests, s.fields, canUpdate(s.user) ? s.user : null, s.loading, s.error);
  }
  if (s.user !== prev.user) renderUser(s.user);
  prev = { ...s, fieldId: s.filters.fieldId };
});

// keep the staff session for this tab only
try {
  const saved = JSON.parse(sessionStorage.getItem('staff') || 'null');
  if (saved?.token) setState({ user: saved });
} catch {
  sessionStorage.removeItem('staff');
}

// ---------- loading data ----------
let loadSeq = 0;
async function loadRequests() {
  const seq = ++loadSeq; // if a newer load starts, this older answer is ignored
  setState({ loading: true });
  try {
    const [requests, allRequests, stats] = await Promise.all([api.listRequests(getState().filters), api.listRequests({}), api.stats()]);
    if (seq !== loadSeq) return;
    setState({ requests, allRequests, stats, loading: false, error: '' });
  } catch (e) {
    if (seq !== loadSeq) return;
    setState({ loading: false, error: e.message });
  }
}

async function init() {
  try {
    setState({ fields: await api.fields() });
  } catch (e) {
    setState({ error: e.message });
    return;
  }
  await loadRequests();
}

// ---------- J1: browse / filter ----------
const filterForm = $('filters');
let searchTimer;
function readFilters() {
  const fd = new FormData(filterForm);
  return { q: fd.get('q').trim(), status: fd.get('status'), category: fd.get('category'), fieldId: fd.get('fieldId') };
}
function applyFilters(filters) {
  setState({ filters });
  loadRequests();
}
filterForm.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => applyFilters(readFilters()), 250);
});
filterForm.addEventListener('submit', (e) => e.preventDefault());
filterForm.addEventListener('reset', () => {
  clearTimeout(searchTimer);
  applyFilters({ q: '', status: '', category: '', fieldId: '' });
});

// clicking a field card filters by that field (click again to clear)
$('field-grid').addEventListener('click', (e) => {
  const card = e.target.closest('[data-field]');
  if (!card) return;
  const fieldId = card.dataset.field === getState().filters.fieldId ? '' : card.dataset.field;
  applyFilters({ ...getState().filters, fieldId });
});

// ---------- J2: submit a request ----------
const requestForm = $('request-form');
const formStatus = $('form-status');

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

function setFormStatus(text, kind) {
  formStatus.textContent = text;
  formStatus.className = `form-status ${kind || ''}`;
}

requestForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(requestForm);
  const data = Object.fromEntries([...fd.entries()].map(([k, v]) => [k, String(v).trim()]));
  const errors = clientCheck(data);
  showFieldErrors(errors);
  if (Object.keys(errors).length) return setFormStatus('Please fix the highlighted fields.', 'bad');

  const btn = requestForm.querySelector('button[type="submit"]');
  btn.disabled = true;
  setFormStatus('Sending…');
  try {
    const created = await api.createRequest(data);
    requestForm.reset();
    showFieldErrors({});
    setFormStatus(`Request ${created.id} saved. An agronomist will review it soon.`, 'ok');
    await loadRequests();
  } catch (err) {
    if (err instanceof ApiError && err.status === 422) {
      showFieldErrors(err.fields);
      setFormStatus('The server rejected some fields. Please check them.', 'bad');
    } else {
      setFormStatus(`Could not save: ${err.message}`, 'bad');
    }
  } finally {
    btn.disabled = false;
  }
});

// ---------- staff login ----------
const dialog = $('login-dialog');
const loginForm = $('login-form');
const loginError = $('login-error');

function forgetUser() {
  sessionStorage.removeItem('staff');
  setState({ user: null });
}

$('staff-btn').addEventListener('click', async () => {
  const user = getState().user;
  if (user) {
    await api.logout(user.token).catch(() => {});
    forgetUser();
    toast('Logged out.');
    return;
  }
  loginError.textContent = '';
  loginForm.reset();
  dialog.showModal();
});
$('login-cancel').addEventListener('click', () => dialog.close());

loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(loginForm);
  const btn = loginForm.querySelector('button[type="submit"]');
  btn.disabled = true;
  try {
    const res = await api.login(fd.get('username').trim(), fd.get('password'));
    const user = { username: res.username, role: res.role, token: res.token };
    sessionStorage.setItem('staff', JSON.stringify(user));
    setState({ user });
    dialog.close();
    toast(canUpdate(user) ? `Logged in as ${user.username}. You can now update requests.` : `Logged in as ${user.username}. This account cannot update requests.`);
  } catch (err) {
    loginError.textContent = err.message;
  } finally {
    btn.disabled = false;
  }
});

// ---------- J3: update / delete (agronomist) ----------
function sessionEnded(err) {
  if (err instanceof ApiError && err.status === 401) {
    forgetUser();
    toast('Your session expired. Please log in again.');
    return true;
  }
  return false;
}

const list = $('request-list');
list.addEventListener('submit', async (e) => {
  const form = e.target.closest('[data-update]');
  if (!form) return;
  e.preventDefault();
  const id = form.dataset.update;
  const fd = new FormData(form);
  const btn = form.querySelector('button[type="submit"]');
  btn.disabled = true;
  try {
    const updated = await api.updateRequest(id, { status: fd.get('status'), note: fd.get('note') }, getState().user.token);
    form.elements.note.value = ''; // the note was saved, do not carry it over as a draft
    toast(`${updated.id} is now ${updated.status.replace('_', ' ')}.`);
    await loadRequests();
    (document.getElementById(`s-${id}`) || document.getElementById(`d-${id}`))?.focus();
  } catch (err) {
    btn.disabled = false;
    if (sessionEnded(err)) return;
    const message = Object.values(err.fields || {})[0] || err.message;
    if (form.isConnected) {
      // show the server's message next to the note field and move focus there
      form.querySelector('.error').textContent = message;
      form.elements.note?.setAttribute('aria-invalid', 'true');
      form.elements.note?.focus();
    } else {
      toast(message);
    }
  }
});

list.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-delete]');
  if (!btn) return;
  if (!confirm(`Delete request ${btn.dataset.delete}? This cannot be undone.`)) return;
  btn.disabled = true;
  try {
    await api.deleteRequest(btn.dataset.delete, getState().user.token);
    toast('Request deleted.');
    await loadRequests();
    $('req-title').focus(); // the deleted item is gone, so put focus on the list heading
  } catch (err) {
    btn.disabled = false;
    if (!sessionEnded(err)) toast(err.message);
  }
});

init();
