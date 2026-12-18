# Project scope (one page)

This page follows the course proposal template. Team details are left blank here on purpose and are filled in on the submitted proposal form.

## 1. Project and team details

| Item | Answer |
| --- | --- |
| Project title | Smart Farming ServiceHub |
| Service domain | Farm maintenance and support requests (irrigation, pests, soil, equipment, sensors) |
| Team identifier and contact | To be filled in on the proposal form |
| Team members | To be filled in on the proposal form |
| Repository | Local Git repository in this folder. Remote link to be added on the proposal form |

## 2. Scope

**Problem and users.** On a farm with several fields, problems are usually reported by phone or in person. A blocked drip line or a dead sensor can be forgotten, and nobody can see which field has open problems. Farm workers need a quick way to report a problem. Agronomists need one list where they can see every request and move it forward until it is solved.

**Included.**
- A dashboard with the farm fields, their latest readings (soil moisture, temperature, pH) and request totals.
- A request list with text search and filters by status, category and field.
- A form to submit a new service request, checked by the server and saved to disk.
- Agronomist login. An agronomist can move a request forward (open, in progress, resolved), add a note, or delete it.

**Excluded.** Live sensor hardware, user registration, email notifications, file uploads, maps, payments and cloud hosting. Field readings come from the seed data.

## 3. User journeys

| | J1 Browse or discover | J2 Create or submit | J3 Review or update |
| --- | --- | --- | --- |
| User | Any visitor (farm worker or agronomist) | Farm worker | Agronomist (logged in) |
| Action | Opens the dashboard, searches or filters the request list, clicks a field card | Fills in the request form and submits it | Chooses a new status, writes a note, presses Update |
| Server and data | `GET /api/fields`, `GET /api/stats`, `GET /api/requests?q=&status=&category=&fieldId=` read from `data/db.json` | `POST /api/requests`. The server checks every field, then appends the record to `data/db.json` | `PATCH /api/requests/:id` with a bearer token. The server checks the role and the status rule, then rewrites the record |
| Visible result | Matching requests and a result count. Field cards show how many active requests they have | Confirmation with the new request ID. The record appears at the top of the list | The badge changes, the note appears, and the dashboard totals change |
| Evidence | `evidence/http/J1-browse.txt` | `evidence/http/J2-create-and-restart.txt`, `evidence/validation/J2-invalid-input.txt` | `evidence/http/J3-update.txt` |

## 4. Implementation

**Technology.** Front end: HTML, CSS and JavaScript modules with no framework. Server and API: Node.js with the built-in `http` module and no outside packages. Data: a JSON file on disk (`data/db.json`), written with a temp file and a rename so a crash cannot leave half a file. This is the standard stack for the course, so no approval for an alternative is needed.

**Validation rule (example).** The server rejects a request whose title is shorter than 5 or longer than 80 characters with status 422. A high priority request also needs a description of at least 30 characters.

**Who may update.** Only a user with the `agronomist` role who has logged in. The server checks the session token on every `PATCH` and `DELETE`. Without a token the answer is 401.
