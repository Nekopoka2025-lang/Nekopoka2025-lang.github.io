import { validateDrawing, parseLimits, DEFAULT_LIMITS } from "../src/validate.js";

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

function eq(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

const sample = {
  v: 1,
  strokes: [{ points: [[0.12, 0.34], [0.13, 0.36]], width: 0.012 }],
};

console.log("validateDrawing");

{
  const r = validateDrawing(sample);
  assert(r.ok, "accepts a normal v1 drawing");
  assert(r.drawing.v === 1, "canonical v is 1");
  assert(r.drawing.strokes[0].points[0][0] === 0.12, "preserves x");
  assert(r.drawing.strokes[0].width === 0.012, "preserves width");
}

{
  const r = validateDrawing({ v: "1", strokes: [{ points: [[0.5, 0.5]] }] });
  assert(r.ok, "accepts v as the string '1'");
}

{
  const r = validateDrawing({
    v: 1,
    extra: "drop me",
    strokes: [{ points: [[0.5, 0.5]], color: "red" }],
  });
  assert(r.ok, "accepts and drops unknown keys");
  assert(!("extra" in r.drawing), "dropped top-level extra");
  assert(!("color" in r.drawing.strokes[0]), "dropped stroke color");
}

{
  const r = validateDrawing({ v: 1, strokes: [{ points: [[-0.005, 1.004]] }] });
  assert(r.ok, "clamps tiny edge overflow");
  assert(eq(r.drawing.strokes[0].points[0], [0, 1]), "clamped to 0 and 1", JSON.stringify(r.drawing));
}

{
  const r = validateDrawing({ v: 1, strokes: [{ points: [[-0.5, 0.5]] }] });
  assert(!r.ok && r.error === "invalid_drawing", "rejects coordinates well outside 0..1");
}

{
  const r = validateDrawing({ v: 2, strokes: [{ points: [[0.5, 0.5]] }] });
  assert(!r.ok && r.error === "invalid_drawing", "rejects unknown version");
}

{
  const r = validateDrawing({ v: 1, strokes: [] });
  assert(!r.ok && r.error === "invalid_drawing", "rejects empty strokes");
}

{
  const r = validateDrawing({ v: 1, strokes: [{ points: [] }] });
  assert(!r.ok && r.error === "invalid_drawing", "rejects a stroke with no points");
}

{
  const strokes = Array.from({ length: DEFAULT_LIMITS.maxStrokes + 1 }, () => ({
    points: [[0.1, 0.1]],
  }));
  const r = validateDrawing({ v: 1, strokes });
  assert(!r.ok && r.error === "too_many_strokes", "rejects too many strokes");
}

{
  const points = Array.from({ length: DEFAULT_LIMITS.maxPoints + 1 }, (_, i) => [i / 10000, 0.5]);
  const r = validateDrawing({ v: 1, strokes: [{ points }] });
  assert(!r.ok && r.error === "too_many_points", "rejects too many points");
}

{
  const r = validateDrawing({ v: 1, strokes: [{ points: [[0.5, 0.5]], width: 0 }] });
  assert(!r.ok && r.error === "invalid_drawing", "rejects width 0");
}

{
  const r = validateDrawing({ v: 1, strokes: [{ points: [["a", 0.5]] }] });
  assert(!r.ok && r.error === "invalid_drawing", "rejects non-numeric coordinates");
}

{
  const r = validateDrawing(null);
  assert(!r.ok && r.error === "invalid_drawing", "rejects null");
}

{
  const tight = { ...DEFAULT_LIMITS, maxDrawingBytes: 20 };
  const r = validateDrawing(sample, tight);
  assert(!r.ok && r.error === "drawing_too_large", "rejects oversize canonical JSON");
}

{
  const limits = parseLimits({ MAX_STROKES: "3", MAX_POINTS: "10" });
  assert(limits.maxStrokes === 3 && limits.maxPoints === 10, "parseLimits reads env ints");
  const r = validateDrawing(
    { v: 1, strokes: [{ points: [[0, 0]] }, { points: [[1, 1]] }, { points: [[0.5, 0.5]] }, { points: [[0.2, 0.2]] }] },
    limits,
  );
  assert(!r.ok && r.error === "too_many_strokes", "honors tighter env limits");
}

console.log(`\nunit tests: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
