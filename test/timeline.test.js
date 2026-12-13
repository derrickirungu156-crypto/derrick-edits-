const test = require("node:test");
const assert = require("node:assert/strict");
const T = require("../timeline.js");

// Two clips: A has 0-4 and 6-10 kept (4 s cut out), B has 2-5 kept.
const segments = [
  { clipId: "A", start: 0, end: 4 },
  { clipId: "A", start: 6, end: 10 },
  { clipId: "B", start: 2, end: 5 }
];

test("sequenceDuration sums every kept segment", () => {
  assert.equal(T.sequenceDuration(segments), 11);
  assert.equal(T.sequenceDuration([]), 0);
});

test("sourceToSequenceTime maps kept source times and returns null for cut ones", () => {
  assert.equal(T.sourceToSequenceTime(segments, 1, "A"), 1);
  assert.equal(T.sourceToSequenceTime(segments, 7, "A"), 5);
  assert.equal(T.sourceToSequenceTime(segments, 3, "B"), 9);
  assert.equal(T.sourceToSequenceTime(segments, 5, "A"), null);
  assert.equal(T.sourceToSequenceTime(segments, 1, "B"), null);
  assert.equal(T.sourceToSequenceTime(segments, 1, "missing"), null);
});

test("sourceToSequenceTime treats a segment's end as a valid boundary", () => {
  assert.equal(T.sourceToSequenceTime(segments, 4, "A"), 4);
  assert.equal(T.sourceToSequenceTime(segments, 10, "A"), 8);
});

test("sequenceToSourceTime jumps over cut sections", () => {
  assert.deepEqual(T.sequenceToSourceTime(segments, 0), { clipId: "A", time: 0 });
  assert.deepEqual(T.sequenceToSourceTime(segments, 3.5), { clipId: "A", time: 3.5 });
  assert.deepEqual(T.sequenceToSourceTime(segments, 4), { clipId: "A", time: 6 });
  assert.deepEqual(T.sequenceToSourceTime(segments, 8.5), { clipId: "B", time: 2.5 });
});

test("sequenceToSourceTime clamps out-of-range positions", () => {
  assert.deepEqual(T.sequenceToSourceTime(segments, -5), { clipId: "A", time: 0 });
  assert.deepEqual(T.sequenceToSourceTime(segments, 999), { clipId: "B", time: 5 });
  assert.equal(T.sequenceToSourceTime([], 3), 0);
});

test("getClipRanges splits a sequence range across segments", () => {
  assert.deepEqual(T.getClipRanges(segments, 3, 9), [
    { clipId: "A", start: 3, end: 4, sequenceStart: 3, sequenceEnd: 4 },
    { clipId: "A", start: 6, end: 10, sequenceStart: 4, sequenceEnd: 8 },
    { clipId: "B", start: 2, end: 3, sequenceStart: 8, sequenceEnd: 9 }
  ]);
  assert.deepEqual(T.getClipRanges(segments, 20, 30), []);
  assert.deepEqual(T.getClipRanges(segments, 5, 5), []);
});

test("getSequenceRangeForSource finds where a source range lands on the sequence", () => {
  assert.deepEqual(T.getSequenceRangeForSource(segments, "A", 2, 8), { start: 2, end: 6 });
  assert.deepEqual(T.getSequenceRangeForSource(segments, "B", 0, 99), { start: 8, end: 11 });
  assert.equal(T.getSequenceRangeForSource(segments, "A", 4.5, 5.5), null);
  assert.equal(T.getSequenceRangeForSource(segments, "nope", 0, 10), null);
});

test("sequence -> source -> sequence round-trips for every kept position", () => {
  for (let t = 0; t < 11; t += 0.25) {
    const location = T.sequenceToSourceTime(segments, t);
    assert.ok(Math.abs(T.sourceToSequenceTime(segments, location.time, location.clipId) - t) < 1e-9, `t=${t}`);
  }
});

test("mergeRanges sorts, merges overlaps and drops invalid ranges", () => {
  assert.deepEqual(
    T.mergeRanges([{ start: 8, end: 9 }, { start: 1, end: 3 }, { start: 2.5, end: 5 }, { start: 5, end: 6 }, { start: 7, end: 7 }, { start: NaN, end: 2 }]),
    [{ start: 1, end: 6 }, { start: 8, end: 9 }]
  );
  assert.deepEqual(T.mergeRanges([]), []);
});

test("keepOnlyRanges keeps just the given moments, respects earlier cuts and leaves other clips alone", () => {
  assert.deepEqual(T.keepOnlyRanges(segments, "A", [{ start: 3, end: 7 }, { start: 9, end: 12 }]), [
    { clipId: "A", start: 3, end: 4 },
    { clipId: "A", start: 6, end: 7 },
    { clipId: "A", start: 9, end: 10 },
    { clipId: "B", start: 2, end: 5 }
  ]);
  assert.deepEqual(T.keepOnlyRanges(segments, "A", [{ start: 4.2, end: 5.8 }]), [{ clipId: "B", start: 2, end: 5 }]);
  assert.deepEqual(segments[0], { clipId: "A", start: 0, end: 4 });
});
