// API tests for Smart Farming ServiceHub
// Uses only node:test and node:assert. Runs against a separate test database
// so the real data/db.json is never touched.

const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const TEST_DB = path.join(ROOT, 'data', 'test-db.json');
const RESTART_DB = path.join(ROOT, 'data', 'test-restart-db.json');
const BROKEN_DB = path.join(ROOT, 'data', 'test-broken-db.json');
const CREDENTIALS = path.join(ROOT, 'data', 'credentials.txt');

// Passwords are made up for each run and passed through the environment,
// so no password is written in this file and the server creates no credentials file.
const STAFF_PASSWORD = crypto.randomBytes(12).toString('hex');
const WORKER_PASSWORD = crypto.randomBytes(12).toString('hex');
process.env.STAFF_PASSWORD = STAFF_PASSWORD;
process.env.WORKER_PASSWORD = WORKER_PASSWORD;
process.env.DB_FILE = TEST_DB;
if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);
const credentialsExistedBefore = fs.existsSync(CREDENTIALS);

const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { createServer, reload, resetLoginLimits } = require('../server.js');

let server;
let base;
let token;

before(async () => {
  server = createServer();
  await new Promise((resolve) => server.listen(0, resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  for (const f of [TEST_DB, RESTART_DB, BROKEN_DB]) {
    for (const file of [f, f + '.tmp']) if (fs.existsSync(file)) fs.unlinkSync(file);
  }
});

// the login limiter counts wrong logins per address; clear it so tests do not affect each other
beforeEach(() => resetLoginLimits());

function api(pathname, { method = 'GET', body, auth, raw, type = 'application/json' } = {}) {
  const headers = {};
  if (body !== undefined || raw !== undefined) headers['Content-Type'] = type;
  if (auth) headers['Authorization'] = 'Bearer ' + auth;
  return fetch(base + pathname, {
    method,
    headers,
    body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
  });
}

// Raw HTTP request that does not normalise the path (fetch would collapse "..").
function rawGet(pathname) {
  return new Promise((resolve, reject) => {
    const { port } = server.address();
    const req = http.request({ host: '127.0.0.1', port, path: pathname, method: 'GET' }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', reject);
    req.end();
  });
}

// Sends raw text over a socket, for request lines that fetch and http.request refuse to send.
function rawSocket(text, port = server.address().port) {
  return new Promise((resolve, reject) => {
    let data = '';
    const socket = net.connect(port, '127.0.0.1', () => socket.write(text));
    socket.on('data', (c) => (data += c));
    socket.on('end', () => resolve(data));
    socket.on('close', () => resolve(data));
    socket.on('error', reject);
  });
}

async function loginAs(username, password) {
  const res = await api('/api/login', { method: 'POST', body: { username, password } });
  assert.equal(res.status, 200, `login as ${username} failed`);
  return (await res.json()).token;
}

const diskRequests = () => JSON.parse(fs.readFileSync(TEST_DB, 'utf8')).requests;

// Starts server.js as a separate process and waits until it is listening.
function startChild(port, dbFile) {
  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), DB_FILE: dbFile },
  });
  return new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('server did not start: ' + out)); }, 10000);
    child.stdout.on('data', (d) => {
      out += d;
      if (out.includes('running on')) { clearTimeout(timer); resolve(child); }
    });
    child.stderr.on('data', (d) => (out += d));
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`server exited with ${code}: ${out}`)); });
  });
}

function stopChild(child) {
  return new Promise((resolve) => {
    if (child.exitCode !== null) return resolve();
    child.once('exit', resolve);
    child.kill();
  });
}

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

const validRequest = {
  title: 'Broken valve on drip line',
  description: 'The main valve on the east drip line is leaking and pressure is low.',
  requester: 'Test Worker',
  email: 'test.worker@farm.test',
  fieldId: 'F1',
  category: 'irrigation',
  priority: 'medium',
};

