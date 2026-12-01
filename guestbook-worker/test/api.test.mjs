/**
 * Integration tests against `wrangler dev --local`.
 * Starts and stops its own Worker on 127.0.0.1:8788.
 */
import { spawn, spawnSync, execSync } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.GUESTBOOK_TEST_PORT || 8788);
const BASE = `http://127.0.0.1:${PORT}`;
const API = `${BASE}/api/guestbook`;
const PERSIST = path.join(root, ".wrangler", "test-state");

let passed = 0;
let failed = 0;

function assert(cond, name, detail) {
  if (cond) {
    passed += 1;
    console.log(`  ok  ${name}`);
  } else {
    failed += 1;
    console.error(`  FAIL  ${name}${detail ? " — " + detail : ""}`);
  }
}

async function jsonReq(url, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
  const res = await fetch(url, { ...opts, headers });
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: res.status, body, headers: res.headers };
}

function drawing(n = 0) {
  return {
    v: 1,
    strokes: [{ points: [[0.1 + n * 0.01, 0.2], [0.15 + n * 0.01, 0.25]] }],
  };
}

async function postDrawing(n, extra = {}) {
  return jsonReq(API, {
    method: "POST",
    body: JSON.stringify({
      drawing: extra.drawing || drawing(n),
      turnstile_token: extra.turnstile_token ?? "dev-ok",
    }),
    headers: extra.headers,
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function killPort(port) {
  try {
    execSync(`fuser -k ${port}/tcp`, { stdio: "ignore" });
  } catch {
    // nothing was listening
  }
}

function stopWorker(child) {
  if (!child) return;
  try {
    if (child.pid) process.kill(-child.pid, "SIGTERM");
  } catch {
    // ignore
  }
  try {
    if (!child.killed) child.kill("SIGTERM");
  } catch {
    // ignore
  }
  killPort(PORT);
}

async function waitHealthy(timeoutMs = 30000) {
  const start = Date.now();
  let lastErr;
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${API}/config`);
      if (res.ok) return;
      lastErr = new Error(`status ${res.status}`);
    } catch (err) {
      lastErr = err;
    }
    await sleep(250);
  }
  throw new Error(`Worker did not become ready: ${lastErr && lastErr.message}`);
}

function applyLocalSchema() {
  const result = spawnSync(
    "npx",
    [
      "wrangler",
      "d1",
      "execute",
      "kellro-guestbook",
      "--local",
      "--yes",
      "--persist-to",
      PERSIST,
      "--file",
      "schema.sql",
    ],
    { cwd: root, encoding: "utf8", env: { ...process.env, WRANGLER_SEND_METRICS: "false" } },
  );
  if (result.status !== 0) {
    throw new Error(
      `Failed to apply local D1 schema:\n${result.stdout || ""}\n${result.stderr || ""}`,
    );
  }
}

function startWorker() {
  killPort(PORT);
  fs.rmSync(PERSIST, { recursive: true, force: true });
  applyLocalSchema();
  const child = spawn(
    "npx",
    [
      "wrangler",
      "dev",
      "--local",
      "--ip",
      "127.0.0.1",
      "--port",
      String(PORT),
      "--persist-to",
      PERSIST,
      "--show-interactive-dev-session",
      "false",
      "--log-level",
      "info",
    ],
    {
      cwd: root,
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
      env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
    },
  );
  let output = "";
  const onData = (buf) => {
    const s = buf.toString();
    output += s;
    if (process.env.GUESTBOOK_TEST_VERBOSE) process.stderr.write(s);
  };
  child.stdout.on("data", onData);
  child.stderr.on("data", onData);
  child.output = () => output;
  return child;
}

async function main() {
  const child = startWorker();
  let exitCode = 0;
  try {
    await waitHealthy();
    console.log("wrangler dev is up, running API tests\n");

    {
      const { status, body } = await jsonReq(`${API}/config`);
      assert(status === 200 && body.ok, "GET /config 200");
      assert(body.turnstile_site_key === "1x00000000000000000000AA", "config returns the dev site key");
      assert(body.limits.max_strokes === 200, "config exposes stroke limit");
      assert(body.limits.rate_limit_per_hour === 5, "config exposes hourly cap");
    }

    {
      const { status, body } = await jsonReq(API);
      assert(status === 200 && body.ok && Array.isArray(body.entries), "GET list on empty board");
      assert(body.total === 0 && body.entries.length === 0 && body.has_more === false, "empty board has total 0");
      assert(body.next_after === null, "empty board next_after is null");
    }

    {
      const { status, body } = await postDrawing(0, { turnstile_token: "" });
      assert(status === 403 && body.error === "turnstile_failed", "POST without token is rejected");
    }

    {
      const { status, body } = await jsonReq(API, {
        method: "POST",
        body: JSON.stringify({ drawing: { v: 1, strokes: [{ points: [[2, 2]] }] }, turnstile_token: "x" }),
      });
      assert(status === 400 && body.error === "invalid_drawing", "POST with out-of-range coords is rejected", JSON.stringify(body));
    }

    {
      const { status, body } = await jsonReq(API, {
        method: "POST",
        body: "not-json",
      });
      assert(status === 400 && body.error === "invalid_json", "POST with raw text is rejected");
    }

    const createdIds = [];
    {
      const { status, body } = await postDrawing(0);
      assert(status === 201 && body.ok && body.entry && body.entry.id, "POST first drawing", JSON.stringify(body));
      if (body.entry) {
        assert(body.entry.drawing && body.entry.drawing.v === 1, "created entry has canonical drawing");
        assert(!("created_at" in body.entry) && !("timestamp" in body.entry), "create response has no timestamp");
        createdIds.push(body.entry.id);
      }
    }

    {
      const { status, body } = await postDrawing(1);
      assert(
        status === 201 && body.entry && body.entry.id > (createdIds[0] || 0),
        "POST second drawing gets a greater id",
        JSON.stringify(body),
      );
      if (body.entry && body.entry.id) createdIds.push(body.entry.id);
    }

    {
      const { status, body } = await jsonReq(API);
      assert(status === 200 && body.total === 2 && body.entries.length === 2, "list returns both, oldest first");
      assert(body.entries[0].id === createdIds[0] && body.entries[1].id === createdIds[1], "list order is ascending id");
      assert(!("created_at" in body.entries[0]), "list entries have no timestamp");
    }

    {
      const { status, body } = await jsonReq(`${API}/${createdIds[0]}`);
      assert(status === 200 && body.entry.id === createdIds[0], "GET one entry by id");
    }

    {
      const first = await jsonReq(`${API}?limit=1`);
      assert(first.body.has_more === true && first.body.entries.length === 1, "limit=1 sets has_more");
      assert(first.body.next_after === first.body.entries[0].id, "next_after is the last id on the page");
      const second = await jsonReq(`${API}?limit=1&after=${first.body.next_after}`);
      assert(second.body.entries.length === 1 && second.body.entries[0].id === createdIds[1], "after cursor returns the next oldest-first chunk");
      assert(second.body.has_more === false && second.body.next_after === null, "last page has_more is false");
    }

    {
      const { status, headers } = await fetch(API, {
        method: "OPTIONS",
        headers: {
          Origin: "http://127.0.0.1:8080",
          "Access-Control-Request-Method": "POST",
        },
      });
      assert(status === 204, "OPTIONS preflight is 204");
      assert(
        headers.get("Access-Control-Allow-Origin") === "http://127.0.0.1:8080",
        "CORS allows local frontend origin",
        headers.get("Access-Control-Allow-Origin"),
      );
    }

    {
      const { status, body } = await jsonReq(`${API}/${createdIds[0]}`, { method: "DELETE" });
      assert(status === 401 && body.error === "unauthorized", "DELETE without token is unauthorized");
    }

    {
      const { status, body } = await jsonReq(`${API}/${createdIds[0]}`, {
        method: "DELETE",
        headers: { Authorization: "Bearer wrong-token" },
      });
      assert(status === 401 && body.error === "unauthorized", "DELETE with the wrong token is unauthorized");
    }

    {
      const { status, body } = await jsonReq(`${API}/${createdIds[0]}`, {
        method: "DELETE",
        headers: { Authorization: "Bearer dev-admin-token" },
      });
      assert(status === 200 && body.deleted === createdIds[0], "admin DELETE removes an entry");
      const missing = await jsonReq(`${API}/${createdIds[0]}`);
      assert(missing.status === 404 && missing.body.error === "not_found", "deleted entry is gone");
      const list = await jsonReq(API);
      assert(list.body.total === 1 && list.body.entries[0].id === createdIds[1], "list total drops after delete");
    }

    // Recreate one so the board has 1, then fill the hourly cap (default 5).
    // Two successful POSTs already happened in this hour, one was deleted but
    // still counts against the rate limit. Three more should succeed; the 6th fails.
    {
      const third = await postDrawing(2);
      assert(third.status === 201, "POST third drawing (rate-limit count = 3)");
      const fourth = await postDrawing(3);
      assert(fourth.status === 201, "POST fourth drawing (count = 4)");
      const fifth = await postDrawing(4);
      assert(fifth.status === 201, "POST fifth drawing (count = 5, at the cap)");
      const sixth = await postDrawing(5);
      assert(sixth.status === 429 && sixth.body.error === "rate_limited", "6th POST in the same hour is rate limited", JSON.stringify(sixth.body));
    }

    {
      const { status, body } = await jsonReq(`${API}/nope`);
      assert(status === 404 && body.error === "not_found", "unknown path is 404");
    }
  } catch (err) {
    failed += 1;
    console.error("  FAIL  harness:", err && err.stack ? err.stack : err);
    if (child.output) {
      console.error("\n--- wrangler output (tail) ---");
      console.error(child.output().slice(-4000));
    }
  } finally {
    stopWorker(child);
    try {
      await Promise.race([once(child, "exit"), sleep(3000)]);
    } catch {
      // ignore
    }
    try {
      if (child.pid) process.kill(-child.pid, "SIGKILL");
    } catch {
      // already gone
    }
  }

  console.log(`\nAPI tests: ${passed} passed, ${failed} failed`);
  if (failed) exitCode = 1;
  process.exit(exitCode);
}

main();
