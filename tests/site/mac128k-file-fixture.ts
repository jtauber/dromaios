import type { MacFileTrap } from "../../site/interactive/mac128k-file-manager.js";

// Expected fields for the memo workflow, independent of the Markdown reader.
const completion = { name: "ioCompletion", offset: 12, size: 4, representation: "code pointer" } as const;
const result = { name: "ioResult", offset: 16, size: 2, representation: "result word" } as const;
const name = { name: "ioNamePtr", offset: 18, size: 4, representation: "string pointer" } as const;
const volume = { name: "ioVRefNum", offset: 22, size: 2, representation: "signed word" } as const;
const ref = { name: "ioRefNum", offset: 24, size: 2, representation: "file reference" } as const;
const buffer = { name: "ioBuffer", offset: 32, size: 4, representation: "buffer pointer" } as const;
const requested = { name: "ioReqCount", offset: 36, size: 4, representation: "byte count" } as const;
const actual = { name: "ioActCount", offset: 40, size: 4, representation: "byte count" } as const;
const mode = { name: "ioPosMode", offset: 44, size: 2, representation: "position mode" } as const;
const position = { name: "ioPosOffset", offset: 46, size: 4, representation: "signed offset" } as const;
const transfer = [ref, buffer, requested, mode, position];

export const fileTraps: readonly MacFileTrap[] = [
  { opcode: 0xa000, name: "_Open", inputs: [name, volume], outputs: [result, ref] },
  { opcode: 0xa001, name: "_Close", inputs: [ref], outputs: [result] },
  { opcode: 0xa002, name: "_Read", inputs: transfer, outputs: [result, actual, position, buffer] },
  { opcode: 0xa402, name: "_Read (async)", inputs: [...transfer, volume, completion], outputs: [result, actual, position, buffer] },
  { opcode: 0xa003, name: "_Write", inputs: transfer, outputs: [result, actual, position] },
  { opcode: 0xa403, name: "_Write (async)", inputs: [...transfer, volume, completion], outputs: [result, actual, position] },
  { opcode: 0xa008, name: "_Create", inputs: [name, volume], outputs: [result] },
  { opcode: 0xa009, name: "_Delete", inputs: [name, volume], outputs: [result] },
  { opcode: 0xa00a, name: "_OpenRF", inputs: [name, volume], outputs: [result, ref] },
  { opcode: 0xa00b, name: "_Rename", inputs: [name, volume,
    { name: "ioNewName", offset: 28, size: 4, representation: "string pointer" }], outputs: [result] },
  { opcode: 0xa00f, name: "_MountVol", inputs: [volume], outputs: [result, volume] },
  { opcode: 0xa012, name: "_SetEOF", inputs: [ref, { name: "ioMisc", offset: 28, size: 4, representation: "byte count" }], outputs: [result] },
  { opcode: 0xa013, name: "_FlushVol", inputs: [name, volume], outputs: [result] },
];
