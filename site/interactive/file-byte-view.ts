import { parseMemoryAddress } from "./memory-window.js";

interface ByteRow {
  offset: number;
  length: number;
  label: string;
  byte: (index: number) => number;
}

const hex = (value: number, width = 4) => value.toString(16).toUpperCase().padStart(width, "0");

/** The format supplies sector boundaries, labels and bytes. Selecting a byte
 * keeps the page in place, while editing the offset starts a new page there. */
export function createFileByteView(root: HTMLElement, maximum: number, draw: () => void) {
  const at = <T extends HTMLElement = HTMLElement>(key: string) => root.querySelector<T>(`[data-files-${key}]`)!;
  const button = (key: string) => at<HTMLButtonElement>(key);
  const offset = at<HTMLInputElement>("offset"), count = at<HTMLInputElement>("count");
  let first = 0;

  function position() {
    try { return parseMemoryAddress(offset.value, maximum); }
    catch { return undefined; }
  }
  function jump(start: number) {
    first = start;
    offset.value = hex(start);
    draw();
  }
  offset.oninput = count.oninput = () => { first = position() ?? 0; draw(); };

  function showBytes(size: number, cursor: number, rows: (start: number, length: number) => ByteRow[], complete = true) {
    const length = count.valueAsNumber, end = Math.min(size, first + length);
    const previous = button("previous"), next = button("next");
    previous.disabled = !first;
    next.disabled = end === size;
    previous.onclick = () => jump(Math.max(0, first - length));
    next.onclick = () => jump(end);
    at("range").textContent = `+$${hex(first)}–$${hex(end - 1)}` + (complete && end === size ? " · EOF" : "");
    const bytes = at("bytes");
    const scroll = bytes.scrollTop;
    bytes.replaceChildren();
    for (const span of rows(first, length)) {
      const row = document.createElement("div");
      row.className = "lab-file-line";
      for (let i = 0; i < span.length; i++) {
        const cell = document.createElement("button"), index = span.offset + i;
        cell.type = "button";
        cell.textContent = hex(span.byte(i), 2);
        cell.title = "File +$" + hex(index);
        cell.setAttribute("aria-pressed", String(cursor === index));
        cell.onclick = () => { offset.value = hex(index); draw(); };
        row.append(cell);
      }
      bytes.append(`+$${hex(span.offset)} · ${span.label}`, row);
    }
    bytes.scrollTop = cursor === first ? 0 : scroll;
  }

  return { position, jump, showBytes, get validCount() { return count.validity.valid; } };
}
