import { hex } from "./apple2-explorer.js";

export function diskCharacters(bytes: readonly number[]): string {
  return bytes.map(byte => { const c = byte & 0x7f; return c >= 32 && c < 127 ? String.fromCharCode(c) : "."; }).join("");
}

/** Keep a single keyboard cursor at the same sector offset in the image and read views. */
export function createDiskSectorDump(dump: HTMLElement, changed: () => void) {
  const buttons: HTMLButtonElement[] = [], addresses: Text[] = [], characters: Text[] = [];
  let offset = 0;
  function select(next: number): void {
    buttons[offset]!.tabIndex = -1;
    buttons[offset]!.setAttribute("aria-pressed", "false");
    offset = next;
    buttons[offset]!.tabIndex = 0;
    buttons[offset]!.setAttribute("aria-pressed", "true");
  }
  for (let start = 0; start < 256; start += 16) {
    const address = document.createTextNode(""), text = document.createTextNode("");
    addresses.push(address); characters.push(text);
    dump.append(start ? "\n" : "", address, " ");
    for (let i = start; i < start + 16; i++) {
      const button = document.createElement("button");
      button.type = "button"; button.tabIndex = -1; button.setAttribute("aria-pressed", "false");
      button.onclick = () => { select(i); changed(); };
      buttons.push(button); dump.append(" ", button);
    }
    dump.append("  ", text);
  }
  select(0);
  dump.onkeydown = event => {
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -16, ArrowDown: 16 }[event.key];
    if (delta === undefined) return;
    event.preventDefault();
    select(Math.max(0, Math.min(255, offset + delta)));
    buttons[offset]!.focus(); changed();
  };
  return {
    get offset() { return offset; },
    select,
    reset() { select(0); },
    show(bytes: readonly number[] | undefined, base: number, digits: number): void {
      dump.hidden = !bytes;
      if (!bytes) return;
      for (let row = 0; row < 16; row++) {
        addresses[row]!.data = hex(base + row * 16, digits);
        characters[row]!.data = diskCharacters(bytes.slice(row * 16, row * 16 + 16));
      }
      for (const [i, byte] of bytes.entries()) {
        const value = hex(byte, 2), button = buttons[i]!;
        button.textContent = value;
        button.setAttribute("aria-label", `Offset $${hex(i, 2)}, byte $${value}`);
      }
    },
  };
}
