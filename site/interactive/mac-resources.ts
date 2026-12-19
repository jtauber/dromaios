import type { inspectMfs } from "./mfs.js";

export interface MacResourceKey {
  readonly type: string;
  readonly id: number;
}

/** A location within a named file's resource payload on the mounted MFS volume. */
export interface MacResourceLocation extends MacResourceKey {
  readonly file: string;
  readonly offset: number;
  readonly glyph?: number;
  /** Complete character bytes captured at a QuickDraw call, when available. */
  readonly text?: Uint8Array;
}

/** Classic Macintosh resource map. Offsets exposed to the inspector are relative to the logical fork. */
export interface MacResource {
  readonly name?: string;
  readonly referenceOffset: number;
  readonly payloadOffset: number;
  readonly payload: Uint8Array;
}
interface ResourceType<T> {
  readonly typeOffset: number;
  readonly resources: Map<number, T>;
}

function within(start: number, length: number, first: number, end: number, what: string): void {
  if (start < first || start + length > end) throw new RangeError(`Invalid resource fork ${what}.`);
}

export function inspectMacResources(fork: Uint8Array) {
  const view = new DataView(fork.buffer, fork.byteOffset, fork.byteLength);
  const long = (at: number) => view.getUint32(at);
  within(0, 16, 0, fork.length, "header");
  const data = long(0), map = long(4), dataSize = long(8), mapSize = long(12);
  within(data, dataSize, 16, fork.length, "data area");
  within(map, mapSize, 16, fork.length, "map");
  if (dataSize && data < map + mapSize && map < data + dataSize) throw new Error("Overlapping resource data and map.");
  return resourceMap(fork, map, mapSize, (ref, name): MacResource => {
    // The reference packs attributes above a 24-bit offset to the resource's length prefix.
    const prefix = data + (long(ref + 4) & 0xffffff);
    within(prefix, 4, data, data + dataSize, "length prefix");
    const size = long(prefix), payloadOffset = prefix + 4;
    within(payloadOffset, size, data, data + dataSize, "payload");
    return { name, referenceOffset: ref, payloadOffset, payload: fork.subarray(payloadOffset, payloadOffset + size) };
  });
}

/** The live map has the same type, ID and name lists as the fork, but no adjacent payloads. */
function resourceMap<T>(bytes: Uint8Array, map: number, mapSize: number, entry: (ref: number, name?: string) => T) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const word = (at: number) => view.getUint16(at);
  const count = (at: number) => (word(at) + 1) & 0xffff; // Stored as count minus one, including empty lists.
  within(map, 28, map, map + mapSize, "map header");
  const types = map + word(map + 24), names = map + word(map + 26);
  within(names, 0, map + 28, map + mapSize, "name list");
  within(types, 2, map + 28, names, "type list");
  const typeCount = count(types), references = types + 2 + typeCount * 8;
  within(types + 2, typeCount * 8, types + 2, names, "type entries");
  const result = new Map<string, ResourceType<T>>(), decoder = new TextDecoder("macintosh");
  let remainingReferences = Math.floor((names - references) / 12);
  for (let i = 0; i < typeCount; i++) {
    const at = types + 2 + 8 * i;
    const type = decoder.decode(bytes.subarray(at, at + 4));
    if (result.has(type)) throw new Error("Duplicate resource type.");
    const entries = types + word(at + 6), n = count(at + 4);
    within(entries, n * 12, references, names, "reference list");
    remainingReferences -= n;
    if (remainingReferences < 0) throw new Error("Too many references for the resource map.");
    const resources = new Map<number, T>();
    for (let j = 0; j < n; j++) {
      const ref = entries + j * 12, id = view.getInt16(ref);
      if (resources.has(id)) throw new Error("Duplicate ID within a resource type.");
      const nameOffset = word(ref + 2);
      let name: string | undefined;
      if (nameOffset !== 0xffff) {
        const start = names + nameOffset;
        within(start, 1, names, map + mapSize, "name length");
        const length = bytes[start]!;
        within(start + 1, length, names, map + mapSize, "name");
        name = decoder.decode(bytes.subarray(start + 1, start + 1 + length));
      }
      resources.set(id, entry(ref, name));
    }
    result.set(type, { typeOffset: at, resources });
  }
  return result;
}

export interface MacStack {
  readonly ram: { readonly size: number; read(address: number): number };
  readonly address: number;
}

function resourceMemory(ram: MacStack["ram"]) {
  function word(at: number): number {
    if (at % 2 || at < 0 || at + 2 > ram.size) throw new RangeError("Pointer is outside aligned Macintosh RAM.");
    return ram.read(at) * 256 + ram.read(at + 1);
  }
  const long = (at: number) => word(at) * 65536 + word(at + 2);
  const pointer = (at: number) => long(at) & 0xffffff;
  return { word, long, pointer };
}

