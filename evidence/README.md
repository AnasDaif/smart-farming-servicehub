# Evidence

This folder holds the evidence referenced in the project report. Each subfolder covers one area.

| Folder | What goes in it |
|---|---|
| `ui/` | Screenshots of the running site: the home page with field cards, the request list with a search or filter applied (J1), the request form with validation messages and after a successful submit (J2), and the staff view before and after a status change (J3). |
| `http/` | Captured API requests and responses, for example `curl -i` output or browser network tab screenshots, showing status codes such as 201, 401, 404, 409 and 422. |
| `validation/` | Proof that the server rejects bad input: 422 responses with per-field errors, the high-priority description rule, invalid JSON (400) and rejected oversized bodies. |
| `quality/` | Automated test output. `test-run.txt` is the latest output of `npm test`. |
| `security/` | Proof of the security controls: 401/403 on protected routes without a valid login, blocked path traversal, response headers (CSP, nosniff, X-Frame-Options), hashed passwords in the data file and email addresses missing from public API responses. |

To refresh the test output, run this from the project folder:

```bash
npm test > evidence/quality/test-run.txt 2>&1
```
