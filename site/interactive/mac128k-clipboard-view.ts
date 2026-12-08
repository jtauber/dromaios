import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import { hex } from "./hex.js";
import { inspectMacClipboard, scrapPreview } from "./mac128k-clipboard.js";
import { memoryLink } from "./memory-link.js";

export function macClipboardView(panel: HTMLElement, browseRam: (address: number) => void,
  browseFile: (file: string, offset: number) => void) {
  const status = panel.querySelector<HTMLElement>("[data-clipboard-status]")!;
  const table = panel.querySelector("table")!, body = table.tBodies[0]!;
  return (board: Mac128k | undefined, paused: boolean) => {
    if (panel.hidden) return;
    body.replaceChildren(); table.hidden = true;
    if (!board || !paused) {
      status.textContent = board ? "Pause to inspect the clipboard." : "Load the Macintosh ROM to inspect the clipboard.";
      return;
    }
    try {
      const scrap = inspectMacClipboard(board);
      if (scrap.kind === "empty" || scrap.kind === "uninitialized") {
        status.textContent = scrap.kind === "empty" ? "The public desk scrap is empty." : "Waiting for the Scrap Manager.";
        return;
      }
      status.textContent = `${scrap.size} bytes · `;
      if (scrap.kind === "memory") status.append("RAM · ", memoryLink(scrap.handle, browseRam, `handle $${hex(scrap.handle, 6)}`));
      else status.append(`${scrap.file} · data fork`);
      table.hidden = false;
      for (const entry of scrap.entries) {
        const row = body.insertRow();
        row.insertCell().textContent = entry.type;
        row.insertCell().textContent = String(entry.payload.length);
        row.insertCell().textContent = scrapPreview(entry);
        const cell = row.insertCell();
        if (!entry.payload.length) { cell.textContent = "—"; continue; }
        if (scrap.kind === "memory") {
          const address = scrap.start + entry.offset;
          cell.append(memoryLink(address, browseRam, `RAM $${hex(address, 6)}`));
        } else {
          const link = document.createElement("button");
          link.type = "button"; link.className = "lab-memory-link";
          link.textContent = `Fork $${hex(entry.offset, 4)}`;
          link.onclick = () => browseFile(scrap.file, entry.offset);
          cell.append(link);
        }
      }
    } catch (error) { status.textContent = (error as Error).message; }
  };
}
