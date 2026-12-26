import { RomImage, type RomIdentity } from "../../src/machines/rom-image.js";
import { sha256 } from "./rom-file.js";
import { localMediaStorage } from "./rom-storage.js";

/** Identify sockets by contents. Check the entire selection before replacing any remembered files. */
export function firmwareSockets<Slot extends string>(storage: Parameters<typeof localMediaStorage>[0],
  machine: string, profile: string, identities: Record<Slot, RomIdentity>, optional: readonly NoInfer<Slot>[] = []) {
  const slots = Object.keys(identities) as Slot[];
  const required = slots.filter(key => !optional.includes(key));
  const maximum = Math.max(...slots.map(key => identities[key].size));
  const selected = new Map<Slot, { name: string; bytes: Uint8Array; slot: Slot }>();
  const files = (key: string) => localMediaStorage(storage, `dromaios:${machine}:rom:1:${key}`, maximum, async file => {
    const candidates = slots.filter(key => identities[key].size === file.size);
    if (!candidates.length) throw new Error(`${file.name} has the wrong size for this ${profile}.`);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const digest = await sha256(bytes);
    const slot = candidates.find(key => identities[key].sha256 === digest && identities[key].size === bytes.length);
    if (!slot) throw new Error(`${file.name} does not match this ${profile} profile.`);
    return { slot, bytes, name: file.name };
  });
  return {
    get ready() { return required.every(key => selected.has(key)); },
    get missing() { return required.filter(key => !selected.has(key)); },
    name(slot: Slot) { return selected.get(slot)?.name; },
    bytes(slot: Slot) { return selected.get(slot)?.bytes; },
    async rom(slot: Slot) {
      const file = selected.get(slot);
      return file ? RomImage.verify(file.bytes, identities[slot], sha256) : null;
    },
    async load(input: readonly File[]) {
      if (input.length > slots.length) throw new Error("Choose one file per socket.");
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
