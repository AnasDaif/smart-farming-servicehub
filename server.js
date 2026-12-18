// Smart Farming ServiceHub - Node.js server (no external dependencies)
// Serves the front end from /public and a JSON REST API under /api.
// Data is stored in data/db.json so it survives a restart.

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT) || 3000;
const DB_FILE = process.env.DB_FILE || path.join(__dirname, 'data', 'db.json');
const SEED_FILE = path.join(__dirname, 'data', 'seed.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_BODY = 10 * 1024; // 10 KB request limit
const SESSION_MS = 2 * 60 * 60 * 1000; // staff sessions last 2 hours
const LOGIN_MAX_FAILS = 5; // wrong logins allowed per address...
const LOGIN_WINDOW_MS = 15 * 60 * 1000; // ...inside this window

const CATEGORIES = ['irrigation', 'pest', 'soil', 'equipment', 'sensor'];
const PRIORITIES = ['low', 'medium', 'high'];
const STATUSES = ['open', 'in_progress', 'resolved'];
// Business rule: a request can only move forward, never backwards.
const TRANSITIONS = { open: ['in_progress', 'resolved'], in_progress: ['resolved'], resolved: [] };

// ---------- data layer ----------
function loadDb() {
  if (!fs.existsSync(DB_FILE)) {
    fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
    fs.copyFileSync(SEED_FILE, DB_FILE);
  }
  let data;
  try {
    data = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  } catch {
    throw new Error(`${DB_FILE} is not valid JSON. Run "npm run reset" to restore the sample data.`);
  }
  if (!data || !Array.isArray(data.users) || !Array.isArray(data.fields) || !Array.isArray(data.requests)) {
    throw new Error(`${DB_FILE} is missing users, fields or requests. Run "npm run reset" to restore the sample data.`);
  }
  ensureAccounts(data);
  return data;
}

function saveDb(data) {
  // write to a temp file first, then rename, so a crash never leaves a half-written file
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

// Accounts. No password is stored in the repository: each account gets its password from an
// environment variable, or a random one that is written to data/credentials.txt (ignored by Git).
const ACCOUNTS = [
  { username: 'agronomist', role: 'agronomist', env: 'STAFF_PASSWORD' },
  { username: 'worker', role: 'worker', env: 'WORKER_PASSWORD' }, // may submit and browse, may not update
];

function ensureAccounts(data) {
  const created = [];
  let changed = false;
  for (const account of ACCOUNTS) {
    const fromEnv = process.env[account.env];
    let user = data.users.find((u) => u.username === account.username);
    if (user && !fromEnv) continue; // keep the existing password
    const password = fromEnv || crypto.randomBytes(9).toString('base64url');
    const salt = crypto.randomBytes(16).toString('hex');
    if (!user) { user = { username: account.username, role: account.role }; data.users.push(user); }
    user.salt = salt;
    user.hash = hashPassword(password, salt);
    changed = true;
    if (!fromEnv) created.push(`${account.username}: ${password}`);
  }
  if (changed) saveDb(data);
  if (created.length) {
    const file = path.join(path.dirname(DB_FILE), 'credentials.txt');
    fs.writeFileSync(file, `Local login passwords, created on first start. This file is not committed.\n${created.join('\n')}\n`, { flag: created.length === ACCOUNTS.length ? 'w' : 'a' }); // a fresh database starts a fresh file
    console.log(`Created ${created.length} local account(s). Passwords are in ${file}`);
  }
}

let db = loadDb();
const sessions = new Map(); // token -> { username, role, expires }
const loginFails = new Map(); // client address -> { count, start }

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 32).toString('hex');
}

// ---------- helpers ----------
function securityHeaders() {
  return {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'",
  };
}

// JSON response. Every API answer goes through here, so the headers are always the same.
function send(res, status, data, extra = {}) {
  const headers = { ...securityHeaders(), 'Cache-Control': 'no-store', ...extra };
  if (data === undefined) {
    res.writeHead(status, headers);
    return res.end();
  }
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
  res.end(JSON.stringify(data));
}

const notAllowed = (res, allow) => send(res, 405, { error: 'Method not allowed' }, { Allow: allow });
const invalid = (res, fields) => send(res, 422, { error: 'Validation failed', fields });

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooBig = false;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      // stop storing data once over the limit, but keep reading so the 413 response can be sent
      if (size > MAX_BODY) { tooBig = true; chunks.length = 0; return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (tooBig) return reject({ status: 413, error: 'Request body too large' });
      if (!chunks.length) return resolve({});
      if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) {
        return reject({ status: 415, error: 'Content-Type must be application/json' });
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
          return reject({ status: 400, error: 'Body must be a JSON object' });
        }
        resolve(parsed);
      } catch {
        reject({ status: 400, error: 'Invalid JSON body' });
      }
    });
    req.on('error', () => reject({ status: 400, error: 'Could not read request' }));
  });
}

function bearerToken(req) {
  const match = /^Bearer\s+(\S+)$/i.exec(req.headers['authorization'] || '');
  return match ? match[1] : '';
}

