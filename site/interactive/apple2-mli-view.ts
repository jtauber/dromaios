import { hex } from "./6502-disassembly.js";
import { createEventStopList } from "./event-stop-list.js";
import { decodeMliStops, describeMliStop, mliDescription, mliFields, mliServices,
  type MliCall, type MliStop } from "./apple2-mli.js";
import type { Apple2DiskTrace } from "./apple2-disk-trace.js";
import { describeDifferences, describeWrite, writeRoles, type ProdosWrite } from "./apple2-prodos-writes.js";
import type { createApple2Session } from "./apple2-session.js";
import { apple2Directory } from "./apple2-file-stops.js";
import { prodosImageByte, prodosPosition, prodosSector } from "./prodos-catalogue.js";
import { sectorLabel } from "./dos33-catalogue.js";
import { describeProdosDelivery, describeProdosFill } from "./apple2-prodos-read.js";
import { describeEntry, describeOwner, validProdosWatch, type ProdosChanges, type ProdosWatch } from "./apple2-prodos-changes.js";
import { prodosBufferAddress, prodosCacheSource, prodosDiskSample, prodosOpenFile, prodosTransferRanges,
  type ProdosAllocation } from "./apple2-prodos-transfer.js";
import { softwareDiskLocation } from "./apple2-software-walkthrough.js";

const dump = (bytes: readonly number[]) => bytes.map(byte => hex(byte, 2)).join(" ");
const span = (offset: number, length: number) => `+$${hex(offset)}${length > 1 ? `–$${hex(offset + length - 1)}` : ""}`;
const sample = (bytes: readonly number[], length: number) => dump(bytes) + (length > bytes.length ? " …" : "");

function atReturn(allocation: ProdosAllocation) {
  const { storage, key, size, open, ranges, cache } = allocation;
  const lines = [`Directory at MLI return · ${storage} · key ${key} · EOF ${size}`];
  if (open) lines.push(`Open then · ${open.index ? "Sapling" : "Seedling"} · key ${open.key} · mark $${hex(open.mark)} · EOF ${open.eof}`);
  const { previous, fill, zeroed } = cache ?? {};
  if (fill) {
    const from = previous ? `block ${previous.block} → ` : "";
    lines.push(`Buffer $${hex(fill.buffer)} · ${from}block ${fill.block} · ${describeProdosFill(fill)}`);
    for (const half of [0, 1]) {
      lines.push(`  ${sectorLabel(prodosSector(fill.block, half))} → $${hex(fill.buffer + half * 256)}`);
    }
  } else if (previous) {
    const state = zeroed ? "→ sparse zeros" : `from ${describeProdosFill(previous)}`;
    lines.push(`Buffer $${hex(previous.buffer)} · block ${previous.block} ${state}`);
  }
  for (const range of ranges) {
    const { offset, length, address, block, disk, pending, sparse, buffer, delivery } = range;
    const label = `${span(offset, length)} · RAM $${hex(address)}`;
    if (disk) {
      lines.push(`${label} · Block ${block}${pending ? " (pending)" : ""} · disk ${sample(disk, length)}`);
      if (buffer) lines.push(`  Buffer $${hex(buffer.address)} · ${sample(buffer.bytes, length)}`);
    } else lines.push(`${label} · ${sparse ? "Zero pointer" : "Allocation unknown"}`);
    if (delivery) {
      const source = prodosCacheSource(allocation, range);
      let text = describeProdosDelivery(delivery, address);
      if (source) {
        const first = (offset >> 8) & 1, last = ((offset + length - 1) >> 8) & 1;
        text += ` · ${describeProdosFill(source)} · ${sectorLabel(prodosSector(source.block, first))}`;
        if (last !== first) text += ` and ${sectorLabel(prodosSector(source.block, last))}`;
      }
      lines.push(`  ${text}`);
    }
  }
  return lines.join("\n");
}

function button(root: HTMLElement, label: string, action: () => void) {
  const control = document.createElement("button");
  control.type = "button"; control.textContent = label; control.onclick = action;
  root.append(control);
}

