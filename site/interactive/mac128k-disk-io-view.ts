import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import type { MacDrive } from "../../src/machines/68000/mac-128k/floppy.js";
import { decodeCaptured68000 } from "./68000-disassembly.js";
import { downloadImage } from "./disk-download.js";
import { hex } from "./hex.js";
import type { DiskCompletion, DiskRequest, MacDiskIO } from "./mac128k-disk-io.js";
import type { MacBlockWatches } from "./mac128k-blocks.js";
import { publishedFile, type MacCreation } from "./mac128k-file-creations.js";
import { previousOwner, type MacFileChange } from "./mac128k-file-changes.js";
import { inspectMfs } from "./mfs.js";
import { resultCode } from "./mac128k-file-manager.js";
import { macFileCache, type MacFileTransfer } from "./mac128k-file-transfers.js";
import { macFileLabel, type MacFileByte } from "./mac128k-file-stops.js";
import { macRamOffset, mountedMacDisk, ramLong } from "./mac128k-inspection.js";
import { inspectSectorWrite, type MacSectorWrite } from "./mac128k-sector-writes.js";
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

function watchedByte(file: MacFileTransfer, hit: MacFileTransfer["hits"][number]) {
  const range = file.ranges.find(r => hit.address >= r.address && hit.address < r.address + r.length)!;
  const cached = range.cached === undefined ? undefined : range.cached + hit.address - range.address;
  return { path: range.path, cached };
}

export function fileTransferText(file: MacFileTransfer) {
  const hit = file.hits[0];
  if (!hit) return;
  const { path, cached } = watchedByte(file, hit);
  const more = file.hits.length > 1 ? ` · ${file.hits.length - 1} more in Disk I/O` : "";
  const caller = `caller RAM ${address(hit.address)} = $${hex(hit.value, 2)}`;
  const route = cached === undefined ? caller : file.operation === "_Write"
    ? caller + " → cache " + address(cached) : address(cached) + " → " + caller;
  return `${macFileLabel(hit.point)} · ${path} · ${route} · ${file.operation} returned to ${address(file.returnPc)}${more}`;
}

export function creationText(trace: MacCreation) {
  const { watch, number, sample } = trace, event = trace.events.at(-1)!;
  const action = event.stage === "Sector" && sample
    ? `${sector(sample.image)} · image $${hex(sample.image, 5)} · RAM ${address(sample.source)}`
    : event.stage;
  return `Watch creation · ${watch.name} · file ${number} · ${action} at ${address(event.pc)}`;
}

export function blockText(hit: NonNullable<MacBlockWatches["hit"]>) {
  const detail = hit.action === "written" ? `sector ${hit.sector}`
    : `${hit.file.name} · file ${hit.file.number} · ${hit.fork}`;
  return `Block ${hit.block} ${hit.action} at ${address(hit.pc)} · ${hit.drive} · ${detail}`;
}

export function changeText(change: MacFileChange) {
  const { operation, pc, before, after, fork, file } = change;
  const detail = !before ? " · created" : fork ? ` · ${fork} · ${before[fork].length} → ${after![fork].length} bytes`
    : after ? ` → ${after.name}` : " · deleted";
  return `${operation} at ${address(pc)} · file ${file.number} · ${file.name}${detail}`;
}

function diskState(board: Mac128k, { file, before }: MacFileChange) {
  const medium = mountedMacDisk(board, file.drive);
  if (!medium) return "Disk unavailable";
  try {
    const volume = inspectMfs(medium.snapshot());
    if (volume.name !== file.volume || volume.created !== file.created) return "Different volume";
    const entry = volume.files.find(other => other.number === file.number) ?? volume.files.find(other => other.name === file.name);
    if (entry) return `File ${entry.number} · ${entry.name} · directory $${hex(entry.directoryOffset, 4)}`
      + ` · ${entry.data.length} data bytes · ${entry.resource.length} resource bytes`;
    if (!before) return `No entry for file ${file.number}`;
    const blocks = [...before.data.blocks, ...before.resource.blocks];
    const free = blocks.filter(volume.isFree);
    return `No entry for file ${file.number} · ${free.length} of ${blocks.length} former blocks free`;
  } catch { return "Disk metadata unavailable"; }
}

