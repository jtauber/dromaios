import { xtDisketteSize } from "../../src/machines/8088/pc-xt/io.js";
import { xtFixedDiskSize, xtFixedDiskTracks, xtFixedDiskTrackSize } from "../../src/machines/8088/pc-xt/fixed-disk.js";
import { checkMachineSnapshot } from "../../src/machines/snapshot.js";
import type { XtProfile, XtSessionState } from "./xt-session.js";

// Keep the storage slot stable so earlier browser checkpoints remain discoverable.
export const xtCheckpointKey = "dromaios:ibm-xt:checkpoint:v1";

function pack(bytes: readonly number[]): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.slice(i, i + 8192));
  return btoa(binary);
}
function unpack(value: unknown, size: number, field = "memory"): number[] {
  if (typeof value !== "string" || value.length !== Math.ceil(size / 3) * 4) throw new Error(`Incorrect XT checkpoint ${field} size.`);
  const bytes = atob(value);
  if (bytes.length !== size) throw new Error(`Incomplete XT checkpoint ${field}.`);
  return Array.from(bytes, char => char.charCodeAt(0));
}

function identity(ega: boolean, fixed: boolean) {
  return "ibm-pc-xt" + (ega ? "-ega" : "") + (fixed ? "-fixed" : "");
}

/** Pack RAM, the selected display and both drives independently. */
export function encodeXtCheckpoint({ hardware, keyboard, diskName, fixedDiskName }: XtSessionState): string {
  const { io } = hardware;
  const video = "ega" in hardware
    ? { ega: { ...hardware.ega, planes: pack(hardware.ega.planes) } } : { video: pack(hardware.video) };
  const fixed = "fixedDisk" in io ? io.fixedDisk : undefined;
  const machine = identity("ega" in hardware, Boolean(fixed));
  return JSON.stringify({ version: 2, machine, keyboard, diskName, ...(fixed && { fixedDiskName }), hardware: {
    ...hardware, ram: pack(hardware.ram), ...video,
    io: { ...io, disketteImage: io.disketteImage && pack(io.disketteImage),
      ...(fixed && { fixedDisk: { ...fixed, tracks: fixed.tracks?.map(track => track && pack(track)) ?? null } }) },
  } });
}
export function decodeXtCheckpoint(text: string, profile: XtProfile = "cga"): XtSessionState {
  const ega = profile === "ega" || profile === "ega-fixed", fixed = profile === "fixed" || profile === "ega-fixed";
  const extra = (fixed ? Math.ceil(xtFixedDiskSize / 3) * 4 + 30_000 : 0) + (ega ? 350_000 : 0);
  if (text.length > 1_100_000 + xtDisketteSize / 3 * 4 + extra) throw new Error("XT checkpoint is too large.");
  const data = JSON.parse(text);
  const legacy = profile === "cga" && data?.version === 1;
  const machine = identity(ega, fixed);
  if (data?.machine !== machine || (!legacy && data.version !== 2)) {
    throw new Error("This checkpoint belongs to a different machine or version.");
  }
  checkMachineSnapshot(data, ["version", "machine", "hardware", "keyboard", ...(!legacy ? ["diskName"] : []), ...(fixed ? ["fixedDiskName"] : [])]);
  const hardware = { ...data.hardware, ram: unpack(data.hardware?.ram, 0xa0000), ...(ega
    ? { ega: { ...data.hardware?.ega, planes: unpack(data.hardware?.ega?.planes, 0x40000, "EGA planes") } }
    : { video: unpack(data.hardware?.video, 0x4000) }) };
  // The version-1 laboratory always had an empty drive. Its oldest board snapshots predate disketteImage.
  if (legacy) return { hardware, keyboard: data.keyboard, diskName: null };
  const disk = hardware.io?.disketteImage;
  if (disk !== null) hardware.io = { ...hardware.io, disketteImage: unpack(disk, xtDisketteSize, "disk") };
  if (fixed) {
    const drive = hardware.io.fixedDisk, tracks = drive?.tracks;
    if (tracks !== null) {
      if (!Array.isArray(tracks) || tracks.length !== xtFixedDiskTracks) throw new Error("Incorrect XT fixed disk geometry.");
      drive.tracks = tracks.map(track => track === null ? null : unpack(track, xtFixedDiskTrackSize, "fixed disk track"));
    }
  }
  return { hardware, keyboard: data.keyboard, diskName: data.diskName, ...(fixed && { fixedDiskName: data.fixedDiskName }) };
}