function currentUser(req) {
  const token = bearerToken(req);
  const s = sessions.get(token);
  if (!s) return null;
  if (s.expires < Date.now()) { sessions.delete(token); return null; }
  return s;
}

// Access rule for J3: returns the user, or sends 401/403 and returns null.
function requireAgronomist(req, res) {
  const user = currentUser(req);
  if (!user) { send(res, 401, { error: 'Log in as an agronomist first' }, { 'WWW-Authenticate': 'Bearer' }); return null; }
  if (user.role !== 'agronomist') { send(res, 403, { error: 'Only agronomists can change requests' }); return null; }
  return user;
}

const str = (v) => (typeof v === 'string' ? v.trim() : '');
const publicView = ({ email, ...rest }) => rest; // never send requester emails to the browser

// Server-side validation for a new service request (J2)
function validateRequest(body) {
  const errors = {};
  const title = str(body.title);
  const description = str(body.description);
  const requester = str(body.requester);
  const email = str(body.email).toLowerCase();
  const fieldId = str(body.fieldId);

  if (title.length < 5 || title.length > 80) errors.title = 'Title must be 5-80 characters.';
  if (description.length < 10 || description.length > 500) errors.description = 'Description must be 10-500 characters.';
  if (requester.length < 2 || requester.length > 60) errors.requester = 'Name must be 2-60 characters.';
  if (email.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) errors.email = 'Enter a valid email address.';
  if (!CATEGORIES.includes(body.category)) errors.category = 'Choose a valid category.';
  if (!PRIORITIES.includes(body.priority)) errors.priority = 'Choose a valid priority.';
  if (!db.fields.some((f) => f.id === fieldId)) errors.fieldId = 'Choose an existing field.';
  // Business rule: high priority needs a detailed description
  if (body.priority === 'high' && description.length < 30) {
    errors.description = 'High priority requests need at least 30 characters of description.';
  }
  // only these properties are saved; anything else the client sends (status, id, note...) is ignored
  return { errors, value: { title, description, requester, email, fieldId, category: body.category, priority: body.priority } };
}

function newId() {
  let id;
  do { id = 'REQ-' + crypto.randomBytes(3).toString('hex').toUpperCase(); } while (db.requests.some((r) => r.id === id));
  return id;
}

// ---------- API routes ----------
async function login(req, res) {
  const who = req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  let fails = loginFails.get(who);
  if (fails && now - fails.start > LOGIN_WINDOW_MS) { loginFails.delete(who); fails = undefined; }
  if (fails && fails.count >= LOGIN_MAX_FAILS) {
    const wait = Math.ceil((fails.start + LOGIN_WINDOW_MS - now) / 1000);
    return send(res, 429, { error: 'Too many wrong logins. Try again later.' }, { 'Retry-After': String(wait) });
  }
  const body = await readBody(req);
  const user = db.users.find((u) => u.username === str(body.username));
  // always run the hash, even for an unknown user, so the response time does not reveal which usernames exist
  const candidate = hashPassword(typeof body.password === 'string' ? body.password : '', user ? user.salt : 'no-such-user');
  const ok = Boolean(user) && crypto.timingSafeEqual(Buffer.from(candidate, 'hex'), Buffer.from(user.hash, 'hex'));
  if (!ok) {
    loginFails.set(who, fails ? { count: fails.count + 1, start: fails.start } : { count: 1, start: now });
    return send(res, 401, { error: 'Wrong username or password' });
  }
  loginFails.delete(who);
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, { username: user.username, role: user.role, expires: now + SESSION_MS });
  return send(res, 200, { token, username: user.username, role: user.role });
}