describe('Basic API', () => {
  test('GET /api/health returns 200', async () => {
    const res = await api('/api/health');
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
  });

  test('GET /api/fields returns the 4 seeded fields', async () => {
    const res = await api('/api/fields');
    assert.equal(res.status, 200);
    const fields = await res.json();
    assert.equal(fields.length, 4);
    assert.ok(fields.every((f) => f.id && f.name && f.crop));
  });

  test('GET /api/requests never exposes requester emails (privacy)', async () => {
    const res = await api('/api/requests');
    assert.equal(res.status, 200);
    const list = await res.json();
    assert.ok(list.length >= 4);
    for (const r of list) assert.equal('email' in r, false, `email leaked in ${r.id}`);
  });

  test('unknown API route returns 404', async () => {
    const res = await api('/api/does-not-exist');
    assert.equal(res.status, 404);
    for (const p of ['/api', '/api/health/extra', '/api/requests/REQ-1A2B3C/extra']) {
      const r = await api(p);
      assert.equal(r.status, 404, `${p} should be 404`);
      assert.match(r.headers.get('content-type') || '', /application\/json/);
    }
  });

  test('wrong method on a real route returns 405 with an Allow header', async () => {
    const put = await api('/api/requests', { method: 'PUT', body: validRequest });
    assert.equal(put.status, 405);
    assert.equal(put.headers.get('allow'), 'GET, HEAD, POST');

    const post = await api('/api/health', { method: 'POST', body: {} });
    assert.equal(post.status, 405);
    assert.equal(post.headers.get('allow'), 'GET, HEAD');

    const one = await api('/api/requests/REQ-1A2B3C', { method: 'PUT', body: {} });
    assert.equal(one.status, 405);
    assert.equal(one.headers.get('allow'), 'GET, HEAD, PATCH, DELETE');

    const login = await api('/api/login');
    assert.equal(login.status, 405);
    assert.equal(login.headers.get('allow'), 'POST');

    const page = await fetch(base + '/', { method: 'POST' });
    assert.equal(page.status, 405);
    assert.equal(page.headers.get('allow'), 'GET, HEAD');
  });

  test('HEAD /api/health returns 200 with no body', async () => {
    const res = await api('/api/health', { method: 'HEAD' });
    assert.equal(res.status, 200);
    assert.equal(await res.text(), '');
  });

  test('GET /api/stats matches the counts in GET /api/requests', async () => {
    const list = await (await api('/api/requests')).json();
    const res = await api('/api/stats');
    assert.equal(res.status, 200);
    const count = (s) => list.filter((r) => r.status === s).length;
    assert.deepEqual(await res.json(), {
      total: list.length,
      open: count('open'),
      in_progress: count('in_progress'),
      resolved: count('resolved'),
    });
  });
});

describe('J1 - browse, search and filter', () => {
  test('filter by status=open returns only open requests', async () => {
    const list = await (await api('/api/requests?status=open')).json();
    assert.ok(list.length > 0);
    assert.ok(list.every((r) => r.status === 'open'));
  });

  test('filter by category=pest returns only pest requests', async () => {
    const list = await (await api('/api/requests?category=pest')).json();
    assert.ok(list.length > 0);
    assert.ok(list.every((r) => r.category === 'pest'));
  });

  test('keyword search q=drip matches title or description', async () => {
    const list = await (await api('/api/requests?q=drip')).json();
    assert.ok(list.length > 0);
    assert.ok(list.every((r) => (r.title + ' ' + r.description).toLowerCase().includes('drip')));
  });

  test('a search with no matches returns an empty list', async () => {
    const list = await (await api('/api/requests?q=zzzznothing')).json();
    assert.deepEqual(list, []);
  });

  test('filter by fieldId=F4 returns only requests for that field', async () => {
    const made = await api('/api/requests', { method: 'POST', body: { ...validRequest, fieldId: 'F4' } });
    assert.equal(made.status, 201);
    const res = await api('/api/requests?fieldId=F4');
    assert.equal(res.status, 200);
    const list = await res.json();
    assert.ok(list.length > 0);
    assert.ok(list.every((r) => r.fieldId === 'F4'));
  });

  test('invalid filter values are rejected with 400', async () => {
    const tooLong = 'q=' + 'a'.repeat(101);
    for (const query of ['status=banana', 'category=zzz', 'fieldId=F99', tooLong]) {
      const res = await api('/api/requests?' + query);
      assert.equal(res.status, 400, `?${query.slice(0, 20)} should be 400`);
      assert.ok((await res.json()).error);
    }
  });
});

