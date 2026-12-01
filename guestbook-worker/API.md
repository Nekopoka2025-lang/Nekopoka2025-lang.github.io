# Guestbook API contract

Front-end agents should build against a pluggable base URL:

```js
const GUESTBOOK_API = window.GUESTBOOK_API || "/api/guestbook";
```

- Production (same origin, after the Worker route is attached): `https://kellro.dpdns.org/api/guestbook`
- Local Worker: `http://127.0.0.1:8788/api/guestbook`

This backend is **drawing only**. There is no text field, and entries never include timestamps. The display order is **oldest first** (ascending autoincrement `id`). Limits below are Web Design's proposed defaults, exposed as Worker config vars, and are still to be confirmed with Kellro.

---

## Stroke JSON format (v1)

A drawing is a vector of strokes with coordinates normalized to the unit square.

```json
{
  "v": 1,
  "strokes": [
    {
      "points": [[0.12, 0.34], [0.13, 0.36], [0.15, 0.4]],
      "width": 0.012
    }
  ]
}
```

| Field | Required | Rules |
|---|---|---|
| `v` | yes | Must be the number `1` (the string `"1"` is also accepted). |
| `strokes` | yes | Non-empty array. Max **200** strokes (`MAX_STROKES`). |
| `strokes[i].points` | yes | Non-empty array of `[x, y]` pairs. A one-point stroke is a dot. |
| `x`, `y` | yes | Finite numbers in **0..1** inclusive. Origin is the **top-left** of a **square** canvas; `x` increases right, `y` increases down. Values within `0.01` of the edge are clamped; further out is rejected. Stored at 6 decimal places. |
| `strokes[i].width` | no | Finite number in `(0, 1]`, relative to canvas width. `0.012` is about 13 px on a 1080-wide canvas. Omit to let the front end use its default pen width. |
| Total points | — | Sum of `points.length` across all strokes, max **5000** (`MAX_POINTS`). |
| Serialized size | — | Canonical JSON (`{"v":1,"strokes":...}`) max **51200** bytes (`MAX_DRAWING_BYTES`). |

Kellro's mockups are square (`1080×1080`). The front end should use a **1:1** drawing surface and map pointer positions into `0..1` so stored drawings do not stretch when replayed.

The Worker canonicalizes drawings before storage: only `v`, `strokes`, `points`, and optional `width` are kept. Unknown keys are dropped. Render drawings in the current site theme (dark strokes on light, light strokes on dark); do not rely on a stored color.

---

## Endpoints

All responses are `Content-Type: application/json; charset=utf-8`. Successful bodies include `"ok": true`. Failed bodies include `"ok": false`, a machine-readable `"error"` code, and a human `"message"`.

CORS is enabled for `https://kellro.dpdns.org`, `https://www.kellro.dpdns.org`, and any `http://localhost` / `http://127.0.0.1` origin. Allowed request headers: `Content-Type`, `Authorization`, `X-Admin-Token`.

### `GET /api/guestbook/config`

Public config for the front end, including the Turnstile **site key**. No secrets.

```json
{
  "ok": true,
  "turnstile_site_key": "0x4AAAAAAA…",
  "limits": {
    "max_drawing_bytes": 51200,
    "max_strokes": 200,
    "max_points": 5000,
    "rate_limit_per_hour": 5,
    "max_entries": 1000,
    "list_limit_default": 50,
    "list_limit_max": 100
  }
}
```

**Turnstile site-key placement:** prefer this endpoint at page load (`config.turnstile_site_key`) and run the widget before `POST`. Do not ship the secret key. Local dev uses Cloudflare's always-pass site key `1x00000000000000000000AA` with `TURNSTILE_SECRET_KEY=dev-bypass` (verification is skipped). In production, create a Turnstile widget for `kellro.dpdns.org` and put the site key in the Worker secret/`var` `TURNSTILE_SITE_KEY`.

### `GET /api/guestbook`

List entries, **oldest first**, in chunks.

Query:

| Param | Default | Description |
|---|---|---|
| `limit` | 50 | Page size, max 100. |
| `after` | (none) | Exclusive cursor: return entries with `id > after`. Omit (or `0`) to start at the oldest. |

```json
{
  "ok": true,
  "entries": [
    { "id": 1, "drawing": { "v": 1, "strokes": [ { "points": [[0.2, 0.3], [0.25, 0.31]] } ] } },
    { "id": 2, "drawing": { "v": 1, "strokes": [ { "points": [[0.5, 0.5]] } ] } }
  ],
  "has_more": true,
  "next_after": 2,
  "total": 80
}
```

