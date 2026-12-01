import { parseLimits, validateDrawing } from "./validate.js";
import { clientIp, hashIp, timingSafeEqualString } from "./hash.js";

const MAX_BODY_BYTES = 80_000;
const HOUR = 3600;

export default {
  async fetch(request, env) {
    try {
      return await handle(request, env);
    } catch (err) {
      console.error("unhandled", err && err.stack ? err.stack : err);
      return json(
        { ok: false, error: "internal_error", message: "Something went wrong." },
        500,
        request,
        env,
      );
    }
  },
};

async function handle(request, env) {
  const url = new URL(request.url);
  const path = normalizePath(url.pathname);

  if (request.method === "OPTIONS") {
    if (!path.startsWith("/api/guestbook")) {
      return json({ ok: false, error: "not_found", message: "Not found." }, 404, request, env);
    }
    return corsPreflight(request, env);
  }

  if (path === "/api/guestbook/config" && request.method === "GET") {
    return getConfig(request, env);
  }

  if (path === "/api/guestbook" || path === "/api/guestbook/") {
    if (request.method === "GET") return listEntries(request, env, url);
    if (request.method === "POST") return createEntry(request, env);
    return methodNotAllowed(request, env, "GET, POST, OPTIONS");
  }

  const one = path.match(/^\/api\/guestbook\/(\d+)$/);
  if (one) {
    const id = Number.parseInt(one[1], 10);
    if (request.method === "GET") return getEntry(request, env, id);
    if (request.method === "DELETE") return deleteEntry(request, env, id);
    return methodNotAllowed(request, env, "GET, DELETE, OPTIONS");
  }

  return json({ ok: false, error: "not_found", message: "Not found." }, 404, request, env);
}

function normalizePath(pathname) {
  if (pathname.length > 1 && pathname.endsWith("/")) {
    // Keep trailing slash only for the collection root; strip elsewhere.
    if (pathname !== "/api/guestbook/") return pathname.slice(0, -1);
  }
  return pathname;
}

function getConfig(request, env) {
  const limits = parseLimits(env);
  return json(
    {
      ok: true,
      turnstile_site_key: env.TURNSTILE_SITE_KEY || "",
      limits: {
        max_drawing_bytes: limits.maxDrawingBytes,
        max_strokes: limits.maxStrokes,
        max_points: limits.maxPoints,
        rate_limit_per_hour: limits.rateLimitPerHour,
        max_entries: limits.maxEntries,
        list_limit_default: limits.listLimitDefault,
        list_limit_max: limits.listLimitMax,
      },
    },
    200,
    request,
    env,
  );
}

async function listEntries(request, env, url) {
  const limits = parseLimits(env);
  const afterRaw = url.searchParams.get("after");
  const limitRaw = url.searchParams.get("limit");

  let after = 0;
  if (afterRaw != null && afterRaw !== "") {
    after = Number.parseInt(afterRaw, 10);
    if (!Number.isInteger(after) || after < 0) {
      return json(
        { ok: false, error: "invalid_query", message: "after must be a non-negative integer." },
        400,
        request,
        env,
      );
    }
  }

  let limit = limits.listLimitDefault;
  if (limitRaw != null && limitRaw !== "") {
    limit = Number.parseInt(limitRaw, 10);
    if (!Number.isInteger(limit) || limit < 1) {
      return json(
        { ok: false, error: "invalid_query", message: "limit must be a positive integer." },
        400,
        request,
        env,
      );
    }
  }
  limit = Math.min(limit, limits.listLimitMax);

  const totalRow = await env.DB.prepare("SELECT COUNT(*) AS n FROM entries").first();
  const total = Number(totalRow && totalRow.n) || 0;

  // Fetch one extra row to detect has_more without a second query.
  const rows = await env.DB.prepare(
    "SELECT id, drawing FROM entries WHERE id > ? ORDER BY id ASC LIMIT ?",
  )
    .bind(after, limit + 1)
    .all();

  const batch = (rows && rows.results) || [];
  const hasMore = batch.length > limit;
  const slice = hasMore ? batch.slice(0, limit) : batch;
  const entries = slice.map(rowToEntry);
  const nextAfter = entries.length ? entries[entries.length - 1].id : null;

  return json(
    {
      ok: true,
      entries,
      has_more: hasMore,
      next_after: hasMore ? nextAfter : null,
      total,
    },
    200,
    request,
    env,
  );
}

