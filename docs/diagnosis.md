# Diagnosis cases

## Case 1: a diagnosis where the first evidence was not enough

**What was seen.** The automated test that sends a request body larger than 10 KB failed. The test did not get a wrong status code. It got no answer at all. The same thing happens with curl:

```
$ curl -i -X POST http://localhost:3201/api/requests -H "Content-Type: application/json" --data-binary @big.json
curl: (52) Empty reply from server
```

The full output is in `evidence/quality/defect-413-before.txt`.

**Why this evidence was not enough.** "Empty reply from server" only says that the connection closed before a response arrived. At least four different causes produce exactly this message:

1. The server process crashed on the large input.
2. The server never read the request, for example because it was not running or was on another port.
3. The server refused the body on purpose but closed the socket too early.
4. Something between client and server dropped the connection, such as a proxy or a timeout.

From the client output alone we could not tell these apart, so we did not change any code yet.

**What further evidence was needed, and what it showed.**

| Evidence collected | Result | Cause it ruled out |
| --- | --- | --- |
| Server terminal output and process list after the failed request | No error printed, process still running | 1 (crash) |
| `GET /api/health` right after the failure | 200 | 1 and 2 |
| The same POST with a 1 KB body | 201 Created | 2 and 4. The route works, so the size is what matters |
| The database file after the failed request | No new record | Showed the data rule held and only the response was wrong |
| Reading `readBody()` in `server.js` | `reject(...)` was followed at once by `req.destroy()` | Confirmed cause 3 |

**Root cause.** `req.destroy()` closes the socket. The 413 response is written to the same socket a moment later, so it was never sent.

## Case 2: the defect fixed, with before and after evidence

This is the fix for the root cause found in case 1.

**Before** (`server.js` at commit `e1671b1`):

```js
if (size > MAX_BODY) {
  reject({ status: 413, error: 'Request body too large' });
  req.destroy();
  return;
}
```

**After** (current `server.js`, function `readBody`): the server stops storing the data but keeps reading to the end of the request, then answers.

```js
if (size > MAX_BODY) { tooBig = true; chunks.length = 0; return; }
...
req.on('end', () => {
  if (tooBig) return reject({ status: 413, error: 'Request body too large' });
```

| | Before | After |
| --- | --- | --- |
| Client sees | `curl: (52) Empty reply from server` | `HTTP/1.1 413 Payload Too Large` with `{"error":"Request body too large"}` |
| Record saved | No | No |
| Evidence file | `evidence/quality/defect-413-before.txt` | `evidence/quality/defect-413-after.txt` |
| Test | Failed with a socket error | `body larger than 10KB is rejected with 413` passes |

**Regression check.** After the fix the whole test suite was run again and every test passed (`evidence/quality/test-run.txt`). A second test, `body larger than 10KB is refused and nothing is stored`, checks the database file so the status code is not the only proof.

To repeat the "before" result: `git show e1671b1:server.js > old-server.js`, start it with `PORT=3201 node old-server.js`, and send a body larger than 10 KB.
