import { checkMliState, type MliState } from "./apple2-mli.js";
import { checkBloadState, type BloadState } from "./dos33-bload.js";
import { checkStateName, namedStateStorage, type StateStorage } from "./named-state-storage.js";
import { createApple2Session } from "./apple2-session.js";
import type { Apple2SessionState } from "./apple2-session.js";
import type { Apple2Media } from "./apple2-media.js";
import type { RomImage } from "../../src/machines/rom-image.js";
import { checkMachineSnapshot } from "../../src/machines/snapshot.js";
import { Dos33Disk } from "../../src/components/devices/dos33-disk.js";
import { checkUnsigned } from "../../src/components/validation.js";
import { sha256 } from "./rom-file.js";
import { Apple2DiskSet, encodeApple2DiskSet, prepareApple2DiskSet } from "./apple2-disk-set.js";
import type { Apple2DiskSetSnapshot, SavedApple2DiskSet } from "./apple2-disk-set.js";

interface SavedExperiment<State = Apple2SessionState> {
  readonly machine: "apple2-plus";
  readonly name: string;
  readonly savedAt: string;
  readonly diskName: string | null;
  readonly flash: boolean;
  readonly state: State;
}

type BeforeGamePortState = Omit<Apple2SessionState, "hardware"> & {
  readonly hardware: Omit<Apple2SessionState["hardware"], "game">;
};
type BeforeRotationHardware = Omit<BeforeGamePortState["hardware"], "disk"> & {
  readonly disk: Omit<Apple2SessionState["hardware"]["disk"], "byteClocks" | "writeStart">;
};
type BeforeRotationState = Omit<Apple2SessionState, "hardware"> & { readonly hardware: BeforeRotationHardware };
type BeforeSpeakerState = Omit<Apple2SessionState, "hardware"> & {
  readonly hardware: Omit<BeforeRotationHardware, "speaker">;
};
type LegacySessionState = Omit<Apple2SessionState, "hardware"> & {
  readonly hardware: Omit<BeforeRotationHardware, "clock" | "speaker">;
};

type DiskIdentity = { readonly diskSha256: string | null };
type WithDisks = DiskIdentity & { readonly diskSet: SavedApple2DiskSet };
export interface Apple2DiskObservations { readonly mli?: MliState; readonly bload?: BloadState }
type CurrentState = SavedExperiment & WithDisks & Apple2DiskObservations & { readonly version: 7 };
export type Apple2SavedState = CurrentState
  | (SavedExperiment<BeforeGamePortState> & WithDisks & { readonly version: 6 })
  | (SavedExperiment<BeforeGamePortState> & DiskIdentity & { readonly version: 5 })
  | (SavedExperiment<BeforeRotationState> & DiskIdentity & { readonly version: 4 })
  | (SavedExperiment<BeforeSpeakerState> & DiskIdentity & { readonly version: 3 })
  | (SavedExperiment<LegacySessionState>
    & ({ readonly version: 1 } | { readonly version: 2; readonly diskSha256: string | null }));

export async function encodeApple2SavedState(experiment: SavedExperiment & Apple2DiskObservations & { readonly diskSet?: Apple2DiskSetSnapshot }): Promise<CurrentState> {
  const bytes = experiment.state.hardware.disk.media;
  const diskSha256 = bytes === null ? null : await sha256(Uint8Array.from(bytes));
  const diskSet = await encodeApple2DiskSet(experiment.diskSet ?? { mounted: bytes === null ? null : 0,
    disks: bytes === null ? [] : [{ name: experiment.diskName!, writable: experiment.state.hardware.disk.writable ?? false, bytes: null }] });
  return { ...experiment, version: 7, diskSha256, diskSet };
}

/** Metadata is checked on read; component validation and media verification happen before use. */
function decodeSavedState(text: string): Apple2SavedState {
  if (text.length > 4_000_000) throw new Error("Saved state is too large.");
  const value: unknown = JSON.parse(text);
  const version = (value as Partial<Apple2SavedState> | null)?.version;
  if (!Number.isInteger(version) || version === undefined || version < 1 || version > 7) throw new Error("This saved state uses a different machine version.");
  if (version < 6 && text.length > 1_000_000) throw new Error("Saved state is too large.");
  checkMachineSnapshot(value, ["version", "machine", "name", "savedAt", "diskName", "flash", "state", ...(version !== 1 ? ["diskSha256"] : []),
    ...(version >= 6 ? ["diskSet"] : []), ...(version === 7 ? ["mli", "bload"].filter(key => Object.hasOwn(value!, key)) : [])]);
  const saved = value as Apple2SavedState;
  if (saved.machine !== "apple2-plus") throw new Error("This saved state belongs to a different machine.");
  if ("mli" in saved) checkMliState(saved.mli!);
  if ("bload" in saved) checkBloadState(saved.bload!, saved.state.hardware.disk.media);
  checkStateName(saved.name);
  if (typeof saved.savedAt !== "string" || !Number.isFinite(Date.parse(saved.savedAt)) || typeof saved.flash !== "boolean"
    || saved.diskName !== null && (typeof saved.diskName !== "string" || !saved.diskName || saved.diskName.length > 1024)) {
    throw new Error("Invalid saved state details.");
  }
  if (saved.version !== 1 && (saved.diskName === null ? saved.diskSha256 !== null
    : typeof saved.diskSha256 !== "string" || !/^[0-9a-f]{64}$/.test(saved.diskSha256))) throw new Error("Invalid saved disk digest.");
  return saved;
}

