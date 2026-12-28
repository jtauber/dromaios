import { decodeGcr, fields, trackByte, validData, type D64Sector } from "../../src/machines/6502/commodore-1541/disk.js";

/** Angular byte indices wrap even inside a header or data field. */
export function inspectSector(bytes: Uint8Array, { track, sector }: D64Sector) {
  function block(field: "header" | "data", length: number) {
    const start = trackByte(track, sector, field);
    const encoded = Uint8Array.from({ length }, (_, i) => bytes[(start + i) % bytes.length]!);
    return { start, encoded, decoded: decodeGcr(encoded) };
  }
  const header = block("header", fields.headerGap - fields.header);
  const data = block("data", fields.gap - fields.data);
  const h = header.decoded;
  return { header, data,
    headerValid: !!h && h[0] === 8 && h[2] === sector && h[3] === track &&
      h.subarray(1, 6).reduce((a, b) => a ^ b, 0) === 0,
    dataValid: !!data.decoded && validData(data.decoded) };
}

/** A payload offset skips the GCR marker but includes the sector link. */
export function encodedOffset(payload: number) {
  return Math.floor((payload + 1) * 10 / 8);
}

export function codePair(encoded: Uint8Array, decodedOffset: number) {
  const first = decodedOffset * 10;
  const offset = first >> 3;
  const pair = encoded[offset]! << 8 | encoded[offset + 1]!;
  const shift = first & 7;
  const bits = pair >> (6 - shift);
  return { offset, shift, high: bits >> 5 & 31, low: bits & 31 };
}
