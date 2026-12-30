import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import type { MacDrive } from "../../src/machines/68000/mac-128k/floppy.js";
import { decodeCaptured68000 } from "./68000-disassembly.js";
import { hex } from "./hex.js";
import type { DiskCompletion, DiskRequest, MacDiskIO } from "./mac128k-disk-io.js";
import { resultCode } from "./mac128k-file-manager.js";
import { macFileCache, type MacFileRead } from "./mac128k-file-reads.js";
import { macFileLabel, type MacFileByte } from "./mac128k-file-stops.js";
import { macRamOffset, mountedMacDisk, ramLong } from "./mac128k-inspection.js";
import { memoryLink } from "./memory-link.js";

const address = (value: number) => "$" + hex(value, 6);
const sector = (offset: number) => "sector " + Math.floor(offset / 512);

function writer({ pc, instruction }: DiskCompletion, names: readonly (string | null)[]) {
  return address(pc) + (instruction ? " " + decodeCaptured68000(instruction, names).assembly : "");
}

export function diskCompletionText(done: DiskCompletion, names: readonly (string | null)[]): string {
  const { request, status, count, hits } = done;
  if (hits.length) {
    const first = hits[0]!, more = hits.length === 1 ? "" : ` · ${hits.length - 1} more in Disk I/O`;
    return `${macFileLabel(first.point)} · image $${hex(first.imageOffset, 5)} = $${hex(first.value, 2)}`
      + ` · driver RAM ${address(first.address)} · ${writer(done, names)}${more}`;
  }
  return `${request.name} · ${request.drive} ${sector(request.offset)} · ${count} bytes · ioResult ${resultCode(status)} · ${writer(done, names)}`;
}

function rowWriter(body: HTMLTableSectionElement) {
  return (title: string, ...content: (string | Node)[]) => {
    const line = body.insertRow(), label = document.createElement("th");
    label.scope = "row"; label.textContent = title; line.append(label);
    line.insertCell().append(...content);
  };
}

function watchedByte(read: MacFileRead, hit: MacFileRead["hits"][number]) {
  const range = read.ranges.find(r => hit.address >= r.address && hit.address < r.address + r.length)!;
  const source = range.source === undefined ? undefined : range.source + hit.address - range.address;
  return { path: range.path, source };
}

export function fileReadText(read: MacFileRead) {
  const hit = read.hits[0];
  if (!hit) return;
  const { path, source } = watchedByte(read, hit);
  const more = read.hits.length > 1 ? ` · ${read.hits.length - 1} more in Disk I/O` : "";
  return `${macFileLabel(hit.point)} · ${path}${source === undefined ? "" : " " + address(source)}`
    + ` → caller RAM ${address(hit.address)} = $${hex(hit.value, 2)} · _Read returned to ${address(read.returnPc)}${more}`;
}

type Inspect = (drive: MacDrive, offset: number, expected?: MacFileByte) => void;

function diskLink(inspect: Inspect, available: boolean, drive: MacDrive, label: string, offset: number, expected?: MacFileByte) {
  if (!available) return label + " · disk unavailable";
  const button = document.createElement("button");
  button.className = "lab-memory-link"; button.type = "button";
  button.textContent = label + " · Find in MFS";
  button.onclick = () => inspect(drive, offset, expected);
  return button;
}

