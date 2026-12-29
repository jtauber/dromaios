import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import type { MacDrive } from "../../src/machines/68000/mac-128k/floppy.js";
import { decodeCaptured68000 } from "./68000-disassembly.js";
import { hex } from "./hex.js";
import type { DiskCompletion, DiskRequest, MacDiskIO } from "./mac128k-disk-io.js";
import { resultCode } from "./mac128k-file-manager.js";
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
    return `File ${macFileLabel(first.point)} · image $${hex(first.imageOffset, 5)} = $${hex(first.value, 2)}`
      + ` · driver RAM ${address(first.address)} · ${writer(done, names)}${more}`;
  }
  return `${request.name} · ${request.drive} ${sector(request.offset)} · ${count} bytes · ioResult ${resultCode(status)} · ${writer(done, names)}`;
}

export function macDiskIOView(panel: HTMLElement, names: readonly (string | null)[],
  browse: (address: number) => void, inspect: (drive: MacDrive, offset: number, expected?: MacFileByte) => void) {
  const status = panel.querySelector<HTMLElement>("[data-io-status]")!;
  const choice = panel.querySelector<HTMLSelectElement>("[data-io-request]")!;
  const table = panel.querySelector("table")!, body = table.tBodies[0]!;
  let selected: DiskRequest | undefined, latest: DiskRequest | undefined;
  function row(title: string, ...content: (string | Node)[]) {
    const line = body.insertRow(), label = document.createElement("th");
    label.scope = "row"; label.textContent = title; line.append(label);
    line.insertCell().append(...content);
  }
  return (io: MacDiskIO, board: Mac128k | undefined, paused: boolean) => {
    if (panel.hidden) return;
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
      function diskLink(label: string, address: number, expected?: MacFileByte) {
        if (!medium || mounted !== medium) return label + " · disk unavailable";
        const button = document.createElement("button");
        button.className = "lab-memory-link"; button.type = "button";
        button.textContent = label + " · Find in MFS";
        button.onclick = () => inspect(drive, address, expected);
        return button;
      }
      row("Drive", drive + " · ", diskLink(position, offset));
      for (const hit of done?.hits ?? []) {
        row("File stop", diskLink(macFileLabel(hit.point), hit.imageOffset, hit.point),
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