export function sectorWriteText({ request, field, pc }: MacSectorWrite) {
  const flush = request.flush ? " · _FlushVol at " + address(request.flush.call.caller) : "";
  return `${request.drive} write #${field.number} · sector ${field.sector} at ${address(pc)}${flush}`;
}

function sectorView(panel: HTMLElement, browse: (address: number) => void) {
  const choice = panel.querySelector("select")!, save = panel.querySelector("button")!;
  const body = panel.querySelector("tbody")!, row = rowWriter(body);
  let latest: MacSectorWrite | undefined;
  return (io: MacDiskIO, board?: Mac128k) => {
    const history = io.sectors.recent;
    panel.hidden = !board || !history.length;
    if (!board || !history.length) return;
    if (latest !== history[0]) {
      latest = history[0];
      choice.replaceChildren(...history.map((event, i) => new Option(sectorWriteText(event), String(i))));
    }
    const selected = () => history[choice.selectedIndex]!;
    const show = () => {
      const write = selected(), { request, field, buffer, pc } = write;
      const image = io.sectors.imageAfter(board, write);
      body.replaceChildren();
      save.disabled = !image;
      if (!image) return row("Image", "Disk or intervening writes unavailable.");
      const { role, changes, updates } = inspectSectorWrite(write, image);
      row("Sector", `${field.sector} · ${role} · image $${hex(field.sector * 512, 5)}`);
      row("Sony driver", `${address(pc)} · ${request.name} · RAM `, memoryLink(buffer, browse, address(buffer)));
      if (request.flush) {
        const { call, status } = request.flush;
        const state = status === undefined ? "in progress" : `returned to ${address(call.returnPc)} · D0 ${resultCode(status)}`;
        row("_FlushVol", `${address(call.caller)} · ${state}`);
      }
      const sample = changes.slice(0, 5).map(c => `$${hex(c.offset, 5)} · ${hex(c.before, 2)} → ${hex(c.after, 2)}`);
      row("Changed bytes", String(changes.length), sample.length ? " · " + sample.join(", ") : "", changes.length > 5 ? " …" : "");
      if (updates) row("MFS", updates.join(" · ") || "No change to the allocation links or free count.");
    };
    choice.onchange = show;
    save.onclick = () => {
      const write = selected(), { field, request } = write;
      const image = io.sectors.imageAfter(board, write);
      if (image) downloadImage(`${request.drive}-write-${field.number}-sector-${field.sector}.img`, image);
    };
    show();
  };
}

