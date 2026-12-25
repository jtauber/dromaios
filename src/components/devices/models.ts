import { deviceModels as generated } from "./generated/catalogue.ts";

const com1 = generated.ins8250.reads.map(offset => 0xf8 + offset);
const xtIo = {
  equipmentSwitches: true,
  module: "../machines/8088/pc-xt/io", size: 0x100,
  reads: [...generated.i8237a.reads, 0x20, 0x21, 0x40, 0x41, 0x42, 0x60, 0x61, 0x62, 0xf4, 0xf5, ...com1],
  writes: [...generated.i8237a.writes, 0x20, 0x21, 0x40, 0x41, 0x42, 0x43, 0x60, 0x61, 0x62, 0x63, 0x81, 0xa0, 0xf2, 0xf5, ...com1],
  output: false, selectors: [],
} as const;

/** Construction and wiring capabilities, independent of device execution. */
export const deviceModels = {
  "i8253": { name: "I8253", module: "devices/i8253", size: 4,
    reads: [0, 1, 2], writes: [0, 1, 2, 3], output: false, selectors: [] },
  "mac-board-via": { ...generated["mac-via"], name: "MacBoardVia", module: "../machines/68000/mac-128k/via" },
  "mac-floppy": { name: "MacFloppy", module: "../machines/68000/mac-128k/floppy", size: 32,
    reads: Array.from({ length: 32 }, (_, i) => i), writes: Array.from({ length: 32 }, (_, i) => i), output: false, selectors: [] },
  "xt-io": { ...xtIo, name: "XtIo" },
  "xt-fixed-io": { ...xtIo, name: "XtFixedIo", reads: [...xtIo.reads, 0xd0, 0xd1, 0xd2],
    writes: [...xtIo.writes, 0x82, 0xd0, 0xd1, 0xd2, 0xd3] },
  "ibm-ega": { name: "IbmEga", module: "devices/ibm-ega", size: 0x20000, separatePorts: true,
    reads: [0x3ba, 0x3c2, 0x3da, 0x3b5, 0x3d5],
    writes: [0x3b4, 0x3b5, 0x3c0, 0x3c1, 0x3c2, 0x3c4, 0x3c5, 0x3ce, 0x3cf, 0x3d4, 0x3d5],
    output: false, selectors: [] },
  "coco-pias": { name: "CocoPias", module: "../machines/6809/coco/pias", size: 0x40,
    reads: Array.from({ length: 0x40 }, (_, i) => i), writes: Array.from({ length: 0x40 }, (_, i) => i), output: false, selectors: [] },
  "coco-disk-controller": { name: "CocoDiskController", module: "../machines/6809/coco/disk-controller", size: 0x20,
    reads: Array.from({ length: 0x20 }, (_, i) => i), writes: Array.from({ length: 0x20 }, (_, i) => i), output: false, selectors: [] },
  "dmg-cartridge": { name: "DmgCartridge", module: "../machines/sm83/cartridge", size: 0xc000,
    reads: [], writes: [], output: false, imageInput: true, selectors: [] },
  "cgb-cartridge": { name: "GameBoyCartridge", module: "../machines/sm83/cartridge", size: 0xc000,
    reads: [], writes: [], output: false, imageInput: true, selectors: [] },
  "coco-cartridge": { name: "CocoCartridge", module: "../machines/6809/coco/cartridge", size: 0x4000,
    reads: Array.from({ length: 0x4000 }, (_, i) => i), writes: [], output: false, selectors: ["inserted", "empty"] },
  "byte-input": { name: "ByteInput", module: "devices/byte-input", size: 2, reads: [0, 1], writes: [], output: false, selectors: [] },
  "byte-output": { name: "ByteOutput", module: "devices/byte-output", size: 1, reads: [], writes: [0], output: true, selectors: [] },
  "apple2-disk-ii": { name: "Apple2DiskII", module: "devices/apple2-disk-ii", size: 0x200,
    cpuClocks: true,
    reads: [...Array.from({ length: 16 }, (_, i) => i), ...Array.from({ length: 256 }, (_, i) => 0x100 + i)],
    writes: Array.from({ length: 16 }, (_, i) => i), output: false, selectors: [] },
  ...generated,
} as const;

export type DeviceKind = keyof typeof deviceModels;
export function isDeviceKind(kind: string): kind is DeviceKind { return Object.hasOwn(deviceModels, kind); }
