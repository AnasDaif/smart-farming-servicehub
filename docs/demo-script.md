# Demo script (about 5 minutes)

Version shown: the commit that the Git tag `v1.1` points to. Print it with `git rev-parse --short v1.1` and say it at the start of the demo.

## Before the demo

1. `npm run reset` to load the sample data.
2. `npm start`, then open http://localhost:3000.
3. Open `data/credentials.txt` to read the local passwords for `agronomist` and `worker`.
4. Open the browser developer tools on the Network tab.

## 1. J1 Browse or discover (1 minute)

| Do | Say | Point at |
| --- | --- | --- |
| Show the dashboard | "The fields and totals come from `GET /api/fields` and `GET /api/stats`." | Network tab, both 200 |
| Type `drip` in Search | "Typing is an event. It updates `filters` in the state, the list is fetched again, and the page is drawn from the state." | `GET /api/requests?q=drip`, 1 result |
| Click the South Orchard card | "The card filters by field. The counts on the other cards do not change because they are derived from the full list." | Pressed card, Field filter |
| Press Clear | | 4 results |

## 2. J2 Create or submit (1.5 minutes)

| Do | Say | Point at |
| --- | --- | --- |
| Submit the empty form | "The browser gives quick feedback, but it is not trusted." | Messages under each field |
| Fill in everything, High priority, description "Pump is weak today." | "The browser accepts this. The server rejects it with 422 because a high priority request needs 30 characters. This is a business rule checked on the server." | `POST /api/requests` 422, message under Description |
| Lengthen the description and submit | "201 Created. The server made the ID and set the status to open." | Confirmation text, new request at the top, totals changed |
| In a terminal: `grep -c "<the new ID>" data/db.json` | "A 201 alone does not prove it was saved, so we look at the stored data." | Output `1` |
| Stop the server with Ctrl+C, run `npm start`, reload the page | "The record survives a restart because it is in a file, not in memory." | The request is still listed |

## 3. J3 Review or update (1.5 minutes)

| Do | Say | Point at |
| --- | --- | --- |
| In a terminal: `curl -i -X PATCH localhost:3000/api/requests/REQ-1A2B3C -H "Content-Type: application/json" -d '{"status":"resolved","note":"test"}'` | "Without a login the server answers 401. The rule is on the server, not only hidden in the page." | `401 Unauthorized` |
| Log in as `worker` | "This account has the wrong role. The update controls are not shown, and the API answers 403 if it tries." | No Update buttons |
| Log out, log in as `agronomist` | | Update controls appear |
| On the new request choose Resolved, leave the note empty, press Update | "Resolving needs a note. The server answers 422." | Message next to the note |
| Choose In progress, press Update | "200. The badge, the totals and the History all change." | `PATCH` 200, History (2) |
| Resolve it with a note | "A resolved request is closed. Going back would get 409." | "Resolved requests are closed." |

## 4. Quality and security (1 minute)

1. Run `npm test` and show 56 passing tests.
2. Open `docs/diagnosis.md` and explain the 413 case: the first evidence was "Empty reply from server", which did not identify the cause.
3. Open `docs/security.md` and show one row, for example the script injection row, with the request title `<script>alert(1)</script>` shown as plain text on the page.

## One complete journey across the layers (for the individual defence)

Submitting a request, step by step:

1. **Browser event.** `submit` on `#request-form`, handled in `public/js/app.js` (section "J2").
2. **HTTP request.** `api.createRequest` in `public/js/api.js` sends `POST /api/requests` with a JSON body.
3. **Server parsing.** `readBody` in `server.js` checks the size (10 KB), the content type and the JSON.
4. **Validation and logic.** `validateRequest` checks every field and the high priority rule. `createRequest` sets the ID, status `open`, dates and history.
5. **Stored data.** `saveDb` writes `data/db.json` through a temp file and a rename.
6. **Response.** `201 Created` with a `Location` header and the record without the email.
7. **Updated interface.** `loadRequests` fetches the list and totals, `setState` stores them, and the subscriber in `app.js` calls the render functions in `public/js/render.js`.

The matching transcript is `evidence/http/J2-create-and-restart.txt`.
