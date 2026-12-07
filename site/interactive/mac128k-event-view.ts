import { hex } from "./hex.js";
import type { MacDeliveredEvent } from "./mac128k-events.js";
import { macEventKind } from "./mac128k-inspection.js";
import { memoryLink } from "./memory-link.js";

function messageText({ kind, message }: MacDeliveredEvent): string {
  const raw = `$${hex(message, 8)}`;
  if (kind < 3 || kind > 5) return raw;
  const character = message & 255, key = (message >>> 8) & 255;
  const label = character >= 32 && character <= 126 ? ` “${String.fromCharCode(character)}”` : "";
  return `${raw} · key $${hex(key, 2)}, character $${hex(character, 2)}${label}`;
}

function modifierText({ kind, modifiers }: MacDeliveredEvent): string {
  const labels = [modifiers & 0x80 ? "mouse up" : "mouse down"];
  for (const [mask, name] of [[0x100, "Command"], [0x200, "Shift"], [0x400, "Caps Lock"], [0x800, "Option"]] as const) {
    if (modifiers & mask) labels.push(name);
  }
  if (kind === 8) labels.push(modifiers & 1 ? "activate" : "deactivate");
  return `$${hex(modifiers, 4)} · ${labels.join(", ")}`;
}

export function macEventView(panel: HTMLElement, browseRam: (address: number) => void) {
  const status = panel.querySelector<HTMLElement>("[data-event-delivery]")!;
  const table = panel.querySelector("table")!, body = table.tBodies[0]!;
  let rendered: MacDeliveredEvent | undefined;
  return (event: MacDeliveredEvent | undefined) => {
    if (panel.hidden || rendered === event) return;
    rendered = event;
    body.replaceChildren();
    table.hidden = !event;
    if (!event) { status.textContent = "Waiting for a delivered event."; return; }
    status.replaceChildren("EventRecord ", memoryLink(event.address, browseRam, `$${hex(event.address, 6)}`),
      ` · returned to $${hex(event.returnPc, 6)}`);
    const fields = [
      ["Kind", `${macEventKind(event.kind)} ($${hex(event.kind, 4)})`],
      ["Message", messageText(event)], ["Tick", String(event.ticks)], ["Position (x, y)", `(${event.x},${event.y})`],
      ["Modifiers", modifierText(event)],
    ] as const;
    for (const [name, value] of fields) {
      const row = body.insertRow(), label = document.createElement("th");
      label.scope = "row"; label.textContent = name; row.append(label);
      row.insertCell().textContent = value;
    }
  };
}
