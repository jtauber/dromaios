import type { Mac400kDisk } from "../../src/components/devices/mac-400k-disk.js";
import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import type { MacDrive } from "../../src/machines/68000/mac-128k/floppy.js";
import { hex } from "./hex.js";
import { compareReleasedBlock, liveMacBlock, type MacBlockWatches, type ReleasedBlock } from "./mac128k-blocks.js";
import type { MacBlockWatch } from "./mac128k-file-stops.js";
import { memoryLink } from "./memory-link.js";
import type { inspectMfs } from "./mfs.js";

type Volume = ReturnType<typeof inspectMfs>;
type Block = NonNullable<ReturnType<Volume["allocation"]>>;
const pageSize = 128;
const address = (n: number) => "$" + hex(n, 4);

function describeBlock({ owner, problem }: Block, size: number) {
  if (problem) return problem;
  if (!owner) return "Free";
  const { file, fork, offset, length } = owner;
  return `${file.name} · file ${file.number} · ${fork} +${address(offset)} · ${length} bytes · ${size - length} beyond EOF`;
}

function action(label: string, click: () => void) {
  const button = document.createElement("button");
  button.type = "button"; button.className = "lab-memory-link";
  button.textContent = label; button.onclick = click;
  return button;
}

export function createMacBlockView(root: HTMLDetailsElement, browseRam: (address: number) => void,
  watch: (point: MacBlockWatch) => void, browseDisk: (image: number) => void) {
  const at = <T extends HTMLElement>(name: string) => root.querySelector<T>(`[data-block-${name}]`)!;
  const fields = at<HTMLFieldSetElement>("fields"), number = at<HTMLInputElement>("number");
  const offset = at<HTMLInputElement>("offset"), source = at<HTMLSelectElement>("source");
  const prev = at<HTMLButtonElement>("prev"), next = at<HTMLButtonElement>("next");
  const arm = at<HTMLButtonElement>("watch"), owners = at<HTMLTableSectionElement>("owners");
  const dump = at("bytes"), info = at("info");
  let current: { drive: MacDrive; medium: Mac400kDisk; volume: Volume; board?: Mac128k; watches: MacBlockWatches } | undefined;
  let page: { disk: Block; used?: number; old?: ReleasedBlock } | undefined;
  let shownHit: MacBlockWatches["hit"];

  function row(title: string, ...content: (string | Node)[]) {
    const line = owners.insertRow(), label = document.createElement("th");
    label.scope = "row"; label.textContent = title; line.append(label);
    line.insertCell().append(...content);
  }
  function showBytes() {
    dump.replaceChildren(); info.replaceChildren();
    prev.disabled = next.disabled = true;
    if (!page) return;
    const { disk, used, old } = page;
    const onDisk = disk.bytes(), bytes = old && source.value === "release" ? old.bytes : onDisk;
    const start = /^[$]?[0-9a-f]+$/i.test(offset.value.trim()) ? parseInt(offset.value.trim().replace("$", ""), 16) : NaN;
    if (!(start >= 0 && start < bytes.length)) {
      info.textContent = `Choose an offset from $0000 to ${address(bytes.length - 1)}.`;
      return;
    }
    const end = Math.min(start + pageSize, bytes.length);
    prev.disabled = start === 0; next.disabled = end === bytes.length;
    prev.onclick = () => jump(Math.max(start - pageSize, 0));
    next.onclick = () => jump(end);
    info.append(`Image $${hex(disk.imageOffset + start, 5)} · sector ${disk.sector + Math.floor(start / 512)} +${address(start % 512)}`);
    if (old) {
      const key = (style: string, label: string) => {
        const sample = document.createElement("span"); sample.className = style; sample.textContent = label;
        info.append(" · ", sample);
      };
      key("mac-different", "Changed since release");
      if (used !== undefined && used < old.length) key("mac-survived", "Unchanged old fork bytes outside the file");
    }
    for (let pos = start; pos < end; pos += 16) {
      dump.append(address(pos) + "  ");
      let ascii = "";
      for (let i = pos; i < Math.min(pos + 16, end); i++) {
        const byte = bytes[i]!, span = document.createElement("span");
        const changed = old && old.bytes[i] !== onDisk[i];
        if (changed) span.className = "mac-different";
        else if (old && used !== undefined && i >= used && i < old.length) span.className = "mac-survived";
        else if (used !== undefined && i < used) span.className = "mac-used";
        span.textContent = hex(byte, 2);
        span.title = `${address(i)} · sector ${disk.sector + Math.floor(i / 512)} +${address(i % 512)}`
          + (changed ? ` · $${hex(old.bytes[i]!, 2)} → $${hex(onDisk[i]!, 2)}` : "");
        dump.append(span, " ");
        ascii += byte >= 32 && byte < 127 ? String.fromCharCode(byte) : ".";
      }
      dump.append(" ".repeat(1 + 3 * (16 - ascii.length)) + ascii + "\n");
    }
  }
  function jump(start: number) { offset.value = address(start); showBytes(); }

  function show() {
    page = undefined;
    owners.replaceChildren(); at("location").replaceChildren(); at("summary").replaceChildren();
    arm.disabled = true;
    const block = number.valueAsNumber, disk = current?.volume.allocation(block);
    at("controls").hidden = !disk;
    if (!current || !disk) {
      showBytes();
      if (current) info.textContent = `Choose a block from 2 to ${number.max}.`;
      return;
    }
    const { drive, medium, volume, board, watches } = current;
    const size = volume.blockSize, last = disk.sector + size / 512 - 1;
    const sectors = last === disk.sector ? `Sector ${last}` : `Sectors ${disk.sector}–${last}`;
    arm.disabled = false;
    arm.onclick = () => watch({ direction: "block", block, drive, volume: volume.name, created: volume.created });
    at("summary").textContent = ` ${block} · ${sectors}`;
    at("location").textContent = `${sectors} · image $${hex(disk.imageOffset, 5)} · ${size} bytes`;
    const live = board && liveMacBlock(board, drive, volume, block);
    const old = watches.released(medium, block);
    const active = live?.allocation ?? disk;
    const used = active.problem ? undefined : active.owner?.length ?? 0;
    const link = (at: number) => memoryLink(at, browseRam, "$" + hex(at, 6));
    const map = (n: number) => n === 0 ? "free" : n === 1 ? "end of chain" : `next ${n}`;
    row("On disk", describeBlock(disk, size), ...(disk.owner?.length
      ? [" · ", action("Open fork", () => browseDisk(disk.imageOffset))] : []));
    if (live) {
      row("File Manager", describeBlock(live.allocation, size), ...(live.record ? [" · record ", link(live.record)] : []));
      row("Map", `Disk ${map(disk.link)} · RAM ${map(live.allocation.link)} at `, link(live.map));
      if (live.buffered) row("Dirty cache", `Sector ${live.buffered.sector} in RAM `, link(live.buffered.buffer));
    } else row("Map", `Disk ${map(disk.link)} · live allocation unavailable`);
    if (old) {
      row("At release", `${old.file.name} · file ${old.file.number} · ${old.fork} +${address(old.offset)} · ${old.length} bytes`);
      const bytes = disk.bytes(), changed = bytes.reduce((n, b, i) => n + Number(b !== old.bytes[i]), 0);
      row("Disk bytes", `${changed} changed · ${size - changed} unchanged since release`);
      if (used !== undefined && old.length > used) {
        const match = compareReleasedBlock(old, bytes, used);
        row("Old fork", action(`${address(match.start)}–${address(old.length - 1)}`, () => jump(match.start)),
          ` · ${match.unchanged} of ${match.length} bytes unchanged`);
      }
    }
    source.disabled = !old;
    if (!old) source.value = "disk";
    page = { disk, used, old };
    showBytes();
  }
  function select(block: number, start = 0) {
    number.value = String(block); offset.value = address(start); source.value = "disk";
    root.open = true; show();
  }
  root.ontoggle = () => { if (root.open && !fields.disabled) show(); };
  number.oninput = () => { offset.value = "$0000"; source.value = "disk"; show(); };
  offset.oninput = showBytes; source.onchange = showBytes;
  return {
    button: (block: number, label: string, start = 0) => action(label, () => {
      select(block, start); root.scrollIntoView({ block: "nearest" });
    }),
    select,
    refresh(drive: MacDrive, medium: Mac400kDisk | undefined, volume: Volume | undefined, board: Mac128k | undefined,
      watches: MacBlockWatches, running: boolean) {
      fields.disabled = running || !medium || !volume;
      if (running) return;
      const switched = medium !== current?.medium || drive !== current?.drive;
      current = medium && volume ? { drive, medium, volume, board, watches } : undefined;
      if (current) {
        number.max = String(current.volume.blockCount + 1);
        const point = watches.hit?.drive === drive ? watches.hit : undefined;
        if (point && point !== shownHit) {
          shownHit = point;
          if (number.valueAsNumber !== point.block) select(point.block);
          else root.open = true;
        } else if (switched) {
          const selected = watches.watches({ drive, volume: current.volume.name, created: current.volume.created });
          number.value = String(selected[0]?.block ?? 2); offset.value = "$0000"; source.value = "disk";
        }
      }
      if (root.open || !current) show();
      else at("summary").textContent = "";
    },
  };
}