export function createApple2MliView(root: HTMLElement, trace: Apple2DiskTrace, machine: () => ReturnType<typeof createApple2Session>["machine"],
  browse: (tool: "memory" | "code", address: number) => void, browseDisk: (address: number) => void,
  browseWrite: (write: ProdosWrite) => void) {
  const { mli } = trace;
  const element = <T extends HTMLElement>(name: string) => root.querySelector<T>(`[data-mli-${name}]`)!;
  const phase = element<HTMLSelectElement>("phase"), service = element<HTMLSelectElement>("service");
  const name = element<HTMLInputElement>("name"), history = element<HTMLSelectElement>("history");
  const detail = element("detail"), links = element("links"), files = element("files");
  const stops = createEventStopList<MliStop>(element("stops"), {
    storageKey: "dromaios:apple2:mli-stops:1", key: describeMliStop, describe: describeMliStop,
    values: () => mli.points, set: mli.setPoints, decode: decodeMliStops,
  });
  for (const [command, [label]] of Object.entries(mliServices)) service.add(new Option(`${label} $${hex(Number(command), 2)}`, command));
  const role = element<HTMLSelectElement>("role");
  for (const label of writeRoles) role.add(new Option(label));
  phase.onchange = () => { element("write-options").hidden = phase.value !== "write"; };
  element("stop").onsubmit = event => {
    event.preventDefault();
    const filter = { command: service.value ? Number(service.value) : undefined, path: name.value.toUpperCase() || undefined };
    if (phase.value === "write") {
      stops.add({ phase: "write", ...filter, role: writeRoles.find(r => r === role.value),
        changedOnly: element<HTMLInputElement>("changed").checked });
    } else stops.add({ phase: phase.value as "call" | "return" | "error", ...filter });
  };

  const preferences = element<HTMLDetailsElement>("stops");
  const message = preferences.querySelector<HTMLElement>("[data-event-status]")!;
  function watch(point: ProdosWatch) {
    preferences.open = true;
    if (validProdosWatch(point)) stops.add(point);
    else message.textContent = "Enter a full ProDOS path such as /PRODOS.2.4.3/RANDOM.DATA or a block from 0 to 279.";
    preferences.scrollIntoView({ block: "nearest" });
  }
  element("watch-name").onsubmit = event => {
    event.preventDefault();
    watch({ phase: "filename", path: element<HTMLInputElement>("path").value.trim().toUpperCase() });
  };
  element("watch-block").onsubmit = event => {
    event.preventDefault();
    const image = machine().disk.inspectMedium()?.snapshot();
    const volume = image && apple2Directory(image).volume;
    if (!volume) { message.textContent = "Mount a ProDOS volume first."; return; }
    watch({ phase: "block", volume: volume.path, block: element<HTMLInputElement>("block").valueAsNumber });
  };

  const changes = element("changes");
  const writes = element("writes");
  function showWrites(call: MliCall) {
    if (!call.writes?.length) return;
    writes.append("Committed sectors · newest first");
    for (const write of [...call.writes].reverse()) {
      const { buffer, index, number, role } = write;
      const offset = write.sample[0]?.offset ?? 0;
      const row = document.createElement("div"), controls = document.createElement("div");
      row.append(describeWrite(write), document.createElement("br"), describeDifferences(write), controls);
      controls.className = "basic-controls";
      if (trace.writes.some(w => w.prodos === write)) button(controls, "Captured sector", () => browseWrite(write));
      button(controls, "Disk now", () => browseDisk(index * 256 + offset));
      const { language } = machine();
      if (buffer < 0xc000 || language.ramRead() && !language.bank2()) {
        button(controls, `Buffer $${hex(buffer + offset)}`, () => browse("memory", buffer + offset));
      }
      button(controls, "Stop on this write", () => {
        stops.add({ phase: "write", command: call.command, path: call.path || undefined, number, index, role });
        preferences.open = true;
        preferences.scrollIntoView({ block: "nearest" });
      });
      writes.append(row);
    }
  }

  function showChanges({ volume, bitmap, entries, blocks }: ProdosChanges) {
    changes.append("Changes at MLI return");
    for (const { before, after } of entries) {
      const { entryBlock, entryOffset } = (before ?? after)!;
      const row = document.createElement("div");
      row.className = "basic-controls";
      button(row, `Slot ${entryBlock} +$${hex(entryOffset, 3)}`, () => browseDisk(prodosImageByte(entryBlock, entryOffset)));
      row.append(`${describeEntry(before)} → ${describeEntry(after)}`);
      for (const path of new Set([before?.path, after?.path])) {
        if (path) button(row, `Watch ${path}`, () => watch({ phase: "filename", path }));
      }
      changes.append(row);
    }
    for (const { block, before, after } of blocks) {
      const row = document.createElement("div");
      row.className = "basic-controls";
      button(row, `Block ${block}`, () => browseDisk(prodosImageByte(block, 0)));
      row.append(`${describeOwner(before)} → ${describeOwner(after)}`);
      button(row, `Bitmap ${bitmap} +$${hex(block >> 3, 2)}`, () => browseDisk(prodosImageByte(bitmap, block >> 3)));
      button(row, `Watch block ${block}`, () => watch({ phase: "block", volume, block }));
      changes.append(row);
    }
    if (blocks.some(b => b.before === "reserved" || b.after === "reserved")) {
      changes.append("Reserved means the bitmap marks this block in use but no directory entry yet identifies its owner.");
    }
  }

  const observed = element("return"), allocation = element("allocation"), ranges = element("ranges");
  let calls: MliCall[] = [];
  function select(call: MliCall) {
    const index = calls.indexOf(call);
    if (index < 0) return;
    history.selectedIndex = index;
    show(call);
    history.scrollIntoView({ block: "nearest" });
  }

  function cacheLinks(captured: ProdosAllocation) {
    const { previous, fill } = captured.cache ?? {};
    if (previous) {
      const earlier = mli.fillCall(previous);
      const label = captured.ranges.some(row => prodosCacheSource(captured, row)) ? "Cache source" : "Previous fill";
      if (earlier) button(links, `${label} · ${describeProdosFill(previous)}`, () => select(earlier));
      else links.append(`${describeProdosFill(previous)} is outside the last 64 calls.`);
    }
    if (!fill) return;
    for (const half of [0, 1]) {
      const index = prodosSector(fill.block, half);
      button(links, sectorLabel(index), () => browseDisk(index * 256));
    }
    const replacement = calls.find(c => {
      const cache = c.allocation?.cache;
      return cache?.previous?.ticks === fill.ticks && (cache.fill || cache.zeroed);
    });
    if (replacement) {
      const label = `Replaced by ${mliServices[replacement.command]![0]} $${hex(replacement.pc)}`;
      button(links, label, () => select(replacement));
    }
  }

  function showRanges(call: MliCall) {
    if (!call.path) return;
    if (call.allocation) {
      observed.textContent = atReturn(call.allocation);
      cacheLinks(call.allocation);
    }
    const current = machine(), image = current.disk.inspectMedium()?.snapshot();
    const volume = image && apple2Directory(image).volume;
    if (call.newPath) {
      const currentEntry = (path: string) => {
        const entry = volume?.fileAtPath(path);
        return entry ? describeEntry(entry) : `${path} · no verified entry`;
      };
      allocation.textContent = ["Directory now", currentEntry(call.path), currentEntry(call.newPath)].join("\n");
      return;
    }
    const file = volume?.fileAtPath(call.path);
    if (!volume || !image || !file) {
      if (call.allocation || call.changes) allocation.textContent = `Directory now · no verified entry for ${call.path}.`;
      return;
    }
    const { ref } = mliFields(call);
    const open = Array.from(mli.files).find(item => item.path === call.path && item.ref === ref);
    const live = open && prodosOpenFile(current, volume, open);
    const lines = [`Directory now · ${file.storage} · key ${file.key} · EOF ${file.size}`];
    if (call.changes) lines.push(`Current path · ${call.path}`);
    if (live) {
      lines.push(`Open now · ${live.index ? "Sapling" : "Seedling"} · key ${live.key} · mark $${hex(live.mark, 4)} · EOF ${live.eof}`);
      if (current.language.ramRead() && !current.language.bank2()) {
        button(links, `File record $${hex(live.record)}`, () => browse("memory", live.record));
      }
      if (live.index !== undefined) button(links, `Index $${hex(live.index)}`, () => browse("memory", live.index!));
    }
    for (const range of prodosTransferRanges(call, file, live)) {
      const { offset, address, length, block, index, indexRam } = range;
      const row = document.createElement("div"), caption = document.createElement("span");
      row.className = "basic-controls";
      caption.textContent = `${span(offset, length)} · ${length} B`;
      row.append(caption);
      if (address < 0xc000) button(row, `RAM $${hex(address)}`, () => browse("memory", address));
      if (block !== undefined) {
        const disk = prodosImageByte(block, offset);
        button(row, `Block ${block}${range.pending ? " (pending)" : ""}`, () => browseDisk(disk));
        row.append(`disk ${sample(prodosDiskSample(image, block, offset, length), length)}`);
        const at = prodosBufferAddress(live, block, offset);
        if (at !== undefined) {
          button(row, `Buffer $${hex(at)}`, () => browse("memory", at));
        }
      } else if (range.sparse) row.append("Sparse · zero fill");
      if (index !== undefined || indexRam !== undefined) {
        const pointer = Math.floor(offset / 512);
        for (const half of [0, 256]) {
          const label = half ? "High" : "Low";
          if (index !== undefined) {
            const at = prodosImageByte(index, pointer + half);
            button(row, `${label} $${hex(image[at]!, 2)}`, () => browseDisk(at));
          } else if (indexRam !== undefined) {
            const at = indexRam + pointer + half;
            button(row, `${label} $${hex(current.ram.read(at), 2)} in RAM`, () => browse("memory", at));
          }
        }
      }
      ranges.append(row);
    }
    if (ranges.childElementCount) {
      const transfer = call.result ? "Transferred bytes" : call.command === 0xca ? "Requested up to EOF" : "Requested bytes";
      lines.push(`${transfer} · current allocation`);
    }
    allocation.textContent = lines.join("\n");
  }

  function show(call?: MliCall) {
    writes.replaceChildren();
    links.replaceChildren(); ranges.replaceChildren(); changes.replaceChildren(); observed.textContent = ""; allocation.textContent = "";
    if (!call) { detail.textContent = "Waiting for JSR $BF00."; return; }
    const { pc, params, input, result, mark, path, command } = call;
    const { ref, pathAddress, newPathAddress, buffer, block, count, actual, position } = mliFields(call);
    const lines = [mliDescription(call), `$${hex(pc)} JSR $BF00 → $${hex(pc + 6)}`,
      `$${hex(params)} in   ${dump(input)}`];
    if (result) {
      lines.push(`      out  ${dump(result.output)}`, `Carry ${result.error ? "set" : "clear"} · A = $${hex(result.error, 2)}`);
    }
    const link = (label: string, address?: number) => {
      if (address !== undefined && address < 0xc000) button(links, `${label} $${hex(address)}`, () => browse("memory", address));
    };
    button(links, `Caller $${hex(pc)}`, () => browse("code", pc));
    link("Parameters", params); link(newPathAddress === undefined ? "Path" : "Old path", pathAddress);
    link("New path", newPathAddress);
    if (command === 0xca) link("Destination", buffer);
    else if (command === 0xcb) link("Source", buffer);
    else link(command === 0xc8 ? "I/O buffer" : "Buffer", buffer);
    if (!result && mli.readSectors?.length) {
      const sectors = mli.readSectors;
      lines.push(`Sectors delivered during ${mliServices[command]![0]} · ${sectors.length}`);
      for (const sector of sectors.slice(-2)) {
        lines.push(`${sectorLabel(sector.index)} → $${hex(sector.buffer)}`);
      }
      const previous = Array.from(mli.files).find(file => file.ref === ref)?.fill;
      const last = sectors.at(-1)!;
      if (previous && last.buffer === previous.buffer) {
        const next = prodosPosition(last.index, 0).block;
        lines.push(`Buffer $${hex(previous.buffer)} · block ${previous.block} → block ${next} · first sector only`);
      }
    }
    for (const { delivery, address } of call.allocation?.ranges ?? []) {
      if (delivery && delivery.kind !== "zero" && delivery.source !== address) link("Read from", delivery.source);
    }
    if (ref !== undefined) lines.push(ref ? `Reference ${ref}` : "All references");
    if (block !== undefined) lines.push(`Unit $${hex(input[1]!, 2)} · block ${block}`);
    if (!input.length) lines.push("Parameter list outside main RAM.");
    if (command === 0xc0 && input.length) lines.push(`Type $${hex(input[4]!, 2)} · aux $${hex(input[5]! | input[6]! << 8)}`);
    if (position !== undefined) {
      const target = `$${hex(position, 4)} (${position})`;
      if (command === 0xce) {
        const status = !result ? "requested" : result.error ? "rejected, mark unchanged" : "accepted";
        lines.push(`Mark $${hex(mark, 4)} → ${target} · ${status}`);
      } else lines.push(`${command >= 0xd0 ? "EOF" : "Mark"} ${target}`);
    }
    if (count !== undefined) {
      lines.push(`Requested ${count}${actual === undefined ? "" : ` · transferred ${actual}`}`);
      if (path) lines.push(`File offset $${hex(mark, 2)}${actual ? `–$${hex(mark + actual - 1, 2)}` : ""}`);
      if (path && actual !== undefined) lines.push(`Mark $${hex(mark, 4)} → $${hex(mark + actual, 4)}`);
      if (actual !== undefined && actual < count) lines.push(`Short transfer · ${count - actual} bytes left in request`);
      const sample = command === 0xcb ? call.sample : result?.sample;
      if (sample?.length) lines.push(`$${hex(buffer!)}  ${dump(sample)}`);
    }
    const offset = command === 0xce || command === 0xcf ? position ?? mark : count === undefined ? 0 : mark;
    for (const name of new Set([path, call.newPath])) {
      if (!name || !softwareDiskLocation(machine(), name, offset)) continue;
      const label = call.newPath ? `Disk now · ${name}` : `Disk +$${hex(offset, 2)}`;
      button(links, label, () => {
        const disk = softwareDiskLocation(machine(), name, offset);
        if (disk) browseDisk(disk.image);
      });
    }
    if (mliServices[command]) button(links, "Stop on this call", () => {
      stops.add({ phase: "call", command, path: path || undefined });
      element<HTMLDetailsElement>("stops").open = true;
    });
    detail.textContent = lines.join("\n");
    showWrites(call);
    if (call.changes) showChanges(call.changes);
    showRanges(call);
  }

  let revision = -1, ticks = -1;
  return {
    select, watch,
    refresh(paused: boolean) {
      const now = machine().clock.ticks;
      const changed = revision !== mli.revision;
      if (!changed && (!paused || ticks === now)) return;
      ticks = now;
      revision = mli.revision;
      files.replaceChildren();
      for (const file of mli.files) {
        button(files, `#${file.ref} ${file.path} · MLI mark $${hex(file.mark, 4)} · buffer $${hex(file.buffer)}`,
          () => browse("memory", file.buffer));
      }
      if (!files.childElementCount) files.textContent = "None observed.";
      if (changed) {
        calls = mli.active ? [mli.active, ...mli.history] : [...mli.history];
        history.replaceChildren(...calls.map(call => {
          const { actual } = mliFields(call);
          const range = actual ? ` · ${span(call.mark, actual)}` : "";
          return new Option(`$${hex(call.pc)} · ${mliDescription(call)}${range}`);
        }));
        history.selectedIndex = calls.length ? 0 : -1;
        history.onchange = () => show(calls[history.selectedIndex]);
      }
      show(calls[history.selectedIndex]);
    },
  };
}
