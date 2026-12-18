# Smart Farming ServiceHub

Course project for CSE362c / CSE5531.

On a working farm, problems turn up every day: a drip line gets blocked, pests appear on a crop, a soil test is needed before planting, a machine breaks or a sensor stops reporting. These reports usually travel by word of mouth or phone and get lost. ServiceHub gives farm workers one place to report a field problem and gives agronomists one place to see every open issue, work on it and record how it was resolved. The farm's fields are shown with their current moisture, temperature, pH and health so that staff can connect each request to the field it belongs to.

## Prerequisites

- Node.js 18 or newer (tested on Node 26)
- No `npm install` is needed. The server uses only Node's built-in modules.

## Setup and run

```bash
git clone https://github.com/AnasDaif/smart-farming-servicehub.git
cd smart-farming-servicehub
git checkout v1.1    # the submitted version
npm start            # starts the server on http://localhost:3000
```

Open http://localhost:3000 in a browser. Set `PORT=4000 npm start` to use another port.

Other commands:

```bash
npm test             # runs the API test suite (node:test)
npm run reset        # restores data/db.json from data/seed.json
bash scripts/collect-evidence.sh   # regenerates the evidence transcripts in evidence/
```

### Staff login

No password is committed to the repository. On its first start the server creates two accounts and writes their passwords to `data/credentials.txt`, a file that Git ignores:

| Username | Role | Can do |
|---|---|---|
| agronomist | agronomist | browse, submit, update and delete requests |
| worker | worker | browse and submit only (update and delete return 403) |

To choose the passwords yourself, set them when you start the server:

```bash
STAFF_PASSWORD=yourpassword WORKER_PASSWORD=anotherpassword npm start
```

When a variable is set, that account's password is set to it at every start. Passwords are stored in `data/db.json` only as salted scrypt hashes. After `npm run reset` the accounts are created again on the next start.

## User journeys

**J1: Browse and find requests.** Anyone can view the list of service requests, search by keyword (for example "drip") and filter by status, category or field. The field cards show the latest sensor readings for each field.

**J2: Report a field problem.** A farm worker fills in the request form: title, description, their name and email, the field, the category (irrigation, pest, soil, equipment or sensor) and the priority. The server validates every value, rejects bad input with clear per-field messages, and saves valid requests with the status `open`.

**J3: Agronomist handles a request.** An agronomist logs in and moves a request forward from `open` to `in_progress` to `resolved`, adding a note. Each change is recorded in the request's history with who made it and when. An agronomist can also delete a request. The `worker` account can log in but cannot update or delete.

## API

| Method | Path | Purpose | Status codes |
|---|---|---|---|
| GET | `/api/health` | Health check | 200 |
| POST | `/api/login` | Staff login, returns a bearer token | 200, 400, 401, 413, 415, 429 |
| POST | `/api/logout` | Ends the current session | 204 |
| GET | `/api/fields` | List farm fields with sensor readings | 200 |
| GET | `/api/stats` | Count of requests by status | 200 |
| GET | `/api/requests?q=&status=&category=&fieldId=` | Search and filter requests (J1) | 200, 400 |
| POST | `/api/requests` | Create a request (J2) | 201, 400, 413, 415, 422 |
| GET | `/api/requests/:id` | Get one request with its history | 200, 404 |
| PATCH | `/api/requests/:id` | Change status and add a note (J3, agronomist only) | 200, 400, 401, 403, 404, 409, 413, 415, 422 |
| DELETE | `/api/requests/:id` | Delete a request (agronomist only) | 204, 401, 403, 404 |

Notes on the status codes:

- A wrong method on any of these paths returns 405 with an `Allow` header that lists the methods the path accepts. `HEAD` works wherever `GET` does.
- Any other `/api/...` path, including `/api` itself and paths with extra segments such as `/api/health/extra`, returns a JSON 404.
- 400 means malformed JSON, an unknown filter value (for example `?status=banana`), a search text over 100 characters or a malformed URL.
- 413 means the body is over 10 KB. 415 means the body is not `application/json`.
- 429 means too many wrong logins. The `Retry-After` header says how many seconds to wait.
- 401 means no valid token. 403 means the token is valid but the role is not allowed, which is what the `worker` account gets on PATCH and DELETE.
- A successful POST returns 201 with a `Location` header that points to the new request.

