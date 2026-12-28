import { hex } from "./6502-disassembly.js";
import { createEventStopList } from "./event-stop-list.js";
import { decodeMliStops, describeMliStop, mliDescription, mliFields, mliServices,
  type Apple2Mli, type MliCall, type MliStop } from "./apple2-mli.js";
import type { createApple2Session } from "./apple2-session.js";
import { apple2Directory } from "./apple2-file-stops.js";
import { prodosImageByte } from "./prodos-catalogue.js";
import { prodosOpenFile, prodosTransferRanges } from "./apple2-prodos-transfer.js";
import { softwareDiskLocation } from "./apple2-software-walkthrough.js";

const dump = (bytes: readonly number[]) => bytes.map(byte => hex(byte, 2)).join(" ");

function button(root: HTMLElement, label: string, action: () => void) {
  const control = document.createElement("button");
  control.type = "button"; control.textContent = label; control.onclick = action;
  root.append(control);
}

export function createApple2MliView(root: HTMLElement, mli: Apple2Mli, machine: () => ReturnType<typeof createApple2Session>["machine"],
  browse: (tool: "memory" | "code", address: number) => void, browseDisk: (address: number) => void) {
  const element = <T extends HTMLElement>(name: string) => root.querySelector<T>(`[data-mli-${name}]`)!;
  const phase = element<HTMLSelectElement>("phase"), service = element<HTMLSelectElement>("service");
  const name = element<HTMLInputElement>("name"), history = element<HTMLSelectElement>("history");
  const detail = element("detail"), links = element("links"), files = element("files");
  const stops = createEventStopList<MliStop>(element("stops"), {
    storageKey: "dromaios:apple2:mli-stops:1", key: describeMliStop, describe: describeMliStop,
    values: () => mli.points, set: mli.setPoints, decode: decodeMliStops,
  });
  for (const [command, [label]] of Object.entries(mliServices)) service.add(new Option(`${label} $${hex(Number(command), 2)}`, command));
  element("stop").onsubmit = event => {
    event.preventDefault();
    stops.add({ phase: phase.value as MliStop["phase"], command: service.value ? Number(service.value) : undefined,
      path: name.value.toUpperCase() || undefined });
  };

  const allocation = element("allocation"), ranges = element("ranges");
  function showRanges(call: MliCall) {
    const current = machine(), image = current.disk.inspectMedium()?.snapshot();
    const volume = image && apple2Directory(image).volume;
    if (!volume || !image || !call.path) return;
    const files = volume.files.filter(item => item.path === call.path);
    if (files.length !== 1) return;
    const file = files[0]!;
    const { ref } = mliFields(call);
    const open = Array.from(mli.files).find(item => item.path === call.path && item.ref === ref);
    const live = open && prodosOpenFile(current, volume, open);
    const lines = [`Directory now · ${file.storage} · key ${file.key} · EOF ${file.size}`];
    if (live) {
      lines.push(`Open file · ${live.index ? "Sapling" : "Seedling"} · key ${live.key} · mark $${hex(live.mark, 4)} · EOF ${live.eof}`);
      if (current.language.ramRead() && !current.language.bank2()) {
        button(links, `File record $${hex(live.record)}`, () => browse("memory", live.record));
      }
      if (live.index !== undefined) button(links, `Index $${hex(live.index)}`, () => browse("memory", live.index!));
    }
    for (const range of prodosTransferRanges(call, file, live)) {
      const { offset, address, length, block, index, indexRam } = range;
      const row = document.createElement("div"), caption = document.createElement("span");
      row.className = "basic-controls";
      const first = hex(offset, 4), last = hex(offset + length - 1, 4);
      caption.textContent = `+$${first}${length > 1 ? `–$${last}` : ""} · ${length} B`;
      row.append(caption);
      if (address < 0xc000) button(row, `RAM $${hex(address)}`, () => browse("memory", address));
      if (block !== undefined) {
        const disk = prodosImageByte(block, offset);
        button(row, `Block ${block}${range.pending ? " (pending)" : ""}`, () => browseDisk(disk));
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
    links.replaceChildren(); ranges.replaceChildren(); allocation.textContent = "";
    if (!call) { detail.textContent = "Waiting for JSR $BF00."; return; }
    const { pc, params, input, result, mark, path, command } = call;
    const { ref, pathAddress, buffer, block, count, actual, position } = mliFields(call);
    const lines = [mliDescription(call), `$${hex(pc)} JSR $BF00 → $${hex(pc + 6)}`,
      `$${hex(params)} in   ${dump(input)}`];
    if (result) {
      lines.push(`      out  ${dump(result.output)}`, `Carry ${result.error ? "set" : "clear"} · A = $${hex(result.error, 2)}`);
    }
    const link = (label: string, address?: number) => {
      if (address !== undefined && address < 0xc000) button(links, `${label} $${hex(address)}`, () => browse("memory", address));
    };
    button(links, `Caller $${hex(pc)}`, () => browse("code", pc));
    link("Parameters", params); link("Path", pathAddress);
    link(command === 0xc8 ? "I/O buffer" : "Buffer", buffer);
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
    if (path && softwareDiskLocation(machine(), path, offset)) {
      button(links, `Disk +$${hex(offset, 2)}`, () => {
        const disk = softwareDiskLocation(machine(), path, offset);
        if (disk) browseDisk(disk.image);
      });
    }
    if (mliServices[command]) button(links, "Stop on this call", () => {
      stops.add({ phase: "call", command, path: path || undefined });
      element<HTMLDetailsElement>("stops").open = true;
    });
    detail.textContent = lines.join("\n");
    showRanges(call);
  }

  let revision = -1, ticks = -1;
  return {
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
      const calls = mli.active ? [mli.active, ...mli.history] : [...mli.history];
      if (changed) {
        history.replaceChildren(...calls.map(call => new Option(mliDescription(call))));
        history.selectedIndex = calls.length ? 0 : -1;
        history.onchange = () => show(calls[history.selectedIndex]);
      }
      show(calls[history.selectedIndex]);
    },
  };
}