async function getEntry(request, env, id) {
  if (!Number.isInteger(id) || id < 1) {
    return json({ ok: false, error: "not_found", message: "Entry not found." }, 404, request, env);
  }
  const row = await env.DB.prepare("SELECT id, drawing FROM entries WHERE id = ?")
    .bind(id)
    .first();
  if (!row) {
    return json({ ok: false, error: "not_found", message: "Entry not found." }, 404, request, env);
  }
  return json({ ok: true, entry: rowToEntry(row) }, 200, request, env);
}

async function createEntry(request, env) {
  const limits = parseLimits(env);
  const lengthHeader = Number(request.headers.get("Content-Length") || 0);
  if (lengthHeader > MAX_BODY_BYTES) {
    return json(
      { ok: false, error: "drawing_too_large", message: "Request body is too large." },
      413,
      request,
      env,
    );
  }

  const rawBody = await readBodyLimited(request, MAX_BODY_BYTES);
  if (rawBody == null) {
    return json(
      { ok: false, error: "drawing_too_large", message: "Request body is too large." },
      413,
      request,
      env,
    );
  }

  let body;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return json(
      { ok: false, error: "invalid_json", message: "Request body must be JSON." },
      400,
      request,
      env,
    );
  }
  if (body == null || typeof body !== "object" || Array.isArray(body)) {
    return json(
      { ok: false, error: "invalid_json", message: "Request body must be a JSON object." },
      400,
      request,
      env,
    );
  }

  const token = typeof body.turnstile_token === "string" ? body.turnstile_token.trim() : "";
  if (!token) {
    return json(
      { ok: false, error: "turnstile_failed", message: "Turnstile token is required." },
      403,
      request,
      env,
    );
  }

  const verified = await verifyTurnstile(token, clientIp(request), env);
  if (!verified) {
    return json(
      { ok: false, error: "turnstile_failed", message: "Turnstile verification failed." },
      403,
      request,
      env,
    );
  }

  const checked = validateDrawing(body.drawing, limits);
  if (!checked.ok) {
    const status = checked.error === "drawing_too_large" ? 413 : 400;
    return json({ ok: false, error: checked.error, message: checked.message }, status, request, env);
  }

  const totalRow = await env.DB.prepare("SELECT COUNT(*) AS n FROM entries").first();
  const total = Number(totalRow && totalRow.n) || 0;
  if (total >= limits.maxEntries) {
    return json(
      { ok: false, error: "cap_reached", message: "The guestbook is full." },
      403,
      request,
      env,
    );
  }

  const salt = env.IP_HASH_SALT;
  if (!salt) {
    console.error("IP_HASH_SALT is not configured");
    return json(
      { ok: false, error: "internal_error", message: "Something went wrong." },
      500,
      request,
      env,
    );
  }
  const ipHash = await hashIp(clientIp(request), salt);
  const bucket = Math.floor(Date.now() / 1000 / HOUR);

  const allowed = await consumeRateLimit(env.DB, ipHash, bucket, limits.rateLimitPerHour);
  if (!allowed) {
    return json(
      {
        ok: false,
        error: "rate_limited",
        message: "Too many submissions from this network. Try again later.",
      },
      429,
      request,
      env,
    );
  }

  const inserted = await env.DB.prepare("INSERT INTO entries (drawing) VALUES (?) RETURNING id, drawing")
    .bind(JSON.stringify(checked.drawing))
    .first();

  return json({ ok: true, entry: rowToEntry(inserted) }, 201, request, env);
}

async function deleteEntry(request, env, id) {
  const configured = env.ADMIN_DELETE_TOKEN;
  if (!configured) {
    return json(
      { ok: false, error: "admin_disabled", message: "Admin delete is not configured." },
      503,
      request,
      env,
    );
  }
  const provided = readAdminToken(request);
  if (!provided || !timingSafeEqualString(provided, configured)) {
    return json({ ok: false, error: "unauthorized", message: "Unauthorized." }, 401, request, env);
  }
  if (!Number.isInteger(id) || id < 1) {
    return json({ ok: false, error: "not_found", message: "Entry not found." }, 404, request, env);
  }
  const result = await env.DB.prepare("DELETE FROM entries WHERE id = ?").bind(id).run();
  const changes =
    (result && result.meta && (result.meta.changes ?? result.meta.rows_written)) || 0;
  if (!changes) {
    return json({ ok: false, error: "not_found", message: "Entry not found." }, 404, request, env);
  }
  return json({ ok: true, deleted: id }, 200, request, env);
}