## Project structure

```
servicehub/
├── server.js          HTTP server, REST API, validation, auth, static files
├── package.json       npm scripts (start, test, reset)
├── data/
│   ├── seed.json      starting data: 4 fields and sample requests (no users)
│   ├── db.json        live data (created from seed.json on first run, not committed)
│   └── credentials.txt  generated login passwords (not committed)
├── public/            front end (HTML, CSS, JavaScript)
├── tests/
│   └── api.test.js    API tests
├── docs/
│   ├── scope.md
│   ├── interaction-state-plan.md
│   ├── diagnosis.md
│   ├── security.md
│   ├── quality.md
│   └── demo-script.md
├── scripts/
│   └── collect-evidence.sh   regenerates the evidence transcripts
└── evidence/          screenshots and test output for the report
```

Documents:

- [docs/scope.md](docs/scope.md): what the project covers and what it leaves out.
- [docs/interaction-state-plan.md](docs/interaction-state-plan.md): the three journeys and the states each screen can be in.
- [docs/diagnosis.md](docs/diagnosis.md): the defects that were found, how each was traced and how it was fixed.
- [docs/security.md](docs/security.md): the security controls and the evidence for each one.
- [docs/quality.md](docs/quality.md): the test and quality evidence.
- [docs/demo-script.md](docs/demo-script.md): the steps for the live demonstration.

## Data and persistence

All data lives in `data/db.json`. If the file does not exist when the server starts, it is copied from `data/seed.json`. Every change is written to a temporary file first and then renamed over `db.json`, so a crash in the middle of a write cannot leave a half-written file. Because the data is on disk, requests and status changes survive a server restart. Run `npm run reset` to go back to the seed data.

If `db.json` is damaged, the server refuses to start and prints a message that tells you to run `npm run reset`.

The tests use separate files (`data/test-*.json`, set through the `DB_FILE` environment variable) and delete them when they finish, so running the tests never changes the real data.

## Security controls

- All input is validated on the server, not only in the browser. Invalid requests get a 422 with an error message for each bad field. Unknown filter values get a 400.
- Only the listed properties of a new request are saved. A client that sends its own `status`, `id`, `note` or `history` has them ignored.
- No password is stored in the repository. Passwords are kept as salted scrypt hashes and compared with a timing-safe check.
- A login for an unknown username runs the same hash as a login with a wrong password, and both get the same 401 message, so the response does not show which usernames exist.
- After 5 wrong logins from one address within 15 minutes, further logins from that address get 429 until the window ends. A successful login clears the count.
- Login returns a random bearer token. Sessions expire after 2 hours and are removed on logout.
- Updating and deleting requests require a valid token and the `agronomist` role (401 without a token, 403 for the `worker` role). The check runs before the request is looked up, so an anonymous caller cannot use it to find out which ids exist.
- Request bodies are limited to 10 KB (413), must be `application/json` (415), and malformed JSON is rejected with 400.
- Static file paths are normalised and checked, so requests like `/../data/db.json` are blocked. A malformed URL gets a 400 and cannot stop the server.
- Every response, including error pages and static 404s, sends a Content-Security-Policy plus `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` and `Referrer-Policy: no-referrer`. API responses also send `Cache-Control: no-store`.
- The front end inserts user text with `textContent`, never `innerHTML`, so submitted HTML is shown as text and cannot run as a script.
- Requester email addresses are saved but never returned by the API, including in the response to creating a request.

## Business rules

- Status can only move forward: `open → in_progress → resolved` (or `open → resolved`). Moving backwards returns 409 Conflict.
- Resolving a request needs a resolution note of at least 5 characters.
- A high priority request needs a description of at least 30 characters, so staff get enough detail to act quickly.

## Testing

`npm test` runs 56 tests covering the three journeys, valid and invalid input, the business rules, login and roles, the login limit, a real restart of the server process and the security controls. The tests generate their own passwords at run time. The latest output is saved in `evidence/quality/test-run.txt`.

## Team

- Member 1: [name withheld]
- Member 2: [name withheld]