describe('J2 - submit a service request', () => {
  let createdId;

  test('valid request is stored with status "open" (201)', async () => {
    const res = await api('/api/requests', { method: 'POST', body: validRequest });
    assert.equal(res.status, 201);
    const rec = await res.json();
    assert.match(rec.id, /^REQ-[0-9A-F]{6}$/);
    assert.equal(rec.status, 'open');
    assert.equal('email' in rec, false, 'the 201 response must not contain the email');
    assert.equal(res.headers.get('location'), '/api/requests/' + rec.id);
    createdId = rec.id;

    // read it back and check the stored data, not just the status code
    const got = await (await api('/api/requests/' + createdId)).json();
    assert.equal(got.title, validRequest.title);
    assert.equal(got.fieldId, 'F1');
    assert.equal(got.category, 'irrigation');
    assert.equal(got.status, 'open');
    assert.equal('email' in got, false);
  });

  test('new record is written to the database file on disk', () => {
    const onDisk = JSON.parse(fs.readFileSync(TEST_DB, 'utf8'));
    const rec = onDisk.requests.find((r) => r.id === createdId);
    assert.ok(rec, 'record missing from db file');
    assert.equal(rec.email, validRequest.email);
  });

  test('record survives a simulated restart (reload from disk)', async () => {
    reload();
    const res = await api('/api/requests/' + createdId);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).title, validRequest.title);
  });

  test('record survives a real restart of the server process', async () => {
    for (const f of [RESTART_DB, RESTART_DB + '.tmp']) if (fs.existsSync(f)) fs.unlinkSync(f);
    const port = await freePort();
    const url = `http://127.0.0.1:${port}`;
    let child = await startChild(port, RESTART_DB);
    let id;
    try {
      const res = await fetch(url + '/api/requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...validRequest, title: 'Survives a real restart' }),
      });
      assert.equal(res.status, 201);
      id = (await res.json()).id;
    } finally {
      await stopChild(child);
    }
    // the first process is gone: nothing is listening on the port any more
    await assert.rejects(fetch(url + '/api/health'));

    child = await startChild(port, RESTART_DB);
    try {
      const res = await fetch(url + '/api/requests/' + id);
      assert.equal(res.status, 200);
      assert.equal((await res.json()).title, 'Survives a real restart');
    } finally {
      await stopChild(child);
      for (const f of [RESTART_DB, RESTART_DB + '.tmp']) if (fs.existsSync(f)) fs.unlinkSync(f);
    }
  });

  test('a damaged database file stops start-up with a clear message', async () => {
    fs.writeFileSync(BROKEN_DB, '{ "users": [');
    try {
      await assert.rejects(
        async () => stopChild(await startChild(await freePort(), BROKEN_DB)),
        /npm run reset/,
      );
    } finally {
      fs.unlinkSync(BROKEN_DB);
    }
  });

  test('client-sent status, id, note and history are ignored (mass assignment)', async () => {
    const res = await api('/api/requests', {
      method: 'POST',
      body: { ...validRequest, id: 'REQ-HACKED', status: 'resolved', note: 'closed by client', history: [], createdAt: '2000-01-01T00:00:00.000Z', role: 'agronomist' },
    });
    assert.equal(res.status, 201);
    const rec = await res.json();
    assert.match(rec.id, /^REQ-[0-9A-F]{6}$/);
    const stored = diskRequests().find((r) => r.id === rec.id);
    assert.ok(stored, 'record missing from db file');
    assert.equal(stored.status, 'open');
    assert.equal(stored.note, '');
    assert.equal(stored.history.length, 1);
    assert.equal(stored.history[0].status, 'open');
    assert.notEqual(stored.createdAt, '2000-01-01T00:00:00.000Z');
    assert.equal('role' in stored, false);
    assert.equal(diskRequests().some((r) => r.id === 'REQ-HACKED'), false);
  });

  test('a body that is not application/json is rejected with 415 and not stored', async () => {
    const before = diskRequests().length;
    const res = await api('/api/requests', { method: 'POST', raw: JSON.stringify(validRequest), type: 'text/plain' });
    assert.equal(res.status, 415);
    assert.equal(diskRequests().length, before);
  });

  test('missing fields are rejected with 422 and per-field errors', async () => {
    const res = await api('/api/requests', { method: 'POST', body: {} });
    assert.equal(res.status, 422);
    const data = await res.json();
    for (const f of ['title', 'description', 'requester', 'email', 'category', 'priority', 'fieldId']) {
      assert.ok(data.fields[f], `expected error for ${f}`);
    }
  });

  test('invalid email is rejected with 422', async () => {
    const res = await api('/api/requests', { method: 'POST', body: { ...validRequest, email: 'not-an-email' } });
    assert.equal(res.status, 422);
    const data = await res.json();
    assert.ok(data.fields.email);
    assert.deepEqual(Object.keys(data.fields), ['email']);
  });

  test('unknown fieldId is rejected with 422', async () => {
    const res = await api('/api/requests', { method: 'POST', body: { ...validRequest, fieldId: 'F99' } });
    assert.equal(res.status, 422);
    assert.ok((await res.json()).fields.fieldId);
  });

  test('invalid JSON body is rejected with 400', async () => {
    const res = await api('/api/requests', { method: 'POST', raw: '{"title": "oops"' });
    assert.equal(res.status, 400);
  });

  // Regression test for a fixed defect: the client used to see a dropped connection
  // instead of a 413 status. See docs/diagnosis.md.
  test('body larger than 10KB is rejected with 413', async () => {
    const big = { ...validRequest, description: 'x'.repeat(12 * 1024) };
    let status;
    try {
      const res = await api('/api/requests', { method: 'POST', body: big });
      status = res.status;
    } catch (e) {
      status = 'connection error: ' + (e.cause?.code || e.message);
    }
    assert.equal(status, 413);
  });

  test('body larger than 10KB is refused and nothing is stored', async () => {
    const before = JSON.parse(fs.readFileSync(TEST_DB, 'utf8')).requests.length;
    const big = { ...validRequest, title: 'Oversized body test', description: 'x'.repeat(12 * 1024) };
    let status = 'connection closed';
    try {
      status = (await api('/api/requests', { method: 'POST', body: big })).status;
    } catch { /* server closed the connection: request refused */ }
    assert.notEqual(status, 201);
    const after = JSON.parse(fs.readFileSync(TEST_DB, 'utf8')).requests.length;
    assert.equal(after, before);
  });

  test('business rule: high priority needs a 30+ character description', async () => {
    const res = await api('/api/requests', {
      method: 'POST',
      body: { ...validRequest, priority: 'high', description: 'Valve is leaking.' },
    });
    assert.equal(res.status, 422);
    assert.match((await res.json()).fields.description, /30/);

    // the same request with a longer description is accepted
    const ok = await api('/api/requests', {
      method: 'POST',
      body: { ...validRequest, priority: 'high', description: 'Valve is leaking badly and the whole row has no water pressure.' },
    });
    assert.equal(ok.status, 201);
  });

  test('rejected requests are not saved', async () => {
    const before = (await (await api('/api/requests')).json()).length;
    await api('/api/requests', { method: 'POST', body: { ...validRequest, email: 'bad' } });
    const after = (await (await api('/api/requests')).json()).length;
    assert.equal(after, before);
  });
});

