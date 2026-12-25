import { GameBoyImage } from "../../src/machines/sm83/cartridge.js";
import { gameBoyFiles, readGameBoyFile, type GameBoyFile } from "./game-boy-cartridge.js";
import type { StateStorage } from "./named-state-storage.js";
import { sha256 } from "./rom-file.js";

type Player = 1 | 2;
type Source = Parameters<typeof readGameBoyFile>[0] | string;
interface Entry { name: string; title: string; size: number; compatibility?: GameBoyImage["compatibility"] }
export interface Catalogue {
  entries: Map<string, Entry>;
  slots: Partial<Record<Player, string>>;
}

// A transaction edits the latest catalogue, together with at most one ROM.
// Browsing the catalogue never needs to read the cartridge bodies.
export interface CartridgeStore {
  catalogue(): Promise<Catalogue>;
  read(digest: string): Promise<Uint8Array | undefined>;
  update(edit: (catalogue: Catalogue) => void, rom?: { digest: string; bytes?: Uint8Array }): Promise<void>;
}

export function gameBoyLibrary(store: CartridgeStore, legacy: () => StateStorage) {
  function remember(player: Player, { name, image }: GameBoyFile, bytes?: Uint8Array, shared?: string) {
    const digest = image.sha256;
    return store.update(({ entries, slots }) => {
      if (bytes) entries.set(digest, { name, title: image.title, size: image.rom.size, compatibility: image.compatibility });
      else if (!entries.has(digest)) throw new Error("This cartridge is no longer in the library.");
      if (shared && entries.has(shared)) slots[2] = shared;
      slots[player] = digest;
    }, bytes ? { digest, bytes } : undefined);
  }

  async function load(digest: string, catalogue: Catalogue) {
    const entry = catalogue.entries.get(digest);
    if (!entry || !/^[0-9a-f]{64}$/.test(digest)) throw new Error("Missing cartridge. Load its file again.");
    const bytes = await store.read(digest);
    if (!bytes) throw new Error("Missing cartridge. Load its file again.");
    const image = await GameBoyImage.verify(bytes, sha256, "cgb");
    if (image.sha256 !== digest) throw new Error("The stored cartridge has changed. Load its file again.");
    return { name: entry.name, image, bytes: undefined };
  }

  async function restore(player: Player): Promise<{ file?: GameBoyFile; warning?: string }> {
    let catalogue: Catalogue | undefined;
    try { catalogue = await store.catalogue(); }
    catch { /* Older browsers may still have the original single-file selection. */ }
    const digest = catalogue?.slots[player];
    if (catalogue && digest) return { file: await load(digest, catalogue) };

    const slot = gameBoyFiles(legacy, player);
    const stored = slot.current();
    const previous = await slot.restore();
    const file = previous && { name: previous.name, image: previous.image };
    if (previous) {
      // Only release the old storage after IndexedDB confirms the transaction.
      try {
        await remember(player, previous, previous.bytes);
        if (slot.current() === stored) slot.forget();
      } catch {
        return { file, warning: `P${player} · original file retained. Library migration incomplete.` };
      }
    }
    return { file, warning: catalogue ? undefined : "Library unavailable. New cartridges are session only." };
  }

  return {
    restore,
    async entries() {
      const { entries } = await store.catalogue();
      return [...entries].sort(([, a], [, b]) => a.name.localeCompare(b.name));
    },
    // Let the lab construct a new session before committing a selection.
    async prepare(source: Source) {
      const { name, image, bytes } = typeof source === "string"
        ? await load(source, await store.catalogue())
        : await readGameBoyFile(source);
      const file = { name, image };
      return { file, remember: (player: Player, shared?: string) => remember(player, file, bytes, shared) };
    },
    remove(digest: string) {
      return store.update(({ entries, slots }) => {
        if (!entries.delete(digest)) throw new Error("This cartridge is no longer in the library.");
        if (slots[1] === digest) delete slots[1];
        if (slots[2] === digest) delete slots[2];
      }, { digest });
    },
  };
}

export type GameBoyLibrary = ReturnType<typeof gameBoyLibrary>;
