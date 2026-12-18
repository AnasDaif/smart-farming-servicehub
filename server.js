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
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}

function saveDb(db) {
  // write to a temp file first, then rename, so a crash never leaves a half-written file
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

let db = loadDb();
const sessions = new Map(); // token -> { username, role, expires }

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 32).toString('hex');
}

// ---------- helpers ----------
function send(res, status, data) {
  const body = data === undefined ? '' : JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...securityHeaders() });
  res.end(body);
}

function securityHeaders() {
  return {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'",
  };
}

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

function currentUser(req) {
  const auth = req.headers['authorization'] || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  const s = sessions.get(token);
  if (!s) return null;
  if (s.expires < Date.now()) { sessions.delete(token); return null; }
  return s;
}

const str = (v) => (typeof v === 'string' ? v.trim() : '');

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
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) errors.email = 'Enter a valid email address.';
  if (!CATEGORIES.includes(body.category)) errors.category = 'Choose a valid category.';
  if (!PRIORITIES.includes(body.priority)) errors.priority = 'Choose a valid priority.';
  if (!db.fields.some((f) => f.id === fieldId)) errors.fieldId = 'Choose an existing field.';
  // Business rule: high priority needs a detailed description
  if (body.priority === 'high' && description.length < 30) {
    errors.description = 'High priority requests need at least 30 characters of description.';
  }
  return { errors, value: { title, description, requester, email, fieldId, category: body.category, priority: body.priority } };
}

// ---------- API routes ----------
async function handleApi(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api', 'requests', id]
  const method = req.method;

  // GET /api/health
  if (parts[1] === 'health' && method === 'GET') return send(res, 200, { ok: true });

  // POST /api/login
  if (parts[1] === 'login' && parts.length === 2) {
    if (method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
    const body = await readBody(req);
    const user = db.users.find((u) => u.username === str(body.username));
    const ok = user && typeof body.password === 'string' &&
      crypto.timingSafeEqual(Buffer.from(hashPassword(body.password, user.salt), 'hex'), Buffer.from(user.hash, 'hex'));
    if (!ok) return send(res, 401, { error: 'Wrong username or password' });
    const token = crypto.randomBytes(24).toString('hex');
    sessions.set(token, { username: user.username, role: user.role, expires: Date.now() + 2 * 60 * 60 * 1000 });
    return send(res, 200, { token, username: user.username, role: user.role });
  }

  // POST /api/logout
  if (parts[1] === 'logout' && method === 'POST') {
    const auth = req.headers['authorization'] || '';
    sessions.delete(auth.replace('Bearer ', ''));
    return send(res, 204);
  }

  // GET /api/fields
  if (parts[1] === 'fields' && parts.length === 2) {
    if (method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
    return send(res, 200, db.fields);
  }

  // GET /api/stats
  if (parts[1] === 'stats' && method === 'GET') {
    const count = (s) => db.requests.filter((r) => r.status === s).length;
    return send(res, 200, { total: db.requests.length, open: count('open'), in_progress: count('in_progress'), resolved: count('resolved') });
  }

  if (parts[1] === 'requests') {
    const id = parts[2];

    // GET /api/requests?q=&status=&category=&fieldId=  (J1)
    if (!id && method === 'GET') {
      const q = str(url.searchParams.get('q')).toLowerCase();
      const status = url.searchParams.get('status');
      const category = url.searchParams.get('category');
      const fieldId = url.searchParams.get('fieldId');
      let list = db.requests;
      if (status) list = list.filter((r) => r.status === status);
      if (category) list = list.filter((r) => r.category === category);
      if (fieldId) list = list.filter((r) => r.fieldId === fieldId);
      if (q) list = list.filter((r) => (r.title + ' ' + r.description).toLowerCase().includes(q));
      list = [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      // never leak requester emails in the public list
      return send(res, 200, list.map(({ email, ...rest }) => rest));
    }

    // POST /api/requests  (J2)
    if (!id && method === 'POST') {
      const body = await readBody(req);
      const { errors, value } = validateRequest(body);
      if (Object.keys(errors).length) return send(res, 422, { error: 'Validation failed', fields: errors });
      const now = new Date().toISOString();
      const record = { id: 'REQ-' + crypto.randomBytes(3).toString('hex').toUpperCase(), ...value, status: 'open', note: '', createdAt: now, updatedAt: now, history: [{ status: 'open', at: now, by: value.requester }] };
      db.requests.push(record);
      saveDb(db);
      return send(res, 201, record);
    }

    if (id) {
      const record = db.requests.find((r) => r.id === id);
      if (!record) return send(res, 404, { error: 'Request not found' });

      // GET /api/requests/:id
      if (method === 'GET') {
        const { email, ...rest } = record;
        return send(res, 200, rest);
      }

      // PATCH /api/requests/:id  (J3, agronomist only)
      if (method === 'PATCH') {
        const user = currentUser(req);
        if (!user) return send(res, 401, { error: 'Log in as staff to update requests' });
        if (user.role !== 'agronomist') return send(res, 403, { error: 'Only agronomists can update requests' });
        const body = await readBody(req);
        const status = body.status;
        const note = str(body.note);
        if (!STATUSES.includes(status)) return send(res, 422, { error: 'Validation failed', fields: { status: 'Unknown status.' } });
        if (!TRANSITIONS[record.status].includes(status)) {
          return send(res, 409, { error: `Cannot move a request from "${record.status}" to "${status}".` });
        }
        if (status === 'resolved' && note.length < 5) {
          return send(res, 422, { error: 'Validation failed', fields: { note: 'A resolution note of at least 5 characters is required.' } });
        }
        if (note.length > 300) return send(res, 422, { error: 'Validation failed', fields: { note: 'Note must be under 300 characters.' } });
        const now = new Date().toISOString();
        record.status = status;
        if (note) record.note = note;
        record.updatedAt = now;
        record.history.push({ status, at: now, by: user.username, note });
        saveDb(db);
        const { email, ...rest } = record;
        return send(res, 200, rest);
      }

      // DELETE /api/requests/:id  (agronomist only)
      if (method === 'DELETE') {
        const user = currentUser(req);
        if (!user) return send(res, 401, { error: 'Log in as staff to delete requests' });
        if (user.role !== 'agronomist') return send(res, 403, { error: 'Only agronomists can delete requests' });
        db.requests = db.requests.filter((r) => r.id !== id);
        saveDb(db);
        return send(res, 204);
      }
      return send(res, 405, { error: 'Method not allowed' });
    }
    return send(res, 405, { error: 'Method not allowed' });
  }

  return send(res, 404, { error: 'API route not found' });
}

// ---------- static files ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  // block path traversal like /../data/db.json
  if (!file.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', ...securityHeaders() });
    res.end(data);
  });
}

function createServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
      if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
      serveStatic(req, res, url);
    } catch (e) {
      if (e && e.status) return send(res, e.status, { error: e.error });
      console.error(e);
      send(res, 500, { error: 'Internal server error' });
    }
  });
}

if (require.main === module) {
  const server = createServer();
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`Port ${PORT} is already in use. The site may already be running at http://localhost:${PORT}.`);
      console.error(`Stop the other server, or start on another port: PORT=3001 npm start`);
      process.exit(1);
    }
    throw err;
  });
  server.listen(PORT, () => console.log(`ServiceHub running on http://localhost:${PORT}`));
}

module.exports = { createServer, hashPassword, reload: () => { db = loadDb(); } };
