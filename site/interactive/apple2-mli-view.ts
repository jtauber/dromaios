import { hex } from "./6502-disassembly.js";
import { createEventStopList } from "./event-stop-list.js";
import { decodeMliStops, describeMliStop, mliDescription, mliFields, mliServices,
  type Apple2Mli, type MliCall, type MliStop } from "./apple2-mli.js";
import type { createApple2Session } from "./apple2-session.js";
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

  function show(call?: MliCall) {
    links.replaceChildren();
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
    if (position !== undefined) lines.push(`${command >= 0xd0 ? "EOF" : "Mark"} ${position}`);
    if (count !== undefined) {
      lines.push(`Requested ${count}${actual === undefined ? "" : ` · transferred ${actual}`}`);
      if (path) lines.push(`File offset $${hex(mark, 2)}${actual ? `–$${hex(mark + actual - 1, 2)}` : ""}`);
      const sample = command === 0xcb ? call.sample : result?.sample;
      if (sample?.length) lines.push(`$${hex(buffer!)}  ${dump(sample)}`);
    }
    const offset = count === undefined ? 0 : mark;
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
  }

  let revision = -1;
  return {
    refresh() {
      if (revision === mli.revision) return;
      revision = mli.revision;
      files.replaceChildren();
      for (const file of mli.files) button(files,
        `#${file.ref} ${file.path} · mark ${file.mark} · $${hex(file.buffer)}`, () => browse("memory", file.buffer));
      if (!files.childElementCount) files.textContent = "None observed.";
      const calls = mli.active ? [mli.active, ...mli.history] : [...mli.history];
      history.replaceChildren(...calls.map(call => new Option(mliDescription(call))));
      history.selectedIndex = calls.length ? 0 : -1;
      history.onchange = () => show(calls[history.selectedIndex]);
      show(calls[0]);
    },
  };
}
