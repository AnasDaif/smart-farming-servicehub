// render.js - turns state into DOM. Uses textContent everywhere (never innerHTML with user data) to prevent XSS.

const STATUS_LABEL = { open: 'Open', in_progress: 'In progress', resolved: 'Resolved' };
const NEXT_STATUS = { open: ['in_progress', 'resolved'], in_progress: ['resolved'], resolved: [] };

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'style') node.style.cssText = v; // CSSOM is allowed by our CSP, style attributes are not
    else node.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c) node.append(c);
  return node;
}

const fmtDate = (iso) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function renderStats(stats) {
  for (const [key, val] of Object.entries(stats)) {
    const node = document.querySelector(`[data-stat="${key}"]`);
    if (node && node.textContent !== String(val)) node.textContent = val;
  }
}

export function renderFields(fields, activeFieldId, openCounts) {
  const grid = document.getElementById('field-grid');
  grid.replaceChildren(
    ...fields.map((f) =>
      // only phrasing content (spans) is valid inside a <button>
      el('button', { type: 'button', class: 'field-card', 'data-field': f.id, 'aria-pressed': String(f.id === activeFieldId) },
        el('span', { class: 'field-name' }, el('span', { text: f.name }), el('span', { class: `health health-${f.health}`, text: f.health })),
        el('span', { class: 'field-meta', text: `${f.crop} · ${f.areaHa} ha · ${openCounts[f.id] || 0} active request(s)` }),
        el('span', { class: 'readings' },
          el('span', { class: 'reading' }, el('span', { class: 'reading-label', text: 'Moisture' }), el('span', { class: 'reading-value', text: `${f.moisture}%` })),
          el('span', { class: 'reading' }, el('span', { class: 'reading-label', text: 'Temp' }), el('span', { class: 'reading-value', text: `${f.temperature}°C` })),
          el('span', { class: 'reading' }, el('span', { class: 'reading-label', text: 'Soil pH' }), el('span', { class: 'reading-value', text: f.ph })),
        ),
        el('span', { class: 'meter', 'aria-hidden': 'true' }, el('span', { style: `width:${Math.min(100, f.moisture * 2)}%` })),
      ),
    ),
  );
}

export function fillFieldSelects(fields) {
  for (const id of ['f-field', 'r-field']) {
    const select = document.getElementById(id);
    const first = select.options[0];
    select.replaceChildren(first, ...fields.map((f) => el('option', { value: f.id, text: `${f.name} (${f.crop})` })));
  }
}

export function renderRequests(requests, fields, user, loading, error) {
  const list = document.getElementById('request-list');
  const count = document.getElementById('result-count');
  const fieldName = Object.fromEntries(fields.map((f) => [f.id, f.name]));
  list.setAttribute('aria-busy', String(loading));
  if (loading) {
    count.textContent = 'Loading…';
    return; // keep the current list on screen until the new one arrives
  }
  if (error) {
    count.textContent = '';
    list.replaceChildren(el('li', { class: 'empty' }, el('p', { role: 'alert', text: `Could not load requests: ${error}. Check that the server is running and reload the page.` })));
    return;
  }
  count.textContent = `${requests.length} request(s) found`;
  if (!requests.length) {
    list.replaceChildren(el('li', { class: 'empty', text: 'No requests match these filters.' }));
    return;
  }

  // remember what the user was doing so a re-render does not throw it away
  const focusId = document.activeElement?.id;
  const drafts = Object.fromEntries([...list.querySelectorAll('input[name="note"]')].map((i) => [i.id, i.value]));

  list.replaceChildren(
    ...requests.map((r) => {
      const item = el('li', { class: 'request', 'data-id': r.id },
        el('div', { class: 'request-head' },
          el('div', {},
            el('h3', { text: r.title }),
            el('span', { class: 'request-id', text: `${r.id} · ${fmtDate(r.createdAt)}` }),
          ),
          el('span', { class: `badge badge-${r.status}`, text: STATUS_LABEL[r.status] }),
        ),
        el('p', { text: r.description }),
        el('div', { class: 'tags' },
          el('span', { class: 'tag', text: fieldName[r.fieldId] || r.fieldId }),
          el('span', { class: 'tag', text: r.category }),
          el('span', { class: `tag ${r.priority === 'high' ? 'prio-high' : ''}`, text: `${r.priority} priority` }),
          el('span', { class: 'tag', text: `by ${r.requester}` }),
        ),
        r.note ? el('p', { class: 'note', text: `Agronomist note: ${r.note}` }) : null,
        el('details', { class: 'history' },
          el('summary', { text: `History (${r.history.length})` }),
          el('ol', {}, ...r.history.map((h) =>
            el('li', { text: `${fmtDate(h.at)}: ${STATUS_LABEL[h.status]} by ${h.by}${h.note ? `. ${h.note}` : ''}` }))),
        ),
      );

      if (user) item.append(staffControls(r));
      return item;
    }),
  );

  for (const [id, value] of Object.entries(drafts)) {
    const input = document.getElementById(id);
    if (input) input.value = value;
  }
  if (focusId && list.querySelector(`#${CSS.escape(focusId)}`)) document.getElementById(focusId).focus({ preventScroll: true });
}

function staffControls(r) {
  const options = NEXT_STATUS[r.status];
  const box = el('form', { class: 'staff-actions', 'data-update': r.id, 'aria-label': `Update ${r.id}` });
  if (options.length) {
    const selId = `s-${r.id}`;
    const noteId = `n-${r.id}`;
    box.append(
      el('div', { class: 'form-row' },
        el('label', { for: selId, text: 'New status' }),
        el('select', { id: selId, name: 'status' }, ...options.map((s) => el('option', { value: s, text: STATUS_LABEL[s] }))),
      ),
      el('div', { class: 'form-row' },
        el('label', { for: noteId, text: 'Note (required to resolve)' }),
        el('input', { id: noteId, name: 'note', maxlength: '300', 'aria-describedby': `e-${r.id}` }),
      ),
      el('button', { type: 'submit', class: 'btn btn-primary btn-small', id: `u-${r.id}`, 'aria-label': `Update ${r.id}: ${r.title}`, text: 'Update' }),
    );
  } else {
    box.append(el('span', { class: 'hint', text: 'Resolved requests are closed.' }));
  }
  box.append(
    el('button', { type: 'button', class: 'btn btn-danger btn-small', id: `d-${r.id}`, 'data-delete': r.id, 'aria-label': `Delete ${r.id}: ${r.title}`, text: 'Delete' }),
    el('p', { class: 'error', id: `e-${r.id}`, role: 'alert' }),
  );
  return box;
}

export function renderUser(user) {
  const btn = document.getElementById('staff-btn');
  btn.textContent = user ? `Log out (${user.username})` : 'Staff login';
}

export function showFieldErrors(fields = {}) {
  document.querySelectorAll('#request-form .error').forEach((p) => (p.textContent = ''));
  document.querySelectorAll('#request-form [aria-invalid]').forEach((i) => i.removeAttribute('aria-invalid'));
  let first = null;
  for (const [name, msg] of Object.entries(fields)) {
    const p = document.getElementById(`err-${name}`);
    if (p) p.textContent = msg;
    const input = document.querySelector(`#request-form [name="${name}"]`);
    if (input) {
      input.setAttribute('aria-invalid', 'true');
      first ||= input;
    }
  }
  if (first) first.focus();
}

let toastTimer;
export function toast(message) {
  const t = document.getElementById('toast');
  t.textContent = message;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3000);
}
