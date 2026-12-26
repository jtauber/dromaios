import { RomImage } from "../../src/machines/rom-image.js";
import { romImages } from "../../src/machines/generated/6502/bbc-micro.js";
import type { BbcRoms } from "../../src/machines/6502/bbc-micro/runtime.js";
import { sha256 } from "./rom-file.js";
import { localMediaStorage } from "./rom-storage.js";

const slots = ["os", "basic", "dfs", "font"] as const;
type Slot = typeof slots[number];
interface Selection { readonly slot: Slot; readonly name: string; readonly bytes: Uint8Array }

/** Match by contents so three same-sized ROMs can be selected in one operation. */
export function bbcFirmware(storage: Parameters<typeof localMediaStorage>[0], fontHash: string) {
  const identities = { ...romImages, font: { size: 96 * 60, sha256: fontHash } };
  const selected = new Map<Slot, Selection>();
  const files = (key: string) => localMediaStorage(storage, "dromaios:bbc:rom:1:" + key, 16384, async file => {
    if (file.size !== identities.font.size && file.size !== romImages.os.size) {
      throw new Error(`${file.name} is not a 16 KiB ROM or 5,760-byte font.`);
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const digest = await sha256(bytes);
    const slot = slots.find(key => identities[key].sha256 === digest && identities[key].size === bytes.length);
    if (!slot) throw new Error(`${file.name} does not match this Model B profile.`);
    return { slot, bytes, name: file.name };
  });
  async function rom(slot: keyof BbcRoms) {
    const file = selected.get(slot);
    return file ? RomImage.verify(file.bytes, romImages[slot], sha256) : null;
  }
  return {
    get ready() { return selected.size === slots.length; },
    get font() { return selected.get("font")?.bytes; },
    get missing() { return slots.filter(key => !selected.has(key)); },
    name(slot: Slot) { return selected.get(slot)?.name; },
    async roms(): Promise<BbcRoms> {
      return { os: await rom("os"), basic: await rom("basic"), dfs: await rom("dfs") };
    },
    async load(input: readonly File[]) {
      if (input.length > slots.length) throw new Error("Choose just the three ROMs and the character generator.");
      const prepared = await Promise.all(input.map(file => files("selection").prepare(file)));
      if (new Set(prepared.map(entry => entry.media.slot)).size !== input.length) throw new Error("Duplicate ROM selection.");
      let remembered = true;
      for (const { media, stored } of prepared) {
        selected.set(media.slot, media);
        try { files(media.slot).remember(stored); } catch { remembered = false; }
      }
      return remembered;
    },
    async restore() {
      let failed = false;
      for (const slot of slots) {
        try {
          const saved = await files(slot).restore();
          if (saved?.slot === slot) selected.set(slot, saved);
          else if (saved) failed = true;
        } catch { failed = true; }
      }
      return !failed;
    },
    forget() {
      for (const slot of slots) files(slot).forget();
      selected.clear();
    },
  };
}
