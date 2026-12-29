import { hex } from "./apple2-explorer.js";
import { dos33LogicalSectors } from "../../src/components/devices/dos33-disk.js";
import { prodosPosition, prodosSector, type ProdosCatalogue, type ProdosFile } from "./prodos-catalogue.js";

export const fileKey = (file: ProdosFile) => `entry-${file.entryBlock}-${file.entryOffset}`;

export function prodosSummary(volume: ProdosCatalogue, file?: ProdosFile): string {
  if (!file) return `ProDOS ${volume.path} · ${volume.files.length} entries · ${volume.free.filter(Boolean).length} of ${volume.total} blocks free in bitmap ${volume.bitmap}.`
    + (volume.warnings.length ? ` ${volume.warnings.length} allocation or directory warnings. ${volume.warnings[0]}` : "");
  return `${file.path} · ${file.type} · aux $${hex(file.aux)} · access $${hex(file.access, 2)} · ${file.storage} · key ${file.key} · ${file.used} block${file.used === 1 ? "" : "s"} · ${file.size} bytes`
    + (file.warning ? `. ${file.warning}` : "");
}

export function prodosRows(volume: ProdosCatalogue, file?: ProdosFile, block?: number) {
  function pair(n: number, label: string, offset?: number) {
    return [0, 1].map(half => {
      const index = prodosSector(n, half), start = offset === undefined ? undefined : offset + half * 256;
      const range = start === undefined || !file ? "" : start >= file.size ? " · beyond EOF"
        : ` · $${hex(start)}–$${hex(Math.min(start + 255, file.size - 1))}`;
      return { key: String(index), index, label: `${label} ${n}${range}`,
        detail: `Block ${n}, ${half ? "second" : "first"} half · physical P${dos33LogicalSectors.indexOf(index % 16)} · bitmap: ${volume.free[n] ? "free" : "in use"}.` };
    });
  }
  if (block !== undefined) return pair(block, "Block");
  if (!file) return [...volume.root.flatMap(n => pair(n, "Directory")), ...pair(volume.bitmap, "Bitmap"), ...pair(0, "Boot"), ...pair(1, "Boot")];
  const entry = pair(file.entryBlock, "Entry").filter((_, half) =>
    (file.entryOffset >> 8) <= half && ((file.entryOffset + 38) >> 8) >= half);
  return [
    ...file.blocks.flatMap(({ block, role, offset }) => pair(block, role, role === "Data" ? offset : undefined)),
    ...entry,
  ];
}

/** Resolve in both directions. A transfer can include bytes after EOF. */
export function prodosSelection(volume: ProdosCatalogue, image: readonly number[], sector: number, byte: number) {
  const { block, offset } = prodosPosition(sector, byte);
  const parts = [`block ${block} +$${hex(offset, 3)}`];
  const owner = volume.owners.get(block);
  if (owner && "conflict" in owner) {
    parts.push(`shared by ${Array.from(owner.conflict, file => file.path).join(", ")}`);
    return { text: parts.join(" · "), file: undefined, offset: undefined, target: undefined };
  }
  const entry = volume.files.find(file => file.entryBlock === block && offset >= file.entryOffset && offset < file.entryOffset + 39);
  let target: number | undefined, fileOffset: number | undefined;
  if (entry) {
    parts.push(`${entry.path} directory entry +$${hex(offset - entry.entryOffset, 2)}`);
    target = entry.key;
  } else if (owner) {
    const { file, allocation } = owner;
    if (allocation.role === "Data") {
      const at = allocation.offset + offset;
      if (at < file.size) fileOffset = at;
      parts.push(at < file.size ? `${file.path} file offset $${hex(at, 2)}` : `${file.path} · beyond EOF (${file.size} bytes)`);
    } else {
      parts.push(`${file.path} · ${allocation.role}`);
      if (allocation.role !== "Directory") {
        target = image[prodosSector(block, 0) * 256 + byte]! + 256 * image[prodosSector(block, 1) * 256 + byte]!;
        const at = allocation.offset + byte * (allocation.role === "Index" ? 512 : 256 * 512);
        if (at >= file.size) { parts.push("unused pointer"); target = undefined; }
        else parts.push(`pointer ${byte} for $${hex(at)} → ${target ? "block " + target : "sparse (zeros)"}`);
      }
    }
  } else if (block === volume.bitmap && offset * 8 < volume.total) {
    const states = volume.free.slice(offset * 8, offset * 8 + 8);
    parts.push(`blocks ${offset * 8}–${offset * 8 + states.length - 1}: ${states.map(bit => bit ? "free" : "used").join(" ")}`);
  } else if (volume.root.includes(block)) parts.push(`${volume.path} directory`);
  return { text: parts.join(" · "), file: entry ?? owner?.file, offset: fileOffset,
    target: target && target < volume.total ? target : undefined };
}
