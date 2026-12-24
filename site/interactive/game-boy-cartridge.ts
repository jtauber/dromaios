import { GameBoyImage, maximumCartridgeBytes, type DmgCartridge } from "../../src/machines/sm83/cartridge.js";
import type { StateStorage } from "./named-state-storage.js";
import { sha256 } from "./rom-file.js";
import { localMediaStorage } from "./rom-storage.js";

export interface GameBoyFile { readonly name: string; readonly image: GameBoyImage }

export function gameBoyFiles(storage: () => StateStorage) {
  return localMediaStorage<GameBoyFile>(storage, "dromaios:game-boy:rom:1", maximumCartridgeBytes, async file => {
    if (file.size < 0x8000 || file.size > maximumCartridgeBytes) throw new RangeError("Choose a 32 KiB–2 MiB cartridge.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length !== file.size) throw new Error("The cartridge size changed while reading.");
    return { name: file.name, image: await GameBoyImage.verify(bytes, sha256) };
  });
}

/** Raw .sav files have no ROM identity. Validate the entire file before replacing the running session. */
export async function readGameBoySave(file: { readonly size: number; arrayBuffer(): Promise<ArrayBuffer> }, image: GameBoyImage) {
  if (!image.battery) throw new Error("This cartridge has no battery.");
  if (file.size !== image.ramBytes) throw new RangeError(`This cartridge needs a ${image.ramBytes}-byte .sav file.`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length !== file.size) throw new Error("The save size changed while reading.");
  return bytes;
}

// The largest chip is 32 KiB. Store its bytes in physical order, independently
// of the selected file name, controller registers and named checkpoints.
function encode(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

function decode(text: string, size: number): Uint8Array {
  if (text.length !== Math.ceil(size / 3) * 4) throw new Error("Invalid battery size.");
  const bytes = Uint8Array.from(atob(text), character => character.charCodeAt(0));
  if (bytes.length !== size || encode(bytes) !== text) throw new Error("Invalid battery data.");
  return bytes;
}

export type BatterySource = "power" | "checkpoint" | "import";

export function gameBoyBatteries(storage: () => Pick<StateStorage, "getItem" | "setItem">) {
  // A full or disabled store must not erase the game on the next power cycle.
  const temporary = new Map<string, Uint8Array>();
  return function connect(cartridge: DmgCartridge, source: BatterySource = "power") {
    const restoring = source !== "power";
    const { image } = cartridge;
    if (!image?.battery) return;
    const key = "dromaios:game-boy:battery:1:" + image.sha256;
    let previous: string | null = null, status = "No save yet", detached = false;
    let revision = cartridge.revision;
    try {
      previous = storage().getItem(key);
      const local = temporary.get(key);
      const bytes = local ?? (previous === null ? undefined : decode(previous, image.ramBytes));
      if (bytes) status = local ? "Session only · export to keep" : "Loaded";
      if (restoring) {
        const restored = cartridge.batteryBytes();
        detached = restored.some((value, i) => value !== (bytes?.[i] ?? 0));
      } else if (bytes) cartridge.loadBattery(bytes);
    } catch {
      const local = temporary.get(key);
      if (local && !restoring) cartridge.loadBattery(local);
      status = previous === null ? "Session only · export to keep" : "Invalid local save · export to keep";
      detached = restoring;
    }

    function save() {
      const bytes = cartridge.batteryBytes();
      revision = cartridge.revision;
      detached = false;
      try {
        if (storage().getItem(key) !== previous) {
          status = "Save changed in another tab · export to keep";
          return;
        }
        if (previous !== null) decode(previous, bytes.length);
        const text = encode(bytes);
        storage().setItem(key, text);
        previous = text;
        temporary.delete(key);
        status = "Saved locally";
      } catch {
        temporary.set(key, bytes);
        status = "Session only · export to keep";
      }
    }
    const preview = source === "import" ? "Imported save" : "Checkpoint RAM";
    return {
      get status() { return detached ? preview + " · autosave off" : status; },
      get detached() { return detached; },
      flush() {
        if (!detached && revision !== cartridge.revision) save();
      },
      useSave() {
        if (detached) save();
      },
    };
  };
}
