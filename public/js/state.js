// state.js - one explicit application state object with a tiny subscribe/notify store

const state = {
  fields: [],
  requests: [], // the list that matches the current filters
  allRequests: [], // every request, used for the per-field counts
  stats: { total: 0, open: 0, in_progress: 0, resolved: 0 },
  filters: { q: '', status: '', category: '', fieldId: '' },
  user: null, // { username, role, token } when an agronomist is logged in
  loading: false,
  error: '',
};

const listeners = new Set();

export function getState() {
  return state;
}

export function setState(patch) {
  Object.assign(state, patch);
  listeners.forEach((fn) => fn(state));
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// derived data: requests per field, used on the field cards
export function openCountByField(requests) {
  const counts = {};
  for (const r of requests) {
    if (r.status !== 'resolved') counts[r.fieldId] = (counts[r.fieldId] || 0) + 1;
  }
  return counts;
}