function listRequests(res, url) {
  const q = str(url.searchParams.get('q')).toLowerCase();
  const status = url.searchParams.get('status');
  const category = url.searchParams.get('category');
  const fieldId = url.searchParams.get('fieldId');
  if (q.length > 100) return send(res, 400, { error: 'Search text is too long' });
  if (status && !STATUSES.includes(status)) return send(res, 400, { error: 'Unknown status filter' });
  if (category && !CATEGORIES.includes(category)) return send(res, 400, { error: 'Unknown category filter' });
  if (fieldId && !db.fields.some((f) => f.id === fieldId)) return send(res, 400, { error: 'Unknown field filter' });
  let list = db.requests;
  if (status) list = list.filter((r) => r.status === status);
  if (category) list = list.filter((r) => r.category === category);
  if (fieldId) list = list.filter((r) => r.fieldId === fieldId);
  if (q) list = list.filter((r) => (r.title + ' ' + r.description).toLowerCase().includes(q));
  list = [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return send(res, 200, list.map(publicView));
}

async function createRequest(req, res) {
  const body = await readBody(req);
  const { errors, value } = validateRequest(body);
  if (Object.keys(errors).length) return invalid(res, errors);
  const now = new Date().toISOString();
  const record = { id: newId(), ...value, status: 'open', note: '', createdAt: now, updatedAt: now, history: [{ status: 'open', at: now, by: value.requester }] };
  db.requests.push(record);
  saveDb(db);
  return send(res, 201, publicView(record), { Location: `/api/requests/${record.id}` });
}

async function updateRequest(req, res, id) {
  const user = requireAgronomist(req, res);
  if (!user) return;
  const record = db.requests.find((r) => r.id === id);
  if (!record) return send(res, 404, { error: 'Request not found' });
  const body = await readBody(req);
  const status = body.status;
  if (!STATUSES.includes(status)) return invalid(res, { status: 'Unknown status.' });
  if (body.note !== undefined && typeof body.note !== 'string') return invalid(res, { note: 'Note must be text.' });
  const note = str(body.note);
  if (note.length > 300) return invalid(res, { note: 'Note must be 300 characters or fewer.' });
  if (!TRANSITIONS[record.status].includes(status)) {
    return send(res, 409, { error: `Cannot move a request from "${record.status}" to "${status}".` });
  }
  if (status === 'resolved' && note.length < 5) return invalid(res, { note: 'A resolution note of at least 5 characters is required.' });
  const now = new Date().toISOString();
  record.status = status;
  if (note) record.note = note;
  record.updatedAt = now;
  record.history.push({ status, at: now, by: user.username, note });
  saveDb(db);
  return send(res, 200, publicView(record));
}

function deleteRequest(req, res, id) {
  if (!requireAgronomist(req, res)) return;
  if (!db.requests.some((r) => r.id === id)) return send(res, 404, { error: 'Request not found' });
  db.requests = db.requests.filter((r) => r.id !== id);
  saveDb(db);
  return send(res, 204);
}

async function handleApi(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api', 'requests', id]
  const method = req.method === 'HEAD' ? 'GET' : req.method; // Node leaves the body out for HEAD
  const route = parts.slice(1).join('/');

  // routes are matched by path first, so a wrong method on a real route gets 405, not 404
  if (route === 'health') return method === 'GET' ? send(res, 200, { ok: true }) : notAllowed(res, 'GET, HEAD');
  if (route === 'fields') return method === 'GET' ? send(res, 200, db.fields) : notAllowed(res, 'GET, HEAD');
  if (route === 'stats') {
    if (method !== 'GET') return notAllowed(res, 'GET, HEAD');
    const count = (s) => db.requests.filter((r) => r.status === s).length;
    return send(res, 200, { total: db.requests.length, open: count('open'), in_progress: count('in_progress'), resolved: count('resolved') });
  }
  if (route === 'login') return method === 'POST' ? login(req, res) : notAllowed(res, 'POST');
  if (route === 'logout') {
    if (method !== 'POST') return notAllowed(res, 'POST');
    sessions.delete(bearerToken(req));
    return send(res, 204);
  }
  if (route === 'requests') {
    if (method === 'GET') return listRequests(res, url); // J1
    if (method === 'POST') return createRequest(req, res); // J2
    return notAllowed(res, 'GET, HEAD, POST');
  }
  if (parts[1] === 'requests' && parts.length === 3) {
    const id = parts[2];
    if (method === 'GET') {
      const record = db.requests.find((r) => r.id === id);
      return record ? send(res, 200, publicView(record)) : send(res, 404, { error: 'Request not found' });
    }
    if (method === 'PATCH') return updateRequest(req, res, id); // J3
    if (method === 'DELETE') return deleteRequest(req, res, id);
    return notAllowed(res, 'GET, HEAD, PATCH, DELETE');
  }
  return send(res, 404, { error: 'API route not found' });
}

// ---------- static files ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

function serveStatic(res, url) {
  let rel;
  try {
    rel = decodeURIComponent(url.pathname);
  } catch {
    return send(res, 400, { error: 'Malformed URL' });
  }
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  // block path traversal like /../data/db.json
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403, { error: 'Forbidden' });
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, { error: 'Not found' });
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', ...securityHeaders() });
    res.end(data);
  });
}

function createServer() {
  return http.createServer(async (req, res) => {
    try {
      let url;
      try {
        url = new URL(req.url, 'http://localhost');
      } catch {
        return send(res, 400, { error: 'Malformed request URL' });
      }
      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') return notAllowed(res, 'GET, HEAD');
      serveStatic(res, url);
    } catch (e) {
      // controlled errors: known problems carry a status, anything else is logged and hidden from the client
      if (e && e.status) return send(res, e.status, { error: e.error });
      console.error(e);
      if (!res.headersSent) send(res, 500, { error: 'Internal server error' });
    }
  });
}

if (require.main === module) {
  const server = createServer();
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`Port ${PORT} is already in use. The site may already be running at http://localhost:${PORT}.`);
      console.error('Stop the other server, or start on another port: PORT=3001 npm start');
      process.exit(1);
    }
    throw err;
  });
  server.listen(PORT, () => console.log(`ServiceHub running on http://localhost:${PORT}`));
}

module.exports = {
  createServer,
  hashPassword,
  reload: () => { db = loadDb(); },
  resetLoginLimits: () => loginFails.clear(),
};
