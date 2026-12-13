/*
 * Pure timeline maths for the multi-clip sequence.
 * A "segment" is { clipId, start, end } in source-clip seconds; the sequence is the
 * segments played back to back. No DOM access here so it can be unit-tested in Node.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.TimelineMath = api;
})(typeof self !== "undefined" ? self : this, function () {
  function sequenceDuration(segments) {
    return segments.reduce((total, segment) => total + segment.end - segment.start, 0);
  }

  // Source time inside a clip -> position on the sequence, or null when that part was cut.
  function sourceToSequenceTime(segments, sourceTime, clipId) {
    let elapsed = 0;
    for (const segment of segments) {
      if (segment.clipId === clipId) {
        if (sourceTime >= segment.start && sourceTime < segment.end) return elapsed + sourceTime - segment.start;
        if (sourceTime === segment.end) return elapsed + segment.end - segment.start;
      }
      elapsed += segment.end - segment.start;
    }
    return null;
  }

  // Sequence position -> which clip and source time to show (clamped to the sequence).
  function sequenceToSourceTime(segments, sequenceTime) {
    if (!segments.length) return 0;
    let remaining = Math.max(0, Math.min(sequenceDuration(segments), sequenceTime));
    for (const segment of segments) {
      const length = segment.end - segment.start;
      if (remaining < length) return { clipId: segment.clipId, time: segment.start + remaining };
      remaining -= length;
    }
    const last = segments[segments.length - 1];
    return { clipId: last.clipId, time: last.end };
  }

  // Sequence range [start, end] -> the source ranges (one per overlapped segment) that cover it.
  function getClipRanges(segments, start, end) {
    let sequenceStart = 0;
    const ranges = [];
    segments.forEach((segment) => {
      const length = segment.end - segment.start;
      const overlapStart = Math.max(start, sequenceStart);
      const overlapEnd = Math.min(end, sequenceStart + length);
      if (overlapEnd > overlapStart) {
        ranges.push({
          clipId: segment.clipId,
          start: segment.start + overlapStart - sequenceStart,
          end: segment.start + overlapEnd - sequenceStart,
          sequenceStart: overlapStart,
          sequenceEnd: overlapEnd
        });
      }
      sequenceStart += length;
    });
    return ranges;
  }

  // Source range inside one clip -> the sequence range it occupies, or null when fully cut.
  function getSequenceRangeForSource(segments, clipId, start, end) {
    let sequenceTime = 0;
    let sequenceStart = null;
    let sequenceEnd = null;
    segments.forEach((segment) => {
      const length = segment.end - segment.start;
      if (segment.clipId === clipId) {
        const overlapStart = Math.max(start, segment.start);
        const overlapEnd = Math.min(end, segment.end);
        if (overlapEnd > overlapStart) {
          if (sequenceStart === null) sequenceStart = sequenceTime + overlapStart - segment.start;
          sequenceEnd = sequenceTime + overlapEnd - segment.start;
        }
      }
      sequenceTime += length;
    });
    return sequenceStart === null || sequenceEnd === null ? null : { start: sequenceStart, end: sequenceEnd };
  }

  // Sort ranges and merge any that overlap or touch, dropping empty or invalid ones.
  function mergeRanges(ranges) {
    const sorted = ranges
      .filter((range) => Number.isFinite(range.start) && Number.isFinite(range.end) && range.end > range.start)
      .map((range) => ({ start: range.start, end: range.end }))
      .sort((a, b) => a.start - b.start);
    const merged = [];
    sorted.forEach((range) => {
      const last = merged[merged.length - 1];
      if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
      else merged.push(range);
    });
    return merged;
  }

  // Keep only the given source ranges of one clip, in order; other clips' segments are untouched.
  // Parts of the clip that were already cut stay cut.
  function keepOnlyRanges(segments, clipId, ranges) {
    const keep = mergeRanges(ranges);
    const result = [];
    segments.forEach((segment) => {
      if (segment.clipId !== clipId) {
        result.push({ ...segment });
        return;
      }
      keep.forEach((range) => {
        const start = Math.max(segment.start, range.start);
        const end = Math.min(segment.end, range.end);
        if (end > start) result.push({ ...segment, start, end });
      });
    });
    return result;
  }

  return { sequenceDuration, sourceToSequenceTime, sequenceToSourceTime, getClipRanges, getSequenceRangeForSource, mergeRanges, keepOnlyRanges };
});
