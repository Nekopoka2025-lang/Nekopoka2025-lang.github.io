/**
 * Drawing validation and canonicalization for guestbook v1 stroke JSON.
 * Coordinates are normalized to the unit square (0..1), origin at the
 * top-left, x right, y down. See API.md.
 */

export const DEFAULT_LIMITS = {
  maxDrawingBytes: 51_200,
  maxStrokes: 200,
  maxPoints: 5_000,
  rateLimitPerHour: 5,
  maxEntries: 1_000,
  listLimitDefault: 50,
  listLimitMax: 100,
};

export function intEnv(env, name, fallback) {
  const raw = env && env[name];
  if (raw == null || raw === "") return fallback;
  const n = Number.parseInt(String(raw), 10);
  return Number.isFinite(n) ? n : fallback;
}

export function parseLimits(env) {
  return {
    maxDrawingBytes: intEnv(env, "MAX_DRAWING_BYTES", DEFAULT_LIMITS.maxDrawingBytes),
    maxStrokes: intEnv(env, "MAX_STROKES", DEFAULT_LIMITS.maxStrokes),
    maxPoints: intEnv(env, "MAX_POINTS", DEFAULT_LIMITS.maxPoints),
    rateLimitPerHour: intEnv(env, "RATE_LIMIT_PER_HOUR", DEFAULT_LIMITS.rateLimitPerHour),
    maxEntries: intEnv(env, "MAX_ENTRIES", DEFAULT_LIMITS.maxEntries),
    listLimitDefault: intEnv(env, "LIST_LIMIT_DEFAULT", DEFAULT_LIMITS.listLimitDefault),
    listLimitMax: intEnv(env, "LIST_LIMIT_MAX", DEFAULT_LIMITS.listLimitMax),
  };
}

const COORD_SLACK = 0.01;

function quantize(n) {
  return Math.round(n * 1e6) / 1e6;
}

function asFiniteNumber(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value;
}

/**
 * @returns {{ ok: true, drawing: object, bytes: number } | { ok: false, error: string, message: string }}
 */
export function validateDrawing(input, limits = DEFAULT_LIMITS) {
  if (input == null || typeof input !== "object" || Array.isArray(input)) {
    return fail("invalid_drawing", "drawing must be an object.");
  }
  if (input.v !== 1 && input.v !== "1") {
    return fail("invalid_drawing", "drawing.v must be 1.");
  }
  if (!Array.isArray(input.strokes)) {
    return fail("invalid_drawing", "drawing.strokes must be an array.");
  }
  if (input.strokes.length === 0) {
    return fail("invalid_drawing", "drawing.strokes must not be empty.");
  }
  if (input.strokes.length > limits.maxStrokes) {
    return fail(
      "too_many_strokes",
      `drawing has too many strokes (max ${limits.maxStrokes}).`,
    );
  }

  const strokes = [];
  let totalPoints = 0;

  for (let i = 0; i < input.strokes.length; i++) {
    const raw = input.strokes[i];
    if (raw == null || typeof raw !== "object" || Array.isArray(raw)) {
      return fail("invalid_drawing", `strokes[${i}] must be an object.`);
    }
    if (!Array.isArray(raw.points) || raw.points.length === 0) {
      return fail("invalid_drawing", `strokes[${i}].points must be a non-empty array.`);
    }

    const points = [];
    for (let j = 0; j < raw.points.length; j++) {
      const pt = raw.points[j];
      if (!Array.isArray(pt) || pt.length !== 2) {
        return fail("invalid_drawing", `strokes[${i}].points[${j}] must be [x, y].`);
      }
      const x = asFiniteNumber(pt[0]);
      const y = asFiniteNumber(pt[1]);
      if (x == null || y == null) {
        return fail("invalid_drawing", `strokes[${i}].points[${j}] coordinates must be finite numbers.`);
      }
      if (x < -COORD_SLACK || x > 1 + COORD_SLACK || y < -COORD_SLACK || y > 1 + COORD_SLACK) {
        return fail("invalid_drawing", `strokes[${i}].points[${j}] coordinates must be in 0..1.`);
      }
      points.push([quantize(clamp01(x)), quantize(clamp01(y))]);
    }

    totalPoints += points.length;
    if (totalPoints > limits.maxPoints) {
      return fail(
        "too_many_points",
        `drawing has too many points (max ${limits.maxPoints}).`,
      );
    }

    const stroke = { points };
    if (raw.width != null) {
      const width = asFiniteNumber(raw.width);
      if (width == null || width <= 0 || width > 1) {
        return fail("invalid_drawing", `strokes[${i}].width must be a number in (0, 1].`);
      }
      stroke.width = quantize(width);
    }
    strokes.push(stroke);
  }

  const drawing = { v: 1, strokes };
  const json = JSON.stringify(drawing);
  const bytes = new TextEncoder().encode(json).length;
  if (bytes > limits.maxDrawingBytes) {
    return fail(
      "drawing_too_large",
      `drawing is too large (max ${limits.maxDrawingBytes} bytes).`,
    );
  }
  return { ok: true, drawing, bytes };
}

function clamp01(n) {
  if (n < 0) return 0;
  if (n > 1) return 1;
  return n;
}

function fail(error, message) {
  return { ok: false, error, message };
}
