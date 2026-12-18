# Security: threats, controls and verification

Each row names a threat that applies to this application, the control in the code, and the evidence that the control works. The tests are in `tests/api.test.js`. The transcripts are in `evidence/security/controls.txt` and are produced by `bash scripts/collect-evidence.sh`.

| # | Threat | Control (where) | How it is verified |
| --- | --- | --- | --- |
| 1 | Bad or hostile input is saved | Every field is checked on the server before any write: type, length, allowed values, existing field (`validateRequest` in `server.js`). Browser checks are only for quick feedback | Tests `missing fields are rejected with 422 and per-field errors`, `rejected requests are not saved` and others. `evidence/validation/J2-invalid-input.txt` shows 422 answers and that the record count did not change |
| 2 | A visitor changes or deletes requests | `PATCH` and `DELETE` need a valid session token and the `agronomist` role (`requireAgronomist`) | Tests `PATCH without a token returns 401`, `PATCH with a fake token returns 401` and `role check: a worker cannot update or delete a request (403)`. `evidence/http/J3-update.txt` |
| 3 | A client sets fields it should not control (status, id, note, history) | Only named properties are copied from the body. The server sets id, status, dates and history itself | Test `client-sent status, id, note and history are ignored (mass assignment)`. Transcript in `evidence/validation/J2-invalid-input.txt` |
| 4 | Script injection (XSS) through a request title or description | The page writes user text with `textContent` only (`public/js/render.js`). A Content-Security-Policy allows scripts and styles from this site only, with no inline code | Test `HTML in a request is stored as plain text, not executed by the server` reads the record back unchanged. In the browser a title of `<script>alert(1)</script>` shows as text and nothing runs |
| 5 | Reading files outside the web folder, such as the database | The static file path is normalised and must stay inside `public/` (`serveStatic`) | Test `path traversal cannot read the database file` expects 403 or 404 and no database content. `evidence/security/controls.txt` |
| 6 | Stolen or guessed passwords | No password is stored in the repository or in plain text. The database keeps a random salt and an scrypt hash. Passwords come from an environment variable or are generated on first start into `data/credentials.txt`, which Git ignores | The plain password does not appear in the database file (`evidence/security/controls.txt`). Test `password hashes are never returned by the API` |
| 7 | Password guessing by repeated logins | After 5 wrong logins from one address in 15 minutes the server answers 429 with `Retry-After`. Unknown usernames take the same time as wrong passwords because the hash always runs | Test `login is blocked with 429 after 5 wrong passwords`. Transcript shows attempts 1 to 5 as 401 and attempt 6 as 429 |
| 8 | A session token used after logout or for too long | Tokens are 24 random bytes, kept in server memory, expire after 2 hours and are removed on logout | Test `logout ends the session` |
| 9 | Very large request bodies used to exhaust the server | Bodies over 10 KB are refused with 413 and never parsed | Tests `body larger than 10KB is rejected with 413` and `body larger than 10KB is refused and nothing is stored`. `evidence/quality/defect-413-after.txt` |
| 10 | A malformed request crashes the server | URL parsing and decoding errors are caught and answered with 400. Unknown errors are logged on the server and the client only gets a generic 500 message | Test `a malformed request URL gets 400 and the server keeps running` sends `GET //[` over a raw socket, then checks `/api/health` |
| 11 | Personal data leak | Requester email addresses are stored but never returned by any route | Test `GET /api/requests never exposes requester emails (privacy)`. Transcript counts zero `email` keys in the public list |
| 12 | The page is framed by another site, or content types are guessed | `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` on every response | Tests `API responses send security headers`, `static pages send security headers` and `a static 404 also sends the security headers` |

## Known limits

- The site runs over plain HTTP on localhost. A real deployment needs HTTPS, because the token travels in a header.
- Sessions and the login counter live in memory, so a restart logs everyone out and clears the counter.
- The token is kept in `sessionStorage` for the open tab. The CSP and `textContent` rendering are what protect it from script injection.
- The login limit counts by network address. Behind a shared proxy this would need a different key.
- There is no account management screen. Accounts are created by the server at start-up.
