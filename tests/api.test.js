// API tests for Smart Farming ServiceHub
// Uses only node:test and node:assert. Runs against a separate test database
// so the real data/db.json is never touched.

const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');

const TEST_DB = path.join(__dirname, '..', 'data', 'test-db.json');
process.env.DB_FILE = TEST_DB;
if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createServer, reload } = require('../server.js');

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
  for (const f of [TEST_DB, TEST_DB + '.tmp']) if (fs.existsSync(f)) fs.unlinkSync(f);
});

function api(pathname, { method = 'GET', body, auth, raw } = {}) {
  const headers = {};
  if (body !== undefined || raw !== undefined) headers['Content-Type'] = 'application/json';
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
});

describe('J2 - submit a service request', () => {
  let createdId;

  test('valid request is stored with status "open" (201)', async () => {
    const res = await api('/api/requests', { method: 'POST', body: validRequest });
    assert.equal(res.status, 201);
    const rec = await res.json();
    assert.match(rec.id, /^REQ-[0-9A-F]{6}$/);
    assert.equal(rec.status, 'open');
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

  // KNOWN BUG (server.js readBody): req.destroy() runs before the 413 response is
  // written, so the client sees a dropped connection instead of a 413 status.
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
    const got = await (await api('/api/requests/' + id)).json();
    assert.equal(got.status, 'open', 'status must not change without auth');
  });

  test('PATCH with a fake token returns 401', async () => {
    const res = await api('/api/requests/' + id, { method: 'PATCH', body: { status: 'in_progress' }, auth: 'fake-token' });
    assert.equal(res.status, 401);
  });

  test('login with wrong password returns 401', async () => {
    const res = await api('/api/login', { method: 'POST', body: { username: 'agronomist', password: 'wrong' } });
    assert.equal(res.status, 401);
    assert.equal('token' in (await res.json()), false);
  });

  test('login with correct password returns a token', async () => {
    const res = await api('/api/login', { method: 'POST', body: { username: 'agronomist', password: 'farm2026' } });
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

  test('unknown status value returns 422', async () => {
    const res = await api('/api/requests/' + id, { method: 'PATCH', body: { status: 'done' }, auth: token });
    assert.equal(res.status, 422);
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
      assert.notEqual(res.status, 200, `${p} returned 200`);
      assert.ok(!res.body.includes('"users"'), `${p} leaked database contents`);
    }
  });

  test('API responses send security headers', async () => {
    const res = await api('/api/health');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.match(res.headers.get('content-security-policy') || '', /default-src 'self'/);
  });

  test('static pages send security headers', async () => {
    const res = await fetch(base + '/');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(res.headers.get('content-security-policy'));
  });

  test('password hashes are never returned by the API', async () => {
    const res = await api('/api/login', { method: 'POST', body: { username: 'agronomist', password: 'farm2026' } });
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
  });
});
