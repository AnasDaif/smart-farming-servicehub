# Smart Farming ServiceHub

Course project for CSE362c / CSE5531.

On a working farm, problems turn up every day: a drip line gets blocked, pests appear on a crop, a soil test is needed before planting, a machine breaks or a sensor stops reporting. These reports usually travel by word of mouth or phone and get lost. ServiceHub gives farm workers one place to report a field problem and gives agronomists one place to see every open issue, work on it and record how it was resolved. The farm's fields are shown with their current moisture, temperature, pH and health so that staff can connect each request to the field it belongs to.

## Prerequisites

- Node.js 18 or newer (tested on Node 26)
- No `npm install` is needed. The server uses only Node's built-in modules.

## Setup and run

```bash
cd servicehub
npm start            # starts the server on http://localhost:3000
```

Open http://localhost:3000 in a browser. Set `PORT=4000 npm start` to use another port.

Other commands:

```bash
npm test             # runs the API test suite (node:test)
npm run reset        # restores data/db.json from data/seed.json
```

### Demo staff login

| Username | Password |
|---|---|
| agronomist | farm2026 |

This account exists only for the local demo. Its password is stored as a salted scrypt hash in `data/seed.json`, never in plain text.

## User journeys

**J1 – Browse and find requests.** Anyone can view the list of service requests, search by keyword (for example "drip") and filter by status, category or field. The field cards show the latest sensor readings for each field.

**J2 – Report a field problem.** A farm worker fills in the request form: title, description, their name and email, the field, the category (irrigation, pest, soil, equipment or sensor) and the priority. The server validates every value, rejects bad input with clear per-field messages, and saves valid requests with the status `open`.

**J3 – Agronomist handles a request.** A staff member logs in and moves a request forward from `open` to `in_progress` to `resolved`, adding a note. Each change is recorded in the request's history with who made it and when. Staff can also delete a request.

## API

| Method | Path | Purpose | Status codes |
|---|---|---|---|
| GET | `/api/health` | Health check | 200 |
| POST | `/api/login` | Staff login, returns a bearer token | 200, 400, 401, 405 |
| POST | `/api/logout` | Ends the current session | 204 |
| GET | `/api/fields` | List farm fields with sensor readings | 200, 405 |
| GET | `/api/stats` | Count of requests by status | 200 |
| GET | `/api/requests?q=&status=&category=&fieldId=` | Search and filter requests (J1) | 200 |
| POST | `/api/requests` | Create a request (J2) | 201, 400, 413, 422 |
| GET | `/api/requests/:id` | Get one request with its history | 200, 404 |
| PATCH | `/api/requests/:id` | Change status and add a note (J3, staff only) | 200, 401, 403, 404, 409, 422 |
| DELETE | `/api/requests/:id` | Delete a request (staff only) | 204, 401, 403, 404 |

Any other `/api/...` path returns 404.

## Project structure

```
servicehub/
├── server.js          HTTP server, REST API, validation, auth, static files
├── package.json       npm scripts (start, test, reset)
├── data/
│   ├── seed.json      starting data: staff user, 4 fields, sample requests
│   └── db.json        live data (created from seed.json on first run)
├── public/            front end (HTML, CSS, JavaScript)
├── tests/
│   └── api.test.js    API tests
└── evidence/          screenshots and test output for the report
```

## Data and persistence

All data lives in `data/db.json`. If the file does not exist when the server starts, it is copied from `data/seed.json`. Every change is written to a temporary file first and then renamed over `db.json`, so a crash in the middle of a write cannot leave a half-written file. Because the data is on disk, requests and status changes survive a server restart. Run `npm run reset` to go back to the seed data.

The tests use a separate file (`data/test-db.json`, set through the `DB_FILE` environment variable) and delete it when they finish, so running the tests never changes the real data.

## Security controls

- All input is validated on the server, not only in the browser. Invalid requests get a 422 with an error message for each bad field.
- Staff passwords are stored as salted scrypt hashes and compared with a timing-safe check.
- Login returns a random bearer token. Sessions expire after 2 hours and are removed on logout.
- Updating and deleting requests require a valid token and the `agronomist` role (401 without a token, 403 for the wrong role).
- Request bodies are limited to 10 KB, and malformed JSON is rejected with 400.
- Static file paths are normalised and checked, so requests like `/../data/db.json` are blocked.
- Every response sends a Content-Security-Policy plus `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` and `Referrer-Policy: no-referrer`.
- The front end inserts user text with `textContent`, never `innerHTML`, so submitted HTML is shown as text and cannot run as a script.
- Requester email addresses are saved but never returned by the public API.

## Business rules

- Status can only move forward: `open → in_progress → resolved` (or `open → resolved`). Moving backwards returns 409 Conflict.
- Resolving a request needs a resolution note of at least 5 characters.
- A high priority request needs a description of at least 30 characters, so staff get enough detail to act quickly.

## Testing

`npm test` runs 37 tests covering the three journeys, valid and invalid input, the business rules, authentication and the security headers. The latest output is saved in `evidence/quality/test-run.txt`.

## Team

- Member 1 – [name withheld]
- Member 2 – [name withheld]