- `entries` is an array of `{ id, drawing }`. Never includes a timestamp, IP, or visitor id.
- `has_more` is true when another chunk exists.
- `next_after` is the last `id` in this page when `has_more` is true, otherwise `null`. Fetch the next chunk with `GET /api/guestbook?after=<next_after>&limit=50`.
- `total` is the full entry count. The empty state (`write here`) should be shown when `total === 0`.
- To show every drawing, keep requesting until `has_more` is false, and append in the order returned (already oldest-first, centered, stacked downward).

### `GET /api/guestbook/:id`

Return a single entry, or `404 not_found`.

```json
{ "ok": true, "entry": { "id": 1, "drawing": { "v": 1, "strokes": [] } } }
```

### `POST /api/guestbook`

Create a drawing. Body must be JSON, max ~80 KB.

```json
{
  "drawing": {
    "v": 1,
    "strokes": [
      { "points": [[0.12, 0.34], [0.13, 0.36]], "width": 0.012 }
    ]
  },
  "turnstile_token": "…"
}
```

`turnstile_token` is required (the widget token from the front end).

Success (`201`):

```json
{
  "ok": true,
  "entry": { "id": 3, "drawing": { "v": 1, "strokes": [ { "points": [[0.12, 0.34], [0.13, 0.36]], "width": 0.012 } ] } }
}
```

The returned `drawing` is the canonical form that was stored. Append it to the list, or refetch.

### `DELETE /api/guestbook/:id` (admin)

Deletes one entry. Not for the public UI.

Auth (either header):

- `Authorization: Bearer <ADMIN_DELETE_TOKEN>`
- `X-Admin-Token: <ADMIN_DELETE_TOKEN>`

Success: `{ "ok": true, "deleted": 3 }`. Unknown id: `404 not_found`. Missing or wrong token: `401 unauthorized`. If the secret is unset: `503 admin_disabled`.

---

## Error codes

| `error` | HTTP | When |
|---|---|---|
| `invalid_json` | 400 | Body is not a JSON object. |
| `invalid_query` | 400 | `after` or `limit` is invalid. |
| `invalid_drawing` | 400 | Failed schema / coordinate checks. |
| `too_many_strokes` | 400 | More than `MAX_STROKES`. |
| `too_many_points` | 400 | More than `MAX_POINTS`. |
| `drawing_too_large` | 413 | Drawing or raw body exceeds the size cap. |
| `turnstile_failed` | 403 | Missing token or verification failed. |
| `rate_limited` | 429 | This IP-hash already posted `RATE_LIMIT_PER_HOUR` (default 5) times in the current UTC hour. |
| `cap_reached` | 403 | Global entry count reached `MAX_ENTRIES` (default 1000). |
| `unauthorized` | 401 | Admin token missing or wrong. |
| `admin_disabled` | 503 | Admin token is not configured. |
| `not_found` | 404 | Unknown path or id. |
| `method_not_allowed` | 405 | Wrong HTTP method. |
| `internal_error` | 500 | Unexpected failure. |

---

## Limits (config vars)

| Var | Default | Meaning |
|---|---|---|
| `MAX_DRAWING_BYTES` | 51200 | Canonical JSON size. |
| `MAX_STROKES` | 200 | Strokes per drawing. |
| `MAX_POINTS` | 5000 | Points per drawing. |
| `RATE_LIMIT_PER_HOUR` | 5 | Posts per hashed IP per UTC hour. |
| `MAX_ENTRIES` | 1000 | Global cap (safety valve; Kellro did not set a number). |
| `LIST_LIMIT_DEFAULT` | 50 | Default page size. |
| `LIST_LIMIT_MAX` | 100 | Max page size. |

IPs are hashed with SHA-256(`salt` + `\|` + ip) using `IP_HASH_SALT`. Raw IPs are never stored. Rate-limit buckets are an internal table and are not exposed.

---

## Front-end sketch

```js
const API = window.GUESTBOOK_API || "/api/guestbook";

const config = await fetch(`${API}/config`).then((r) => r.json());
// Render Turnstile with config.turnstile_site_key.

async function loadAll() {
  const all = [];
  let after;
  for (;;) {
    const q = new URLSearchParams({ limit: "50" });
    if (after) q.set("after", String(after));
    const page = await fetch(`${API}?${q}`).then((r) => r.json());
    if (!page.ok) throw page;
    all.push(...page.entries);
    if (!page.has_more) return { entries: all, total: page.total };
    after = page.next_after;
  }
}

async function submit(drawing, turnstileToken) {
  const res = await fetch(API, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ drawing, turnstile_token: turnstileToken }),
  });
  return res.json();
}
```

When `total === 0`, show the "write here" artwork in the empty board. Once any entry exists, hide it and stack drawings oldest-first, centered, downward. Do not show dates or times.