describe('J3 - staff update a request', () => {
  let id;

  before(async () => {
    const res = await api('/api/requests', { method: 'POST', body: validRequest });
    id = (await res.json()).id;
  });

  test('PATCH without a token returns 401', async () => {
    const res = await api('/api/requests/' + id, { method: 'PATCH', body: { status: 'in_progress' } });
    assert.equal(res.status, 401);
    assert.equal(res.headers.get('www-authenticate'), 'Bearer');
    const got = await (await api('/api/requests/' + id)).json();
    assert.equal(got.status, 'open', 'status must not change without auth');
  });

  test('PATCH with a fake token returns 401', async () => {
    const res = await api('/api/requests/' + id, { method: 'PATCH', body: { status: 'in_progress' }, auth: 'fake-token' });
    assert.equal(res.status, 401);
  });

  test('PATCH and DELETE without a token on an unknown id return 401, not 404', async () => {
    const patch = await api('/api/requests/REQ-000000', { method: 'PATCH', body: { status: 'in_progress' } });
    assert.equal(patch.status, 401);
    const del = await api('/api/requests/REQ-000000', { method: 'DELETE' });
    assert.equal(del.status, 401);
    assert.equal(del.headers.get('www-authenticate'), 'Bearer');
  });

  test('role check: a worker cannot update or delete a request (403)', async () => {
    const workerToken = await loginAs('worker', WORKER_PASSWORD);
    const before = diskRequests().find((r) => r.id === id);

    const patch = await api('/api/requests/' + id, { method: 'PATCH', body: { status: 'in_progress', note: 'worker edit' }, auth: workerToken });
    assert.equal(patch.status, 403);
    assert.deepEqual(diskRequests().find((r) => r.id === id), before, 'record must not change');

    const del = await api('/api/requests/' + id, { method: 'DELETE', auth: workerToken });
    assert.equal(del.status, 403);
    assert.deepEqual(diskRequests().find((r) => r.id === id), before, 'record must still exist');
    assert.equal((await api('/api/requests/' + id)).status, 200);
  });

  test('login with an unknown username returns 401', async () => {
    const res = await api('/api/login', { method: 'POST', body: { username: 'nobody', password: STAFF_PASSWORD } });
    assert.equal(res.status, 401);
    assert.equal('token' in (await res.json()), false);
  });

  test('login with wrong password returns 401', async () => {
    const res = await api('/api/login', { method: 'POST', body: { username: 'agronomist', password: 'wrong' } });
    assert.equal(res.status, 401);
    assert.equal('token' in (await res.json()), false);
  });

  test('login with correct password returns a token', async () => {
    const res = await api('/api/login', { method: 'POST', body: { username: 'agronomist', password: STAFF_PASSWORD } });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.role, 'agronomist');
    assert.equal(typeof data.token, 'string');
    assert.ok(data.token.length >= 32);
    token = data.token;
  });

  test('agronomist moves request open -> in_progress (200, stored)', async () => {
    const res = await api('/api/requests/' + id, { method: 'PATCH', body: { status: 'in_progress', note: 'Checking valve' }, auth: token });
    assert.equal(res.status, 200);
    const got = await (await api('/api/requests/' + id)).json();
    assert.equal(got.status, 'in_progress');
    assert.equal(got.history.at(-1).by, 'agronomist');
  });

  test('unknown status value returns 422 and the record is unchanged', async () => {
    const before = diskRequests().find((r) => r.id === id);
    const res = await api('/api/requests/' + id, { method: 'PATCH', body: { status: 'done' }, auth: token });
    assert.equal(res.status, 422);
    assert.ok((await res.json()).fields.status);
    assert.deepEqual(diskRequests().find((r) => r.id === id), before);
  });

  test('a note that is not text, or longer than 300 characters, returns 422', async () => {
    const before = diskRequests().find((r) => r.id === id);
    const notText = await api('/api/requests/' + id, { method: 'PATCH', body: { status: 'resolved', note: { text: 'fixed' } }, auth: token });
    assert.equal(notText.status, 422);
    assert.ok((await notText.json()).fields.note);

    const tooLong = await api('/api/requests/' + id, { method: 'PATCH', body: { status: 'resolved', note: 'x'.repeat(301) }, auth: token });
    assert.equal(tooLong.status, 422);
    assert.ok((await tooLong.json()).fields.note);
    assert.deepEqual(diskRequests().find((r) => r.id === id), before);
  });

  test('business rule: resolving without a note returns 422', async () => {
    const res = await api('/api/requests/' + id, { method: 'PATCH', body: { status: 'resolved' }, auth: token });
    assert.equal(res.status, 422);
    assert.ok((await res.json()).fields.note);
  });

  test('resolving with a note returns 200 and stores the note', async () => {
    const res = await api('/api/requests/' + id, { method: 'PATCH', body: { status: 'resolved', note: 'Valve replaced and tested.' }, auth: token });
    assert.equal(res.status, 200);
    const got = await (await api('/api/requests/' + id)).json();
    assert.equal(got.status, 'resolved');
    assert.equal(got.note, 'Valve replaced and tested.');
  });

  test('business rule: resolved -> in_progress is blocked with 409', async () => {
    const res = await api('/api/requests/' + id, { method: 'PATCH', body: { status: 'in_progress' }, auth: token });
    assert.equal(res.status, 409);
    const got = await (await api('/api/requests/' + id)).json();
    assert.equal(got.status, 'resolved');
  });

  test('PATCH on a missing request returns 404', async () => {
    const res = await api('/api/requests/REQ-000000', { method: 'PATCH', body: { status: 'in_progress' }, auth: token });
    assert.equal(res.status, 404);
  });

  test('DELETE without a token returns 401', async () => {
    const res = await api('/api/requests/' + id, { method: 'DELETE' });
    assert.equal(res.status, 401);
  });

  test('DELETE with a token returns 204 and the record is gone', async () => {
    const res = await api('/api/requests/' + id, { method: 'DELETE', auth: token });
    assert.equal(res.status, 204);
    const got = await api('/api/requests/' + id);
    assert.equal(got.status, 404);
    // gone from the database file on disk too, not only from memory
    assert.equal(diskRequests().some((r) => r.id === id), false);
  });

  test('logout ends the session', async () => {
    const res = await api('/api/logout', { method: 'POST', auth: token });
    assert.equal(res.status, 204);
    const after = await api('/api/requests/REQ-1A2B3C', { method: 'PATCH', body: { status: 'in_progress' }, auth: token });
    assert.equal(after.status, 401);
  });
});

