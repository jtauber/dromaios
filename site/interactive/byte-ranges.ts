/** A byte at the exclusive end of either range is outside the intersection. */
export function intersectBytes(offset: number, length: number, otherOffset: number, otherLength: number) {
  const start = Math.max(offset, otherOffset), end = Math.min(offset + length, otherOffset + otherLength);
  if (start < end) return { offset: start, length: end - start };
}

/** Split at aligned unit boundaries and, optionally, at a change of mapping within a unit. */
export function* splitBytes(offset: number, length: number, unit: number, boundary = Infinity) {
  if (!Number.isSafeInteger(unit) || unit <= 0) throw new RangeError("Choose a positive byte unit.");
  const end = offset + length;
  while (offset < end) {
    const next = Math.min(end, offset + unit - offset % unit, boundary > offset ? boundary : Infinity);
    yield { offset, length: next - offset };
    offset = next;
  }
}
