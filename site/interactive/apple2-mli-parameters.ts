import type { MliCall } from "./apple2-mli.js";

// Command number → name and size of the parameter list including its count.
// See the ProDOS Technical Reference, chapter 4. Unknown calls show only the count.
export const mliServices: Readonly<Record<number, readonly [name: string, size: number]>> = {
  0x65: ["QUIT", 7],
  0x80: ["READ_BLOCK", 6], 0x81: ["WRITE_BLOCK", 6],
  0xc0: ["CREATE", 12], 0xc1: ["DESTROY", 3], 0xc2: ["RENAME", 5],
  0xc3: ["SET_FILE_INFO", 14], 0xc4: ["GET_FILE_INFO", 18],
  0xc5: ["ON_LINE", 4], 0xc6: ["SET_PREFIX", 3], 0xc7: ["GET_PREFIX", 3],
  0xc8: ["OPEN", 6], 0xc9: ["NEWLINE", 4],
  0xca: ["READ", 8], 0xcb: ["WRITE", 8], 0xcc: ["CLOSE", 2], 0xcd: ["FLUSH", 2],
  0xce: ["SET_MARK", 5], 0xcf: ["GET_MARK", 5],
  0xd0: ["SET_EOF", 5], 0xd1: ["GET_EOF", 5],
  0xd2: ["SET_BUF", 4], 0xd3: ["GET_BUF", 4],
};

export const word = (bytes: readonly number[], i: number) => bytes[i]! | bytes[i + 1]! << 8;
const position = (bytes: readonly number[]) => word(bytes, 2) | bytes[4]! << 16;

// Decode only fields belonging to the command. The inline pointer, parameter
// list and data buffers all belong to the guest and can be reused immediately.
export function mliFields(call: MliCall) {
  const { command: code, input, result } = call;
  if (!input.length) return {};
  const success = result && !result.error ? result.output : undefined;
  const transfer = code === 0xca || code === 0xcb;
  const block = code === 0x80 || code === 0x81;
  const path = code >= 0xc0 && code <= 0xc4 || code === 0xc6 || code === 0xc8;
  return {
    pathAddress: path ? word(input, 1) : undefined,
    newPathAddress: code === 0xc2 ? word(input, 3) : undefined,
    ref: code === 0xc8 ? success?.[5] : code >= 0xc9 && code <= 0xd3 ? input[1] : undefined,
    buffer: transfer || block || code === 0xc5 || code === 0xd2 ? word(input, 2) :
      code === 0xc8 ? word(input, 3) : code === 0xd3 && success ? word(success, 2) : undefined,
    block: block ? word(input, 4) : undefined,
    count: transfer ? word(input, 4) : undefined,
    actual: transfer && success ? word(success, 6) : undefined,
    position: code === 0xce || code === 0xd0 ? position(input) :
      (code === 0xcf || code === 0xd1) && success ? position(success) : undefined,
  };
}