async function consumeRateLimit(db, ipHash, bucket, maxPerHour) {
  const row = await db
    .prepare("SELECT count FROM rate_buckets WHERE ip_hash = ? AND bucket = ?")
    .bind(ipHash, bucket)
    .first();
  const current = row ? Number(row.count) || 0 : 0;
  if (current >= maxPerHour) return false;

  if (row) {
    const updated = await db
      .prepare(
        "UPDATE rate_buckets SET count = count + 1 WHERE ip_hash = ? AND bucket = ? AND count < ?",
      )
      .bind(ipHash, bucket, maxPerHour)
      .run();
    const changes =
      (updated && updated.meta && (updated.meta.changes ?? updated.meta.rows_written)) || 0;
    return changes > 0;
  }

  try {
    await db
      .prepare("INSERT INTO rate_buckets (ip_hash, bucket, count) VALUES (?, ?, 1)")
      .bind(ipHash, bucket)
      .run();
    return true;
  } catch (err) {
    // Lost the insert race: treat as a retry of the update path.
    const updated = await db
      .prepare(
        "UPDATE rate_buckets SET count = count + 1 WHERE ip_hash = ? AND bucket = ? AND count < ?",
      )
      .bind(ipHash, bucket, maxPerHour)
      .run();
    const changes =
      (updated && updated.meta && (updated.meta.changes ?? updated.meta.rows_written)) || 0;
    return changes > 0;
  }
}

async function verifyTurnstile(token, ip, env) {
  const secret = env.TURNSTILE_SECRET_KEY || "";
  if (!secret) return false;
  if (secret === "dev-bypass") return true;

  const body = new URLSearchParams();
  body.set("secret", secret);
  body.set("response", token);
  if (ip) body.set("remoteip", ip);

  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) return false;
  const data = await res.json().catch(() => null);
  return !!(data && data.success);
}

function readAdminToken(request) {
  const header = request.headers.get("Authorization") || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (match) return match[1].trim();
  const alt = request.headers.get("X-Admin-Token");
  return alt ? alt.trim() : "";
}

async function readBodyLimited(request, maxBytes) {
  const reader = request.body ? request.body.getReader() : null;
  if (!reader) return "";
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      try {
        await reader.cancel();
      } catch {
        // ignore
      }
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(out);
}

function rowToEntry(row) {
  let drawing = row.drawing;
  if (typeof drawing === "string") {
    try {
      drawing = JSON.parse(drawing);
    } catch {
      drawing = { v: 1, strokes: [] };
    }
  }
  return { id: Number(row.id), drawing };
}

function methodNotAllowed(request, env, allow) {
  const res = json(
    { ok: false, error: "method_not_allowed", message: "Method not allowed." },
    405,
    request,
    env,
  );
  res.headers.set("Allow", allow);
  return res;
}

function corsPreflight(request, env) {
  const headers = new Headers();
  applyCors(headers, request, env);
  headers.set("Access-Control-Max-Age", "86400");
  return new Response(null, { status: 204, headers });
}

function json(payload, status, request, env) {
  const headers = new Headers({ "Content-Type": "application/json; charset=utf-8" });
  applyCors(headers, request, env);
  headers.set("Cache-Control", "no-store");
  return new Response(JSON.stringify(payload), { status, headers });
}

function applyCors(headers, request, env) {
  const origin = request.headers.get("Origin");
  const allowed = allowedOrigin(origin, env);
  if (allowed) {
    headers.set("Access-Control-Allow-Origin", allowed);
    headers.set("Vary", "Origin");
  }
  headers.set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Admin-Token");
}

function allowedOrigin(origin, env) {
  if (!origin) return null;
  let url;
  try {
    url = new URL(origin);
  } catch {
    return null;
  }
  const extras = String(env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (extras.includes(origin)) return origin;
  if (url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1")) {
    return origin;
  }
  return null;
}
