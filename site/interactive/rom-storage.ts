import type { readRomFile, RomFile } from "./rom-file.js";

type RomFileSource = Parameters<typeof readRomFile>[0];
interface RomStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function encodeMediaBytes(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

export function packLocalFile(name: string, bytes: Uint8Array): string {
  return JSON.stringify({ name, base64: encodeMediaBytes(bytes) });
}

/** Remember owned file bytes; every restoration goes through the same verified media reader. */
export function localMediaStorage<Media>(storage: () => RomStorage, key: string,
  maxBytes: number, read: (file: RomFileSource) => Promise<Media>) {
  const maxBase64 = Math.ceil(maxBytes / 3) * 4;
  return {
    // Prepare first; only the caller accepting this selection may replace the saved file.
    async prepare(file: RomFileSource) {
      let buffer: Promise<ArrayBuffer> | undefined;
      const arrayBuffer = () => buffer ??= file.arrayBuffer();
      const media = await read({ name: file.name, size: file.size, arrayBuffer });
      const bytes = new Uint8Array(await arrayBuffer());
      return { media, stored: packLocalFile(file.name, bytes) };
    },
    async restore(): Promise<Media | undefined> {
      const stored = storage().getItem(key);
      if (stored === null) return undefined;
      if (stored.length > maxBase64 + 8192) throw new Error("Saved file is too large.");
      const value: unknown = JSON.parse(stored);
      if (typeof value !== "object" || value === null || !("name" in value) || !("base64" in value)
        || typeof value.name !== "string" || value.name.length > 1024
        || typeof value.base64 !== "string" || value.base64.length > maxBase64) {
        throw new Error("Invalid saved file.");
      }
      const bytes = Uint8Array.from(atob(value.base64), character => character.charCodeAt(0));
      // Storage is untrusted: the caller rechecks the complete media identity.
      return read({ name: value.name, size: bytes.length, async arrayBuffer() { return bytes.buffer; } });
    },
    remember(stored: string): void {
      try { storage().setItem(key, stored); }
      catch (error) {
        // Avoid restoring an older selection after this save failed, where storage permits.
        try { storage().removeItem(key); } catch { /* Storage may be entirely unavailable. */ }
        throw error;
      }
    },
    forget(): void { storage().removeItem(key); },
  };
}

export function romFileStorage<Rom extends RomFile>(storage: () => RomStorage, key: string,
  maxBytes: number, read: (file: RomFileSource) => Promise<Rom>) {
  const files = localMediaStorage(storage, key, maxBytes, read);
  return { ...files, async prepare(file: RomFileSource) {
    const { media: rom, stored } = await files.prepare(file);
    return { rom, stored };
  } };
}