function changeView(panel: HTMLElement, browse: (address: number) => void) {
  const choice = panel.querySelector("select")!, body = panel.querySelector("tbody")!, row = rowWriter(body);
  const link = (at: number) => memoryLink(at, browse, address(at));
  let latest: MacFileChange | undefined;
  return (io: MacDiskIO, board?: Mac128k) => {
    const history = io.changes.recent;
    panel.hidden = !board || !history.length;
    if (!board || !history.length) return;
    if (latest !== history[0]) {
      latest = history[0];
      choice.replaceChildren(...history.map((event, i) => new Option(changeText(event), String(i))));
    }
    function show() {
      const change = history[choice.selectedIndex]!;
      const { file, before, after, write, fork } = change;
      body.replaceChildren();
      row("File", `${file.drive} · ${file.volume} / ${file.name} · file ${file.number}`);
      row("Caller", `${change.operation} at ${address(change.pc)} · parameters `, link(change.block), " · map ", link(change.map));
      if (write) row("Write", `${fork} +$${hex(write.offset, 4)} · ${write.count} bytes`);
      function describe(layout: typeof before) {
        return layout ? `${layout.name} · directory $${hex(layout.directory, 4)}` : "No entry";
      }
      row("Directory", describe(before), !after ? " → deleted" : describe(before) === describe(after) ? "" : " → " + describe(after));
      const prior = previousOwner(history, change);
      if (prior) row("Filename", `${after!.name} · file ${prior.file.number} → file ${file.number}`);
      for (const kind of ["data", "resource"] as const) {
        const format = (state: NonNullable<typeof before>) => `${state[kind].length} bytes · ${state[kind].blocks.join(" → ") || "no blocks"}`;
        const old = before?.[kind].blocks ?? [], next = after?.[kind].blocks ?? [];
        const released = old.filter(b => !next.includes(b)), added = next.filter(b => !old.includes(b));
        row(kind === "data" ? "Data" : "Resource", format(before ?? after!),
          before && after && format(before) !== format(after) ? " ⇒ " + format(after) : "",
          released.length ? " · freed " + released.join(", ") : "", added.length ? " · allocated " + added.join(", ") : "");
        if (prior?.operation === "_Delete") {
          for (const source of ["data", "resource"] as const) {
            const reused = prior.before[source].blocks.filter(b => next.includes(b));
            if (reused.length) row("Reused", `${reused.join(", ")} · file ${prior.file.number} ${source} → file ${file.number} ${kind}`);
          }
        }
      }
      row("Disk now", diskState(board!, change));
    }
    choice.onchange = show;
    show();
  };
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

function fileTransferView(panel: HTMLElement, browse: (address: number) => void, inspect: Inspect) {
  const choice = panel.querySelector("select")!, body = panel.querySelector("tbody")!;
  const row = rowWriter(body);
  const link = (at: number) => memoryLink(at, browse, address(at));
  type Item = MacFileTransfer | NonNullable<MacDiskIO["files"]["pending"]>;
  let latest: Item | undefined;
  function showCache(board: Mac128k, vcb: number) {
    const cache = macFileCache(board, vcb);
    if (!cache) return;
    const tag = cache.sector < 800 ? `sector ${cache.sector} · ${cache.dirty ? "dirty" : "clean"}` : "no sector";
    row("Cache now", "Tag ", link(cache.buffer - 2), ` · ${tag} · buffer `, link(cache.buffer));
  }
  function display(board: Mac128k, file: Item) {
    body.replaceChildren();
    if ("frame" in file) {
      const { file: fork, frame, reference, block, requested, buffer } = file;
      row("Pending", `${file.operation} at ${address(frame.call.caller)} · A0 `, link(block), ` · ref ${reference} · FCB `,
        link(fork.record), " · VCB ", link(fork.vcb));
      const target = macRamOffset(board, buffer, 1, false);
      row("Requested", `${requested} bytes ${file.operation === "_Write" ? "from" : "to"} `, target === undefined ? address(buffer) : link(target));
      const copy = file.copies.at(-1);
      if (copy) row("_BlockMove", `${address(copy.caller)} · ${copy.length} bytes · `, link(copy.source), " → ", link(copy.address));
      showCache(board, fork.vcb);
      return;
    }
    const { start, ranges, buffer, preview, count } = file;
    const writing = file.operation === "_Write";
    const mounted = mountedMacDisk(board, start.drive) === file.medium;
    const disk = (offset: number, image: number) => {
      const label = `+$${hex(offset, 4)} · image $${hex(image, 5)}`;
      if (file.provisional) return label + " · RAM allocation at return";
      return diskLink(inspect, mounted, start.drive, label, image, { ...start, offset });
    };
    row("File", `${start.drive} · ${start.volume} / ${start.name} · ${start.fork} fork`);
    for (const hit of file.hits) {
      const { path, cached } = watchedByte(file, hit);
      const caller = ["caller ", link(hit.address)];
      const route = cached === undefined ? caller : writing
        ? [...caller, " → cache ", link(cached)] : [link(cached), " → ", ...caller];
      row(writing ? "Watch Write" : "Watch Read", disk(hit.point.offset, hit.imageOffset),
        ` · ${path} `, ...route, ` · $${hex(hit.value, 2)}`);
    }
    row(file.operation, `${address(file.caller)} → ${address(file.returnPc)} · A0 `, link(file.block),
      ` · ref ${file.reference} · FCB `, link(file.record), " · VCB ", link(file.vcb));
    row("Returned", `${count} of ${file.requested} bytes ${writing ? "from" : "to"} `, link(buffer),
      ` · mark $${hex(start.offset + count, 4)} · ioResult ${resultCode(file.status)}`);
    const code = document.createElement("code");
    code.textContent = preview.map(value => hex(value, 2)).join(" ") + (count > preview.length ? " …" : "");
    row("At return", code);
    for (const range of ranges) {
      const { caller, cached } = range;
      const route = cached === undefined || caller === undefined ? [link(range.address)]
        : [`_BlockMove at ${address(caller)} · `, link(writing ? range.address : cached), " → ", link(writing ? cached : range.address)];
      row(range.path, `Sector ${range.sector} · `, disk(range.forkOffset, range.imageOffset),
        ` · ${range.length} bytes · `, ...route);
    }
    if (mounted) showCache(board, file.vcb);
  }
  return (board: Mac128k | undefined, { pending, recent }: MacDiskIO["files"]) => {
    panel.hidden = !board || (!pending && !recent.length);
    if (panel.hidden || !board) {
      choice.onchange = null;
      return;
    }
    const transfers = pending ? [pending, ...recent] : recent;
    const previous = latest === transfers[0] ? choice.selectedIndex : 0;
    latest = transfers[0];
    choice.replaceChildren(...transfers.map(r => new Option("frame" in r
      ? `Pending ${r.operation} · ${r.file.volume} · file ${r.file.number} · ${r.file.fork}`
      : `${r.operation} · ${r.start.name} · ${r.start.fork} +$${hex(r.start.offset, 4)} · ${r.count} bytes`)));
    choice.selectedIndex = Math.max(0, previous);
    choice.onchange = () => display(board, transfers[choice.selectedIndex]!);
    display(board, transfers[choice.selectedIndex]!);
  };
}

function cacheWriteView(table: HTMLTableElement, browse: (address: number) => void, inspect: Inspect) {
  const body = table.tBodies[0]!, row = rowWriter(body);
  const link = (at: number) => memoryLink(at, browse, address(at));
  function preview(bytes: readonly number[]) {
    const code = document.createElement("code");
    code.textContent = bytes.slice(0, 8).map(value => hex(value, 2)).join(" ") + (bytes.length > 8 ? " …" : "");
    return code;
  }
  return (io: MacDiskIO, board?: Mac128k, selected?: DiskCompletion) => {
    table.hidden = true;
    if (!board) return;
    const pending = io.cache.pending(board);
    const last = io.recent.find(done => done.flushed.length);
    const flush = pending.length ? undefined : selected?.flushed.length ? selected : last;
    const writes = flush?.flushed ?? pending;
    if (!writes.length) return;
    table.hidden = false;
    body.replaceChildren();
    for (const write of writes) {
      const { start, source, cache, imageOffset, bytes, previous } = write;
      const medium = mountedMacDisk(board, start.drive);
      const available = !!medium && (!flush || flush.request.medium === medium);
      const file = `${start.drive} · ${start.name} · ${start.fork} +$${hex(start.offset, 4)}`;
      const title = !flush ? "Dirty cache" : flush === last ? "Last flush" : "Selected flush";
      row(title, diskLink(inspect, available, start.drive, file, imageOffset, start),
        ` · ${sector(imageOffset)} · ${bytes.length} bytes`);
      row("Write path", `_Write at ${address(write.caller)} · `, link(source), " → ", link(cache),
        ` → image $${hex(imageOffset, 5)}`);
      row("At _Write", "Disk ", preview(previous), " · cache ", preview(bytes));
      if (available) row("Disk now", preview(medium.snapshot().slice(imageOffset, imageOffset + bytes.length)),
        flush ? ` · verified ${bytes.length} bytes at Sony completion` : " · awaiting Sony completion");
    }
  };
}

function creationView(panel: HTMLElement, browse: (address: number) => void, inspect: Inspect) {
  const body = panel.querySelector("tbody")!, row = rowWriter(body);
  const link = (at: number) => memoryLink(at, browse, address(at));
  return (io: MacDiskIO, board?: Mac128k) => {
    const trace = io.creations.latest;
    panel.hidden = !trace || !board;
    if (!trace || !board) return;
    body.replaceChildren();
    const { watch, number, cachedEntry, vcb, record, reference, allocation, sample, medium } = trace;
    const mounted = mountedMacDisk(board, watch.drive) === medium;
    const disk = mounted && publishedFile(trace, medium);
    row("Watching", `${watch.drive} · ${watch.volume} / ${watch.name} · ${watch.fork} +$${hex(watch.offset, 4)}`);
    row("Created", `File ${number} · directory $${hex(trace.directory, 4)}`,
      ...(cachedEntry ? [" · cached at ", link(cachedEntry)] : []));
    if (record) row("Opened", `Ref ${reference} · FCB `, link(record), " · VCB ", link(vcb));
    if (allocation) {
      row("Allocation", `${allocation.length} bytes · ${allocation.blocks.join(" → ") || "no blocks"} · map `, link(allocation.map));
    }
    if (sample) {
      const { source, image, bytes } = sample;
      const code = document.createElement("code");
      code.textContent = bytes.map(byte => hex(byte, 2)).join(" ");
      const path = `${sector(image)} +$${hex(image % 512, 3)} · image $${hex(image, 5)}`;
      row("Sector commit", link(source), " → ", disk && disk.verified
        ? diskLink(inspect, true, watch.drive, path, image, { ...watch, number }) : path, " · ", code);
    }
    if (disk) {
      let detail = `Directory $${hex(disk.directory, 4)} · ${disk.length} bytes`;
      if (sample) {
        if (disk.verified) detail += ` · ${sample.bytes.length} bytes verified`;
        else if (disk.length <= watch.offset) detail += " · selected offset beyond EOF";
        else detail += " · allocation or bytes differ";
      }
      row("On disk", detail);
    } else row("On disk", mounted ? "No matching directory entry yet" : "Original disk unavailable");
    row("History", trace.events.map(event => `${event.stage} ${address(event.pc)}`).join(" → "));
  };
}

export function macDiskIOView(panel: HTMLElement, names: readonly (string | null)[],
  browse: (address: number) => void, inspect: Inspect) {
  const status = panel.querySelector<HTMLElement>("[data-io-status]")!;
  const choice = panel.querySelector<HTMLSelectElement>("[data-io-request]")!;
  const table = panel.querySelector<HTMLTableElement>("[data-io-fields]")!, body = table.tBodies[0]!;
  const row = rowWriter(body);
  const showTransfers = fileTransferView(panel.querySelector<HTMLElement>("[data-file-transfers]")!, browse, inspect);
  const showCreation = creationView(panel.querySelector<HTMLElement>("[data-creation]")!, browse, inspect);
  const showChanges = changeView(panel.querySelector<HTMLElement>("[data-file-changes]")!, browse);
  const showSectors = sectorView(panel.querySelector<HTMLElement>("[data-sector-writes]")!, browse);
  const showCache = cacheWriteView(panel.querySelector<HTMLTableElement>("[data-cache-fields]")!, browse, inspect);
  let selected: DiskRequest | undefined, latest: DiskRequest | undefined;
  return (io: MacDiskIO, board: Mac128k | undefined, paused: boolean) => {
    if (panel.hidden) return;
    showSectors(io, paused ? board : undefined);
    showCreation(io, paused ? board : undefined);
    showChanges(io, paused ? board : undefined);
    showTransfers(paused ? board : undefined, io.files);
    if (!paused || !board) {
      showCache(io);
      table.hidden = choice.hidden = true;
      status.textContent = board ? "Pause to inspect disk requests." : "Load the Macintosh ROM to follow disk requests.";
      return;
    }
    const requests = [...io.pending, ...io.recent.map(entry => entry.request)];
    table.hidden = choice.hidden = !requests.length;
    if (!requests.length) {
      showCache(io, board);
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
      showCache(io, board, done);
      const { drive, medium, offset, call, file } = request;
      const mounted = mountedMacDisk(board, drive);
      body.replaceChildren();
      status.textContent = done ? "Completed by " + writer(done, names) : "Pending · The trap has returned. The driver is still working.";
      const position = `${sector(offset)} · image $${hex(offset, 5)}`;
      const available = !!medium && mounted === medium;
      row("Drive", drive + " · ", diskLink(inspect, available, drive, position, offset));
      if (request.flush) {
        const { call: flush, status } = request.flush;
        const result = status === undefined ? "in progress" : `returned to ${address(flush.returnPc)} · D0 ${resultCode(status)}`;
        row("_FlushVol", `${address(flush.caller)} · A0 `, link(flush.parameterBlock!), " · ", result);
      }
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
