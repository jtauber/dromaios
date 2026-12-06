/** A location within a named file's resource payload on the mounted MFS volume. */
export interface MacResourceLocation {
  readonly file: string;
  readonly type: string;
  readonly id: number;
  readonly offset: number;
}

/** Classic Macintosh resource map. Offsets exposed to the inspector are relative to the logical fork. */
export interface MacResource {
  readonly referenceOffset: number;
  readonly payloadOffset: number;
  readonly payload: Uint8Array;
}
interface ResourceType {
  readonly typeOffset: number;
  readonly resources: Map<number, MacResource>;
}

export function inspectMacResources(fork: Uint8Array): Map<string, ResourceType> {
  const view = new DataView(fork.buffer, fork.byteOffset, fork.byteLength);
  const word = (at: number) => view.getUint16(at);
  const long = (at: number) => view.getUint32(at);
  const count = (at: number) => (word(at) + 1) & 0xffff; // Stored as count minus one, including empty lists.
  function within(start: number, length: number, first: number, end: number, what: string): void {
    if (start < first || start + length > end) throw new RangeError(`Invalid resource fork ${what}.`);
  }

  within(0, 16, 0, fork.length, "header");
  const data = long(0), map = long(4), dataSize = long(8), mapSize = long(12);
  within(data, dataSize, 16, fork.length, "data area");
  within(map, mapSize, 16, fork.length, "map");
  if (dataSize && data < map + mapSize && map < data + dataSize) throw new Error("Overlapping resource data and map.");
  within(map, 28, map, map + mapSize, "map header");
  const types = map + word(map + 24), names = map + word(map + 26);
  within(names, 0, map + 28, map + mapSize, "name list");
  within(types, 2, map + 28, names, "type list");
  const typeCount = count(types), references = types + 2 + typeCount * 8;
  within(types + 2, typeCount * 8, types + 2, names, "type entries");
  const result = new Map<string, ResourceType>(), decoder = new TextDecoder("macintosh");
  let remainingReferences = Math.floor((names - references) / 12);
  for (let i = 0; i < typeCount; i++) {
    const at = types + 2 + 8 * i;
    const type = decoder.decode(fork.subarray(at, at + 4));
    if (result.has(type)) throw new Error("Duplicate resource type.");
    const entries = types + word(at + 6), n = count(at + 4);
    within(entries, n * 12, references, names, "reference list");
    remainingReferences -= n;
    if (remainingReferences < 0) throw new Error("Too many references for the resource map.");
    const resources = new Map<number, MacResource>();
    for (let j = 0; j < n; j++) {
      const ref = entries + j * 12, id = view.getInt16(ref);
      if (resources.has(id)) throw new Error("Duplicate ID within a resource type.");
      // The reference packs attributes above a 24-bit offset to the resource's length prefix.
      const prefix = data + (long(ref + 4) & 0xffffff);
      within(prefix, 4, data, data + dataSize, "length prefix");
      const size = long(prefix), payloadOffset = prefix + 4;
      within(payloadOffset, size, data, data + dataSize, "payload");
      resources.set(id, { referenceOffset: ref, payloadOffset, payload: fork.subarray(payloadOffset, payloadOffset + size) });
    }
    result.set(type, { typeOffset: at, resources });
  }
  return result;
}

export interface MacStack {
  readonly ram: { readonly size: number; read(address: number): number };
  readonly address: number;
}

/** Inspect the Pascal result slot and master pointer without reading the CPU bus or changing guest state. */
export function compareStackResource({ ram, address }: MacStack, payload: Uint8Array) {
  function pointer(at: number): number {
    if (at % 2 || at < 0 || at + 4 > ram.size) throw new RangeError("Pointer is outside aligned Macintosh RAM.");
    return ram.read(at) * 0x1000000 + ram.read(at + 1) * 0x10000 + ram.read(at + 2) * 0x100 + ram.read(at + 3);
  }
  const handle = pointer(address) & 0xffffff;
  if (!handle) throw new Error("The stack result is a null handle.");
  const master = pointer(handle), start = master & 0xffffff;
  if (!start) throw new Error("The handle has no resident resource.");
  if (start + payload.length > ram.size) throw new RangeError("The resource would extend beyond Macintosh RAM.");
  const mismatch = payload.findIndex((byte, i) => byte !== ram.read(start + i));
  return { handle, master, start, mismatch };
}
