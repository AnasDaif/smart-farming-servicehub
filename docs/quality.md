# Quality: tests, accessibility, compatibility, regression, open defects

## Automated tests

`npm test` runs 56 tests in `tests/api.test.js` against a real server instance on a temporary database. The latest output is in `evidence/quality/test-run.txt`.

| Kind | Examples (test names) |
| --- | --- |
| Positive | `valid request is stored with status "open" (201)`, `agronomist moves request open -> in_progress (200, stored)`, `filter by status=open returns only open requests` |
| Negative | `missing fields are rejected with 422 and per-field errors`, `invalid JSON body is rejected with 400`, `PATCH without a token returns 401`, `role check: a worker cannot update or delete a request (403)` |
| Business rule | `business rule: high priority needs a 30+ character description`, `business rule: resolving without a note returns 422`, `business rule: resolved -> in_progress is blocked with 409` |
| Persistence | `new record is written to the database file on disk`, `record survives a real restart of the server process` |
| Security | See `docs/security.md` |

**A status code is not treated as proof.** Tests that change data also read the database file or fetch the record again. For example `rejected requests are not saved` compares the number of records on disk before and after, and `unknown status value returns 422 and the record is unchanged` reads the record back.

## Regression checking

The full suite is run after every change. Two records of this:

- After the 413 defect fix (see `docs/diagnosis.md`) the suite went from 36 passing and 1 marked as a known failing case to 37 passing.
- A code review then found that a malformed URL (`GET //[`) could stop the server. The fix came with the regression test `a malformed request URL gets 400 and the server keeps running`, and the suite now has 56 passing tests.

`bash scripts/collect-evidence.sh` replays all three journeys with curl on a clean database and rewrites the transcripts in `evidence/`. If a transcript changes after a code change, something regressed.

## Accessibility checks

Checked by hand in the browser on the final version, with the keyboard only where stated.

| Check | Result |
| --- | --- |
| First Tab press lands on "Skip to main content", and using it moves to the main area | Pass |
| Every control can be reached with Tab and shows a visible focus ring (blue on light backgrounds, yellow on the header) | Pass. Screenshot: `evidence/ui/wide-1280px-dashboard-and-filters-keyboard-focus.jpg` |
| A field card can be activated with Enter and keeps focus after the list updates | Pass |
| J3 with the keyboard only: Tab to New status, Note, Update, then Enter | Pass. Screenshot: `evidence/ui/medium-757px-J3-staff-update-by-keyboard.jpg` |
| Every input has a visible `<label>`. The priority radios are in a `<fieldset>` with a `<legend>` | Pass, by reading `public/index.html` |
| Error messages are linked to their input with `aria-describedby`, the input gets `aria-invalid`, and focus moves to the first wrong field | Pass |
| A note typed for one request is still there after another request is updated | Pass |
| Status messages are announced (`aria-live` on the result count, form status and toast) | Present in the markup. Not yet tested with a screen reader |
| Text contrast is at least 4.5:1 | Pass, by calculating each colour pair in `public/styles.css`. Lowest is 4.57:1 |
| Motion is reduced when the system asks for it (`prefers-reduced-motion`) | Present in the CSS |

## Compatibility and responsive checks

| Check | Result |
| --- | --- |
| Chromium-based browser at 1280 px wide: four cards per row, filters in one row | Pass. `evidence/ui/wide-1280px-dashboard-and-filters-keyboard-focus.jpg` |
| 757 px wide: two cards per row, filters in two columns | Pass. `evidence/ui/medium-757px-dashboard.jpg` |
| 375 px wide (phone): one column, no sideways scrolling (page width equals window width) | Pass. `evidence/ui/narrow-375px-request-list-staff-controls.jpg` |
| Node.js 26 on macOS | Pass, all tests |
| Safari and Firefox | Not tested yet. See open actions |

The page uses only standard features: ES modules, `fetch`, `<dialog>`, CSS grid. All are supported by current Chrome, Edge, Firefox and Safari.

## Open defects and next actions

| # | Open item | Next action |
| --- | --- | --- |
| 1 | Not checked in Safari or Firefox | Run J1 to J3 in both and add the result to the table above |
| 2 | Not tested with a screen reader | Run J2 with VoiceOver and confirm the error and success messages are read out |
| 3 | Field readings come from seed data and never change | Add an authorised route to record a new reading with a time stamp |
| 4 | Sessions are lost when the server restarts | Acceptable for a local project. Store sessions on disk if the site is ever hosted |
| 5 | Two server processes on one database file would overwrite each other | Run one process only. Move to SQLite if more than one is needed |
| 6 | No automated browser tests. The interface is checked by hand | Add a small end-to-end test for each journey |
| 7 | The request list has no paging | Add `limit` and `offset` to `GET /api/requests` when the list grows |
