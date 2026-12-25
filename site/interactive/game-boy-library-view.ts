import type { GameBoyLibrary } from "./game-boy-library.js";

export function createCartridgeLibraryView(dialog: HTMLDialogElement, library: GameBoyLibrary, actions: {
  insert(player: 1 | 2, digest: string): void;
  removed(message: string): void;
}) {
  const close = dialog.querySelector<HTMLButtonElement>("[data-library-close]")!;
  const rows = dialog.querySelector<HTMLElement>("[data-library-rows]")!;
  const template = dialog.querySelector<HTMLTemplateElement>("[data-library-row]")!;
  const hint = dialog.querySelector<HTMLElement>("[data-library-hint]")!;
  const status = dialog.querySelector<HTMLElement>("[data-library-status]")!;
  close.onclick = () => dialog.close();

  return async function show(first?: string, second?: string) {
    hint.textContent = second ? "Choose P1 or P2 to insert a cartridge. Both consoles restart. Saves stay separate."
      : "Choose a cartridge to restart the console. Use Link two at power-on to choose a second cartridge.";
    rows.replaceChildren();
    status.textContent = "Reading library…";
    dialog.showModal();
    try {
      const entries = await library.entries();
      if (!dialog.open) return;
      status.textContent = entries.length ? "" : "No cartridges yet. Choose Load cartridge to add a local file.";
      for (const [digest, entry] of entries) {
        const row = template.content.firstElementChild!.cloneNode(true) as HTMLLIElement;
        row.querySelector("strong")!.textContent = entry.name;
        const summary = row.querySelector("span")!;
        const hardware = entry.compatibility === "color-only" ? "Color only"
          : entry.compatibility === "dual" ? "DMG + Color" : entry.compatibility ? "DMG" : "";
        summary.textContent = [entry.title, hardware, `${entry.size / 1024} KiB`, digest.slice(0, 8)].filter(Boolean).join(" · ");
        summary.title = `SHA-256 ${digest}`;
        for (const player of [1, 2] as const) {
          const button = row.querySelector<HTMLButtonElement>(`[data-insert="${player}"]`)!;
          button.hidden = player === 2 && !second;
          const incompatible = second && entry.compatibility === "color-only";
          button.disabled = !!incompatible || digest === (player === 1 ? first : second);
          button.textContent = second ? `P${player}` : button.disabled ? "Inserted" : "Insert";
          button.title = incompatible ? "Unlink to use Game Boy Color" : button.disabled ? `In P${player}` : `Insert for P${player}`;
          button.setAttribute("aria-label", `${button.title} · ${entry.name}`);
          button.onclick = () => { dialog.close(); actions.insert(player, digest); };
        }
        const remove = row.querySelector<HTMLButtonElement>("[data-library-remove]")!;
        remove.setAttribute("aria-label", `Remove ${entry.name}`);
        remove.onclick = async () => {
          if (!window.confirm(`Remove “${entry.name}” from this browser? Loaded copies stay in use until changed or reloaded. Saves and checkpoints are kept.`)) return;
          rows.inert = true;
          try {
            await library.remove(digest);
            row.remove();
            const message = `Removed “${entry.name}”. Saves and checkpoints retained.`;
            status.textContent = message;
            actions.removed(message);
          } catch { status.textContent = "Could not remove this cartridge. Reopen the library and try again."; }
          finally { rows.inert = false; }
        };
        rows.append(row);
      }
    } catch { status.textContent = "Library unavailable. You can still load a local cartridge."; }
  };
}