function fileReadView(panel: HTMLElement, browse: (address: number) => void, inspect: Inspect) {
  const choice = panel.querySelector("select")!, body = panel.querySelector("tbody")!;
  const row = rowWriter(body);
  const link = (at: number) => memoryLink(at, browse, address(at));
  type Item = MacFileRead | NonNullable<MacDiskIO["reads"]["pending"]>;
  let latest: Item | undefined;
  function showCache(board: Mac128k, vcb: number) {
    const cache = macFileCache(board, vcb);
    if (!cache) return;
    const tag = cache.sector < 800 ? `sector ${cache.sector} · ${cache.dirty ? "dirty" : "clean"}` : "no sector";
    row("Cache now", "Tag ", link(cache.buffer - 2), ` · ${tag} · buffer `, link(cache.buffer));
  }
  function display(board: Mac128k, read: Item) {
    body.replaceChildren();
    if ("frame" in read) {
      const { file, frame, reference, block, requested, buffer } = read;
      row("Pending", `_Read at ${address(frame.call.caller)} · A0 `, link(block), ` · ref ${reference} · FCB `,
        link(file.record), " · VCB ", link(file.vcb));
      const target = macRamOffset(board, buffer, 1, false);
      row("Requested", `${requested} bytes to `, target === undefined ? address(buffer) : link(target));
      const copy = read.copies.at(-1);
      if (copy) row("_BlockMove", `${address(copy.caller)} · ${copy.length} bytes · `, link(copy.source), " → ", link(copy.address));
      showCache(board, file.vcb);
      return;
    }
    const { start, ranges, buffer, preview, count } = read;
    const mounted = mountedMacDisk(board, start.drive) === read.medium;
    const disk = (offset: number, image: number) => diskLink(inspect, mounted, start.drive,
      `+$${hex(offset, 4)} · image $${hex(image, 5)}`, image, { ...start, offset });
    row("File", `${start.drive} · ${start.volume} / ${start.name} · ${start.fork} fork`);
    for (const hit of read.hits) {
      const { path, source } = watchedByte(read, hit);
      row("Watch Read", disk(hit.point.offset, hit.imageOffset), ` = $${hex(hit.value, 2)} · ${path} `,
        source === undefined ? "" : link(source), " → caller ", link(hit.address));
    }
    row("_Read", `${address(read.caller)} → ${address(read.returnPc)} · A0 `, link(read.block),
      ` · ref ${read.reference} · FCB `, link(read.record), " · VCB ", link(read.vcb));
    row("Returned", `${count} of ${read.requested} bytes to `, link(buffer),
      ` · mark $${hex(start.offset + count, 4)} · ioResult ${resultCode(read.status)}`);
    const code = document.createElement("code");
    code.textContent = preview.map(value => hex(value, 2)).join(" ") + (count > preview.length ? " …" : "");
    row("At return", code);
    for (const range of ranges) {
      const { caller, source } = range;
      row(range.path, `Sector ${range.sector} · `, disk(range.forkOffset, range.imageOffset),
        ` · ${range.length} bytes · `, ...(source !== undefined && caller !== undefined
          ? [`_BlockMove at ${address(caller)} · `, link(source), " → "] : []), link(range.address));
    }
    if (mounted) showCache(board, read.vcb);
  }
  return (board: Mac128k | undefined, { pending, recent }: MacDiskIO["reads"]) => {
    panel.hidden = !board || (!pending && !recent.length);
    if (panel.hidden || !board) {
      choice.onchange = null;
      return;
    }
    const reads = pending ? [pending, ...recent] : recent;
    const previous = latest === reads[0] ? choice.selectedIndex : 0;
    latest = reads[0];
    choice.replaceChildren(...reads.map(r => new Option("frame" in r
      ? `Pending · ${r.file.volume} · file ${r.file.number} · ${r.file.fork}`
      : `${r.start.name} · ${r.start.fork} +$${hex(r.start.offset, 4)} · ${r.count} bytes`)));
    choice.selectedIndex = Math.max(0, previous);
    choice.onchange = () => display(board, reads[choice.selectedIndex]!);
    display(board, reads[choice.selectedIndex]!);
  };
}

