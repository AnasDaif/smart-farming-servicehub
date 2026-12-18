# Interaction and state plan

## Modules

| File | Responsibility |
| --- | --- |
| `public/js/api.js` | Every HTTP call. Turns a failed response into an `ApiError` with the status and the per-field messages |
| `public/js/state.js` | The single state object, `setState`, `subscribe`, and the derived data function `openCountByField` |
| `public/js/render.js` | Builds the DOM from the state. No fetch calls and no state changes happen here |
| `public/js/app.js` | Event listeners. Each one reads the event, calls the API if needed, and calls `setState` |

## State

```js
{
  fields: [],          // from GET /api/fields
  requests: [],        // the filtered list from GET /api/requests
  allRequests: [],     // every request, used to count active requests per field
  stats: { total, open, in_progress, resolved },
  filters: { q, status, category, fieldId },
  user: null,          // { username, role, token } after login
  loading: false,
  error: ''
}
```

## Flow: event, state, derived data, rendered interface

1. **Event.** The user types in the search box. `app.js` handles the `input` event on the filter form.
2. **State.** After a 250 ms pause the handler calls `setState({ filters })`, then `loadRequests()`, which calls `GET /api/requests` with the filters and stores the answer with `setState({ requests, stats })`.
3. **Derived data.** `openCountByField(allRequests)` counts the requests that are not resolved for each field. The result count is the length of the list.
4. **Render.** The one subscriber in `app.js` calls `renderStats`, `renderFields` and `renderRequests` for the parts whose data changed. The page is always drawn from the state, never changed by hand.

The same path is used by every interaction:

| Event | State change | What is rendered again |
| --- | --- | --- |
| Type in search, change a filter, press Clear | `filters`, then `requests` and `stats` | Request list, result count |
| Click a field card | `filters.fieldId` | Pressed card, Field filter, request list |
| Submit the request form | `requests`, `allRequests`, `stats` after the server answers 201 | Form status message, list, totals, field cards |
| Log in or log out | `user` | Staff button text, update controls on each request |
| Update or delete a request | `requests`, `allRequests`, `stats` | Badge, note, totals, field cards |
| Loading the list fails | `error` | An error message in place of the list |

## Rules the code follows

- Only `app.js` calls `setState`. `render.js` builds the cards, lists and totals from the state. `app.js` itself only writes the short status message of the form it is handling.
- User text is written with `textContent`, so text typed by a user can never run as code.
- The browser checks the form first for quick feedback. The server checks everything again and its answer is the one that counts.
- If two list requests overlap, only the newest answer is used.