describe('Security controls', () => {
  test('path traversal cannot read the database file', async () => {
    for (const p of ['/..%2Fdata%2Fdb.json', '/../data/db.json', '/%2e%2e/data/db.json', '/..%2F..%2Fserver.js']) {
      const res = await rawGet(p);
      assert.ok([403, 404].includes(res.status), `${p} returned ${res.status}`);
      assert.ok(!res.body.includes('users'), `${p} leaked database contents`);
    }
  });

  test('a malformed request URL gets 400 and the server keeps running', async () => {
    const reply = await rawSocket('GET //[ HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n');
    assert.match(reply, /^HTTP\/1\.1 400 /);
    const health = await api('/api/health');
    assert.equal(health.status, 200);
  });

  test('malformed percent-encoding in a path gets 400, not 500', async () => {
    const res = await rawGet('/%E0%A4%A');
    assert.equal(res.status, 400);
    assert.equal((await api('/api/health')).status, 200);
  });

  test('login is blocked with 429 after 5 wrong passwords', async () => {
    resetLoginLimits();
    for (let i = 0; i < 5; i++) {
      const res = await api('/api/login', { method: 'POST', body: { username: 'agronomist', password: 'wrong-' + i } });
      assert.equal(res.status, 401, `wrong login ${i + 1} should be 401`);
    }
    // the sixth attempt is refused even though the password is right
    const blocked = await api('/api/login', { method: 'POST', body: { username: 'agronomist', password: STAFF_PASSWORD } });
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get('retry-after')) > 0);
    assert.equal('token' in (await blocked.json()), false);

    resetLoginLimits();
    const ok = await api('/api/login', { method: 'POST', body: { username: 'agronomist', password: STAFF_PASSWORD } });
    assert.equal(ok.status, 200);
  });

  test('a successful login clears the wrong-login counter', async () => {
    resetLoginLimits();
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < 4; i++) {
        const res = await api('/api/login', { method: 'POST', body: { username: 'agronomist', password: 'wrong' } });
        assert.equal(res.status, 401);
      }
      await loginAs('agronomist', STAFF_PASSWORD);
    }
  });

  test('the tests never create data/credentials.txt', () => {
    assert.equal(fs.existsSync(CREDENTIALS), credentialsExistedBefore);
  });

  test('API responses send security headers', async () => {
    const res = await api('/api/health');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.match(res.headers.get('content-security-policy') || '', /default-src 'self'/);
    assert.equal(res.headers.get('cache-control'), 'no-store');
  });

  test('a static 404 also sends the security headers', async () => {
    const res = await fetch(base + '/no-such-page.html');
    assert.equal(res.status, 404);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.match(res.headers.get('content-security-policy') || '', /default-src 'self'/);
  });

  test('static pages send security headers', async () => {
    const res = await fetch(base + '/');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(res.headers.get('content-security-policy'));
  });

  test('password hashes are never returned by the API', async () => {
    const res = await api('/api/login', { method: 'POST', body: { username: 'agronomist', password: STAFF_PASSWORD } });
    const text = JSON.stringify(await res.json());
    assert.ok(!text.includes('hash') && !text.includes('salt'));
  });

  test('HTML in a request is stored as plain text, not executed by the server', async () => {
    const res = await api('/api/requests', {
      method: 'POST',
      body: { ...validRequest, title: '<script>alert(1)</script>' },
    });
    assert.equal(res.status, 201);
    assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8');
    // read it back: the text is stored exactly as sent, and only ever served as JSON
    const { id } = await res.json();
    const got = await api('/api/requests/' + id);
    assert.equal(got.headers.get('content-type'), 'application/json; charset=utf-8');
    assert.equal((await got.json()).title, '<script>alert(1)</script>');
    assert.equal(diskRequests().find((r) => r.id === id).title, '<script>alert(1)</script>');
  });
});