export function macDiskIOView(panel: HTMLElement, names: readonly (string | null)[],
  browse: (address: number) => void, inspect: Inspect) {
  const status = panel.querySelector<HTMLElement>("[data-io-status]")!;
  const choice = panel.querySelector<HTMLSelectElement>("[data-io-request]")!;
  const table = panel.querySelector<HTMLTableElement>("[data-io-fields]")!, body = table.tBodies[0]!;
  const row = rowWriter(body);
  const showReads = fileReadView(panel.querySelector<HTMLElement>("[data-file-reads]")!, browse, inspect);
  let selected: DiskRequest | undefined, latest: DiskRequest | undefined;
  return (io: MacDiskIO, board: Mac128k | undefined, paused: boolean) => {
    if (panel.hidden) return;
    showReads(paused ? board : undefined, io.reads);
    if (!paused || !board) {
      table.hidden = choice.hidden = true;
      status.textContent = board ? "Pause to inspect disk requests." : "Load the Macintosh ROM to follow disk requests.";
      return;
    }
    const requests = [...io.pending, ...io.recent.map(entry => entry.request)];
    table.hidden = choice.hidden = !requests.length;
    if (!requests.length) {
      choice.onchange = null;
      selected = latest = undefined;
      body.replaceChildren();
      status.textContent = "Waiting for an asynchronous read or write to the Sony driver.";
      return;
    }
    const link = (pointer: number) => {
      const target = pointer ? macRamOffset(board, pointer, 1, false) : undefined;
      return target === undefined ? address(pointer) : memoryLink(target, browse, address(pointer));
    };
    const preview = (title: string, count: number, read: (i: number) => number) => {
      const code = document.createElement("code");
      code.textContent = Array.from({ length: Math.min(count, 32) }, (_, i) => hex(read(i), 2)).join(" ");
      if (count > 32) code.append(" …");
      row(title, code);
    };
    const ram = (title: string, { buffer, requested }: { buffer: number; requested: number }) => {
      const base = buffer ? macRamOffset(board, buffer, Math.min(32, requested), false) : undefined;
      if (base !== undefined && requested) preview(title, requested, i => board.ram.read(base + i));
    };
    const display = () => {
      const request = requests[choice.selectedIndex]!;
      selected = request;
      const done = io.recent.find(entry => entry.request === request);
      const { drive, medium, offset, call, file } = request;
      const mounted = mountedMacDisk(board, drive);
      body.replaceChildren();
      status.textContent = done ? "Completed by " + writer(done, names) : "Pending · The trap has returned. The driver is still working.";
      const position = `${sector(offset)} · image $${hex(offset, 5)}`;
      const available = !!medium && mounted === medium;
      row("Drive", drive + " · ", diskLink(inspect, available, drive, position, offset));
      for (const hit of done?.hits ?? []) {
        row("File stop", diskLink(inspect, available, drive, macFileLabel(hit.point), hit.imageOffset, hit.point),
          ` · image $${hex(hit.imageOffset, 5)} = $${hex(hit.value, 2)} · driver RAM `,
          memoryLink(hit.address, browse, address(hit.address)));
      }
      row("Request", request.name + " at " + address(call.caller & 0xffffff) + " · A0 ", link(call.pointer));
      row("ioResult", memoryLink(request.result, browse, resultCode(done?.status ?? 1)),
        " · ioCompletion ", request.callback ? link(request.callback) : "NIL");
      row("ioBuffer", link(request.buffer), " · ioActCount ",
        memoryLink(request.actual, browse, String(done?.count ?? ramLong(board, request.actual))),
        ` of ${request.requested} bytes`);
      if (file) row("Enclosing call", file.name + " at " + address(file.caller & 0xffffff) + " · A0 ", link(file.block),
        " · buffer ", link(file.buffer), ` · ${file.requested} bytes`);
      if (medium && mounted === medium && request.requested) {
        const image = medium.snapshot();
        if (offset < image.length) preview("Disk now", Math.min(request.requested, image.length - offset), i => image[offset + i]!);
      }
      ram("Driver RAM now", request);
      if (file) ram("Caller RAM now", file);
    };
    choice.replaceChildren(...requests.map(({ drive, name, offset }, i) =>
      new Option(`${i < io.pending.length ? "Pending" : "Completed"} · ${drive} · ${name} · ${sector(offset)}`)));
    const newest = io.completed?.request ?? requests[0];
    if (latest !== newest) selected = latest = newest;
    if (selected && requests.includes(selected)) choice.selectedIndex = requests.indexOf(selected);
    choice.onchange = display;
    display();
  };
}