/** A map in RAM can move or grow independently of the original resource fork. */
export function liveResourceMaps(ram: MacStack["ram"]) {
  const { word, long, pointer } = resourceMemory(ram);
  const maps = [], seen = new Set<number>();
  let handle = pointer(0x0a50), remaining = ram.size;
  while (handle && !seen.has(handle)) {
    seen.add(handle);
    const map = pointer(handle);
    if (!map) break;
    const length = long(map + 12);
    if (length < 28 || length > remaining || map + length > ram.size) throw new RangeError("Invalid live resource map.");
    remaining -= length;
    const bytes = Uint8Array.from({ length }, (_, i) => ram.read(map + i));
    const types = resourceMap(bytes, 0, length, ref => ({
      slot: map + ref + 8, handle: pointer(map + ref + 8),
    }));
    maps.push({ handle, ref: word(map + 20), types });
    handle = pointer(map + 16);
  }
  return maps;
}

/** Read the guest's System map at call time. A font can be named before its bitmap is loaded. */
export function systemFontNames(ram: MacStack["ram"]): ReadonlyMap<number, string | undefined> | undefined {
  const { word, long, pointer } = resourceMemory(ram);
  try {
    const handle = pointer(0x0a54); // SysMapHndl
    const map = handle && pointer(handle);
    if (!map || word(map + 20) !== word(0x0a58)) return;
    const length = long(map + 12);
    if (length < 28 || map + length > ram.size) return;
    const bytes = Uint8Array.from({ length }, (_, i) => ram.read(map + i));
    return resourceMap(bytes, 0, length, (_, name) => name).get("FONT")?.resources;
  } catch {
    // Startup and map changes can leave only part of the list readable.
    return;
  }
}

function stackHandle({ ram, address }: MacStack, capturedHandle?: number): number {
  const handle = capturedHandle ?? resourceMemory(ram).pointer(address);
  if (!handle) throw new Error("The stack result is a null handle.");
  return handle;
}

/** Match the open map and file control block, since different files can have the same type and ID. */
function openResource(ram: MacStack["ram"], volume: ReturnType<typeof inspectMfs>,
  key: MacResourceKey, match: { file: string } | { handle: number }) {
  const { word, long, pointer } = resourceMemory(ram);
  const table = pointer(0x034e), seen = new Set<number>();
  if (!table) return;
  let mapHandle = pointer(0x0a50); // TopMapHndl
  while (mapHandle && !seen.has(mapHandle)) {
    seen.add(mapHandle);
    const map = pointer(mapHandle);
    if (!map) return;
    mapHandle = pointer(map + 16);
    const ref = word(map + 20), fcb = table + ref;
    if (ref < 2 || ref + 12 > word(table)) continue;
    const number = long(fcb);
    const file = volume.files.find(entry => entry.number === number);
    if ("file" in match && file?.name !== match.file) continue;
    if (!file || !file.resource.length || file.resource.firstBlock !== word(fcb + 6) || file.resource.length !== long(fcb + 8)) continue;

    // The disk map gives the reference's position. Only the live copy contains the handle.
    const fork = volume.readFork(file.resource);
    const type = inspectMacResources(fork).get(key.type);
    const resource = type?.resources.get(key.id);
    if (!type || !resource) continue;
    const header = new DataView(fork.buffer, fork.byteOffset, fork.byteLength);
    const mapOffset = header.getUint32(4), reference = map + resource.referenceOffset - mapOffset;
    if (long(map + 4) === mapOffset && long(map + 12) === header.getUint32(12)
      && long(map + type.typeOffset - mapOffset) === header.getUint32(type.typeOffset)
      && word(reference) === (key.id & 0xffff)) {
      const handle = pointer(reference + 8);
      if (handle && (!("handle" in match) || match.handle === handle)) return { file, resource, handle };
    }
  }
}

export function locateStackResource(stack: MacStack, volume: ReturnType<typeof inspectMfs>,
  key: MacResourceKey, capturedHandle?: number): MacResourceLocation | undefined {
  const open = openResource(stack.ram, volume, key, { handle: stackHandle(stack, capturedHandle) });
  if (open) return { file: open.file.name, type: key.type, id: key.id, offset: 0 };
}

function compareHandle(ram: MacStack["ram"], handle: number, payload: Uint8Array) {
  const master = resourceMemory(ram).long(handle), start = master & 0xffffff;
  if (!start) throw new Error("The handle has no resident resource.");
  if (start + payload.length > ram.size) throw new RangeError("The resource would extend beyond Macintosh RAM.");
  const mismatch = payload.findIndex((byte, i) => byte !== ram.read(start + i));
  return { handle, master, start, mismatch };
}

/** Follow the live map even when the guest is no longer returning a handle on the stack. */
export function compareResidentResource(ram: MacStack["ram"], volume: ReturnType<typeof inspectMfs>,
  file: string, key: MacResourceKey) {
  const open = openResource(ram, volume, key, { file });
  if (open) return compareHandle(ram, open.handle, open.resource.payload);
}

/** Inspect the Pascal result slot and master pointer without reading the CPU bus or changing guest state. */
export function compareStackResource(stack: MacStack, payload: Uint8Array) {
  return compareHandle(stack.ram, stackHandle(stack), payload);
}
