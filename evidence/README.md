# Evidence

Each folder covers one area. The text files are real output from the running server and can be made again with `bash scripts/collect-evidence.sh` (HTTP, validation, security) and `npm test` (quality). The script uses a temporary database and does not touch `data/db.json`.

| Folder | Files | What they show |
| --- | --- | --- |
| `ui/` | Screenshots at 1280, 757 and 375 px | Responsive layout, visible keyboard focus, staff controls for J3 |
| `http/` | `J1-browse.txt`, `J2-create-and-restart.txt`, `J3-update.txt` | Full requests and responses for the three journeys, the stored data checks, and a real stop and restart of the server |
| `validation/` | `J2-invalid-input.txt` | The server rejecting bad input with 400 and 422, the business rule, and the record count before and after |
| `quality/` | `test-run.txt`, `defect-413-before.txt`, `defect-413-after.txt` | Latest `npm test` output, and the before and after evidence for the defect in `docs/diagnosis.md` |
| `security/` | `controls.txt` | Each threat from `docs/security.md` tried against the running server |

Screenshots are supporting material only. The transcripts and tests are the reproducible evidence.
