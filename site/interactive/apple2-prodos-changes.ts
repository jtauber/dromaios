import type { ProdosBlock, ProdosCatalogue, ProdosFile } from "./prodos-catalogue.js";
import { hex } from "./6502-disassembly.js";

// A slot is a location, not a persistent file ID. Compare just one MLI
// operation at a time, keeping removal and reuse as separate changes.
type Entry = Pick<ProdosFile, "path" | "entryBlock" | "entryOffset" | "key" | "size">;
type Owner = null | "reserved" | { path: string; role: ProdosBlock["role"]; offset: number };
type Change<T> = { before: T; after: T };
interface Volume { volume: string; bitmap: number }
export interface ProdosLayout extends Volume { root?: number[]; entries: Entry[]; blocks: Owner[] }
export interface ProdosChanges extends Volume {
  entries: Change<Entry | null>[];
  blocks: (Change<Owner> & { block: number })[];
}

export type ProdosWatch = { phase: "filename"; path: string } | { phase: "block"; volume: string; block: number };

export function canChangeLayout(command: number) {
  // CREATE, DESTROY, RENAME, WRITE, CLOSE, FLUSH and SET_EOF.
  return [0xc0, 0xc1, 0xc2, 0xcb, 0xcc, 0xcd, 0xd0].includes(command);
}

/** Snapshot only published ownership. ProDOS may reserve a block in the
 * bitmap well before it publishes the file's new index or directory entry. */
export function prodosLayout(disk: ProdosCatalogue): ProdosLayout | undefined {
  if (disk.warnings.length || disk.files.some(f => disk.fileAtPath(f.path) !== f)) return;
  const entries = disk.files.map(({ path, entryBlock, entryOffset, key, size }) => ({ path, entryBlock, entryOffset, key, size }));
  const blocks = disk.free.map((free, block): Owner => {
    if (free) return null;
    const owner = disk.owners.get(block);
    if (!owner || "conflict" in owner) return "reserved";
    return { path: owner.file.path, role: owner.allocation.role, offset: owner.allocation.offset };
  });
  const layout = { volume: disk.path, bitmap: disk.bitmap, root: disk.root, entries, blocks };
  if (validProdosLayout(layout)) return layout;
}

const slot = (e: Entry) => e.entryBlock * 512 + e.entryOffset;
function sameOwner(a: Owner, b: Owner) {
  return a === b || typeof a === "object" && a !== null && typeof b === "object" && b !== null &&
    a.path === b.path && a.role === b.role && a.offset === b.offset;
}

export function prodosChanges(start: ProdosLayout, end: ProdosLayout): ProdosChanges | undefined {
  if (start.volume !== end.volume || start.bitmap !== end.bitmap) return;
  const changes: ProdosChanges = { volume: start.volume, bitmap: start.bitmap, entries: [], blocks: [] };
  const remaining = new Map(end.entries.map(entry => [slot(entry), entry]));
  for (const before of start.entries) {
    const after = remaining.get(slot(before)) ?? null;
    remaining.delete(slot(before));
    if (!after || before.path !== after.path || before.key !== after.key || before.size !== after.size) {
      changes.entries.push({ before, after });
    }
  }
  for (const after of remaining.values()) changes.entries.push({ before: null, after });
  start.blocks.forEach((before, block) => {
    const after = end.blocks[block]!;
    if (!sameOwner(before, after)) changes.blocks.push({ block, before, after });
  });
  if (changes.entries.length || changes.blocks.length) return changes;
}

export function describeEntry(entry: Entry | null) {
  return entry ? `${entry.path} · key ${entry.key} · ${entry.size} B` : "empty";
}

export function describeOwner(owner: Owner) {
  if (owner === null) return "free";
  if (owner === "reserved") return "reserved";
  return `${owner.path} · ${owner.role} +$${hex(owner.offset)}`;
}

export function matchProdosWatch(watch: ProdosWatch, changes: ProdosChanges) {
  if (watch.phase === "filename") {
    const entry = changes.entries.find(e => e.before?.path === watch.path || e.after?.path === watch.path);
    if (entry) return `Watch filename · ${describeEntry(entry.before)} → ${describeEntry(entry.after)}`;
  } else if (changes.volume === watch.volume) {
    const row = changes.blocks.find(b => b.block === watch.block);
    if (row) return `Watch block ${row.block} · ${describeOwner(row.before)} → ${describeOwner(row.after)}`;
  }
}

const validBlock = (n: number) => Number.isInteger(n) && n >= 0 && n < 280;
const validVolume = (name: string) => typeof name === "string" && /^\/[A-Z][A-Z0-9.]{0,14}$/.test(name);
export function validProdosWatch(watch: ProdosWatch) {
  if (watch.phase === "block") return validVolume(watch.volume) && validBlock(watch.block);
  return watch.phase === "filename" && typeof watch.path === "string" && watch.path.length <= 129 &&
    /^\/[A-Z][A-Z0-9.]{0,14}(?:\/[A-Z][A-Z0-9.]{0,14})+$/.test(watch.path);
}

function validPath(volume: string, path: string) {
  return typeof path === "string" && path.startsWith(volume + "/") && path.length <= 129 && /^[ -~]+$/.test(path);
}
function validEntry(volume: string, entry: Entry) {
  return !!entry && validPath(volume, entry.path) && validBlock(entry.entryBlock) && entry.entryBlock >= 2 &&
    Number.isInteger(entry.entryOffset) && entry.entryOffset >= 4 && entry.entryOffset <= 472 && (entry.entryOffset - 4) % 39 === 0 &&
    validBlock(entry.key) && entry.key >= 2 && Number.isInteger(entry.size) && entry.size >= 0 && entry.size <= 0xffffff;
}
function validOwner(volume: string, owner: Owner) {
  return owner === null || owner === "reserved" || !!owner && validPath(volume, owner.path) &&
    ["Index", "Master index", "Directory", "Data"].includes(owner.role) &&
    Number.isInteger(owner.offset) && owner.offset >= 0 && owner.offset <= 0xffffff && owner.offset % 512 === 0;
}
function validRows(state: Volume & { entries: unknown[]; blocks: unknown[] }) {
  return !!state && validVolume(state.volume) && validBlock(state.bitmap) && state.bitmap >= 3 &&
    Array.isArray(state.entries) && state.entries.length <= 280 && Array.isArray(state.blocks) && state.blocks.length <= 280;
}

export function validProdosLayout(state: ProdosLayout) {
  return validRows(state) && state.blocks.length === 280 &&
    (state.root === undefined || Array.isArray(state.root) && state.root[0] === 2 && state.root.length <= 280 &&
      new Set(state.root).size === state.root.length && state.root.every(b => validBlock(b) && b >= 2 && b !== state.bitmap)) &&
    state.entries.every(entry => validEntry(state.volume, entry)) &&
    new Set(state.entries.map(slot)).size === state.entries.length &&
    state.blocks.every(owner => validOwner(state.volume, owner));
}

export function validProdosChanges(state: ProdosChanges) {
  return validRows(state) && state.entries.every(change => change && (change.before || change.after) &&
    (change.before === null || validEntry(state.volume, change.before)) &&
    (change.after === null || validEntry(state.volume, change.after)) &&
    (!change.before || !change.after || slot(change.before) === slot(change.after))) &&
    state.blocks.every(change => change && validBlock(change.block) && validOwner(state.volume, change.before) &&
      validOwner(state.volume, change.after) && !sameOwner(change.before, change.after));
}