export function apple2SavedStates(storage: () => StateStorage) {
  const entries = namedStateStorage(storage, "dromaios:apple2-saved-state:");
  return {
    names: entries.names,
    remove: entries.remove,
    read(name: string): Apple2SavedState {
      const saved = decodeSavedState(entries.read(name));
      if (saved.name !== name) throw new Error("Saved state name does not match its entry.");
      return saved;
    },
    save(saved: Apple2SavedState): void {
      const text = JSON.stringify(saved);
      decodeSavedState(text);
      entries.save(saved.name, text);
    },
  };
}

/** Verify stored media and construct independent hardware; the caller decides whether to install it. */
export async function prepareApple2SavedState(saved: Apple2SavedState, firmware: RomImage | null, media: Apple2Media) {
  // Recheck the envelope even for callers that did not obtain it through browser storage.
  decodeSavedState(JSON.stringify(saved));
  const session = createApple2Session();
  if (firmware !== null) session.installFirmware(firmware);
  if (saved.version === 7) session.restore(saved.state);
  else if (saved.version === 5 || saved.version === 6) {
    checkMachineSnapshot(saved.state, ["hardware", "input"]);
    checkMachineSnapshot(saved.state.hardware, Object.keys(session.machine.snapshot()).filter(field => field !== "game"));
    session.restore({ ...saved.state, hardware: { ...saved.state.hardware, game: session.machine.game.snapshot() } });
  } else {
    // Validate each old shape before supplying state that its version could not record.
    checkMachineSnapshot(saved.state, ["hardware", "input"]);
    checkMachineSnapshot(saved.state.hardware, Object.keys(session.machine.snapshot())
      .filter(field => field !== "game" && (saved.version === 4 || field !== "speaker") && (saved.version >= 3 || field !== "clock")));
    const disk = saved.state.hardware.disk;
    checkMachineSnapshot(disk, ["bootstrap", "media", "halfTrack", "phase", "position", "motor", "drive", "q6", "q7", "latch",
      ...(Object.hasOwn(disk, "writable") ? ["writable"] : []), ...(Object.hasOwn(disk, "shifted") ? ["shifted"] : [])]);
    checkUnsigned("Saved Disk II latch", disk.latch, 0xff);
    // Old writes advanced on each shift. Recover their field anchor; elapsed phase was never recorded.
    const length = disk.media === null ? 1 : new Dos33Disk(disk.media).trackLength(Math.floor(disk.halfTrack / 2));
    const writeStart = disk.shifted?.length ? (disk.position - disk.shifted.length + length) % length : undefined;
    session.restore({ ...saved.state, hardware: { ...saved.state.hardware,
      game: session.machine.game.snapshot(),
      speaker: saved.version === 4 ? saved.state.hardware.speaker : { level: false },
      clock: saved.version === 3 || saved.version === 4 ? saved.state.hardware.clock : { ticks: 0 },
      disk: { ...disk, byteClocks: 0, latch: disk.q7 ? disk.latch : 0, ...(writeStart === undefined ? {} : { writeStart }) },
    } });
  }
  const snapshot = session.machine.disk.snapshot();
  if (snapshot.bootstrap !== null && await sha256(Uint8Array.from(snapshot.bootstrap)) !== media.bootstrap.sha256) {
    throw new Error("Saved Disk II bootstrap does not match this machine.");
  }
  if (snapshot.media !== null) {
    if (saved.diskName === null) throw new Error("Saved disk has no name.");
    const expected = saved.version === 1 ? media.disk.sha256 : saved.diskSha256;
    if (await sha256(Uint8Array.from(snapshot.media)) !== expected) throw new Error("Saved disk bytes do not match their expected digest.");
  } else if (saved.diskName !== null) throw new Error("Saved disk is missing its media.");
  const mounted = session.machine.disk.medium;
  const diskSet = "diskSet" in saved ? await prepareApple2DiskSet(saved.diskSet, mounted, saved.diskName) : new Apple2DiskSet();
  if (!("diskSet" in saved) && mounted) diskSet.add([{ name: saved.diskName!, disk: mounted }]);
  return { session, diskName: saved.diskName, diskSet, flash: saved.flash };
}
