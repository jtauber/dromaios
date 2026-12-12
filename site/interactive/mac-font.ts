/** Classic one-bit FONT records. All returned byte offsets are relative to the payload. */
export function inspectMacFont(payload: Uint8Array) {
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const word = (at: number) => view.getUint16(at);
  const bitmap = 26;
  if (payload.length < bitmap) throw new RangeError("Incomplete FONT header.");
  const type = word(0), first = word(2), last = word(4);
  if (type !== 0x9000 && type !== 0xb000) throw new Error("Only classic one-bit FONT bitmaps are supported.");
  const fixed = type === 0xb000, maxAdvance = word(6), kernMax = view.getInt16(8);
  const height = word(14), ascent = word(18), rowBytes = 2 * word(24);
  const locations = bitmap + rowBytes * height;
  const metrics = 16 + 2 * word(16); // owTLoc counts words from its own address.
  const missing = last - first + 1;
  // The missing symbol has its own entries. Only the location table needs a final boundary.
  if (first > last || last > 255 || !height || !rowBytes || locations + 2 * (missing + 2) > metrics
      || metrics + 2 * (missing + 1) > payload.length) throw new RangeError("Invalid FONT dimensions or tables.");
  for (let i = 0; i <= missing; i++) {
    const at = locations + 2 * i, left = word(at), right = word(at + 2);
    if (left > right || right > rowBytes * 8) throw new RangeError("Invalid FONT image boundaries.");
  }

  function glyph(code: number) {
    if (!Number.isInteger(code) || code < 0 || code > 255) throw new RangeError("Choose a character byte.");
    const absent = code < first || code > last || word(metrics + 2 * (code - first)) === 0xffff;
    const index = absent ? missing : code - first;
    const location = locations + 2 * index, metric = metrics + 2 * index;
    const left = word(location), right = word(location + 2), width = right - left;
    if (word(metric) === 0xffff) throw new Error("No missing symbol in this FONT.");
    const bearing = kernMax + payload[metric]!, advance = fixed ? maxAdvance : payload[metric + 1]!;

    function rowStart(y: number) {
      if (!Number.isInteger(y) || y < 0 || y >= height) throw new RangeError("Row outside the FONT image.");
      return bitmap + y * rowBytes;
    }

    function row(y: number) {
      const start = rowStart(y);
      const offset = start + (left >> 3), end = width ? start + Math.ceil(right / 8) : offset;
      return { offset, bytes: payload.subarray(offset, end) };
    }

    function dot(x: number, y: number) {
      if (!Number.isInteger(x) || x < 0 || x >= width) throw new RangeError("Column outside the glyph.");
      const column = left + x;
      const address = rowStart(y) + (column >> 3), bit = 7 - (column & 7);
      return { address, bit, black: !!(payload[address]! & (1 << bit)) };
    }
    return { absent, location, metric, left, right, width, bearing, advance, row, dot };
  }
  /** Base metrics only. QuickDraw applies styles and spacing when measuring the run. */
  function advances(text: Uint8Array) {
    const widths = Array.from(text, code => glyph(code).advance);
    return { widths, total: widths.reduce((sum, width) => sum + width, 0) };
  }
  return { fixed, first, last, maxAdvance, height, ascent, rowBytes, bitmap, glyph, advances };
}
