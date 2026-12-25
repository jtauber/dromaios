import { applesoftStatementText, resolveApplesoftSource } from "./apple2-applesoft.js";
import type { ApplesoftListing, ApplesoftSourcePosition } from "./apple2-applesoft.js";
import type { ApplesoftProfile } from "./apple2-applesoft-profile.js";

export function createApplesoftProfileView(panel: HTMLElement, profile: ApplesoftProfile,
  listing: () => ApplesoftListing, reveal: (address: number) => void) {
  const table = panel.querySelector<HTMLTableElement>("[data-basic-profile]")!, body = table.tBodies[0]!;
  const status = panel.querySelector<HTMLElement>("[data-basic-profile-status]")!;
  const clear = panel.querySelector<HTMLButtonElement>("[data-basic-profile-clear]")!;
  let displayed: string | undefined, source: ApplesoftListing | undefined;
  function link(point: ApplesoftSourcePosition, caller: boolean): HTMLButtonElement {
    const button = document.createElement("button"); button.type = "button"; button.className = "lab-memory-link";
    button.textContent = caller ? `${point.line} · ${applesoftStatementText(point.statement)}` : String(point.line);
    button.title = `Show line ${point.line}, statement ${point.index + 1} in Applesoft listing`;
    button.disabled = !resolveApplesoftSource(listing(), point);
    button.addEventListener("click", () => {
      const current = resolveApplesoftSource(listing(), point);
      if (current) reveal(current.address); else refresh();
    });
    return button;
  }
  function refresh(hertz?: number): void {
    const entries = profile.entries(), current = listing(), key = JSON.stringify(entries);
    if (displayed === key && source === current) return;
    displayed = key; source = current;
    clear.disabled = !entries.length; table.hidden = !entries.length;
    status.hidden = !!entries.length;
    body.replaceChildren();
    for (const entry of entries) {
      const call = body.insertRow().insertCell();
      call.colSpan = 4;
      call.append(link(entry.caller, true), " → ", link(entry.target, false));
      const counts = call.appendChild(document.createElement("div"));
      counts.textContent = `${entry.calls} ${entry.calls === 1 ? "call" : "calls"} · ${entry.returned} returned · ${entry.active} active`;
      const row = body.insertRow();
      for (const clocks of [entry.lastClocks, entry.averageClocks, entry.clocks, entry.selfClocks]) {
        const cell = row.insertCell();
        if (clocks === undefined || !entry.returned) { cell.textContent = "—"; continue; }
        cell.textContent = clocks.toLocaleString("en-US", { maximumFractionDigits: 2 });
        if (hertz) cell.appendChild(document.createElement("div")).textContent = `${(clocks * 1000 / hertz).toFixed(3)} ms`;
      }
    }
  }
  clear.addEventListener("click", () => { profile.clear(); refresh(); });
  return refresh;
}
