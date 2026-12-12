import { hex } from "./hex.js";
import { inspectMacFont } from "./mac-font.js";
import type { compareResidentResource, MacResource, MacResourceLocation } from "./mac-resources.js";
import { macGlyphLabels } from "./mac128k-quickdraw.js";
import { memoryLink } from "./memory-link.js";
import { rasterPixelAt } from "./raster-pixel.js";

type Font = ReturnType<typeof inspectMacFont>;
type Glyph = ReturnType<Font["glyph"]>;

export interface MacFontActions {
  resident(id: number): ReturnType<typeof compareResidentResource>;
  exportByte(forkOffset: number, value: number): string;
}

export function createMacFontView(panel: HTMLElement, browseFork: (offset: number, length: number) => void,
  browseRam: (address: number) => void, actions: MacFontActions) {
  const at = <T extends HTMLElement>(name: string) => panel.querySelector<T>(`[data-font-${name}]`)!;
  const select = at<HTMLSelectElement>("code"), image = at<HTMLCanvasElement>("image");
  const info = at("info"), status = at("resident"), links = at("links"), dot = at("dot");
  const exportDot = at<HTMLButtonElement>("export"), exported = at("exported");
  const spacing = at("spacing"), advance = at<HTMLSelectElement>("advance");
  const exportAdvance = at<HTMLButtonElement>("export-advance"), runWidth = at("width");
  const decoder = new TextDecoder("macintosh");
  for (let code = 0; code < 256; code++) {
    const text = code === 32 ? "Space" : code < 32 || code === 127 ? "" : decoder.decode(Uint8Array.of(code));
    select.add(new Option(`$${hex(code, 2)}${text && " · " + text}`, String(code)));
  }
  select.value = "65";
  let current: { id: number; resource: MacResource; font: Font } | undefined;
  let glyph: Glyph | undefined, base: number | undefined, x = 0, y = 0;
  const ramLink = (a: number) => memoryLink(a, browseRam, `$${hex(a, 6)}`);

  function exportByte(offset: number, value: number): void {
    if (!current) return;
    try {
      const filename = actions.exportByte(current.resource.payloadOffset + offset, value);
      exported.textContent = `Exported ${filename}. The mounted disk is unchanged.`;
    } catch (error) { exported.textContent = (error as Error).message; }
  }
  advance.onchange = () => {
    exported.textContent = "";
    exportAdvance.disabled = Number(advance.value) === glyph?.advance;
  };
  exportAdvance.onclick = () => {
    if (glyph) exportByte(glyph.metric + 1, Number(advance.value));
  };

  function showBytes(label: string, offset: number, length: number, value: string): void {
    const row = document.createElement("div"), button = document.createElement("button");
    button.type = "button"; button.className = "lab-memory-link";
    button.textContent = `${label} +$${hex(offset, 4)}`;
    button.onclick = () => browseFork(current!.resource.payloadOffset + offset, length);
    row.append(button, ` · ${value}`);
    if (base !== undefined) row.append(" · RAM ", ramLink(base + offset));
    links.append(row);
  }

  /** Show the surrounding bits too, so the two ends of a glyph are visible inside shared bytes. */
  function showBits(bytes: Uint8Array, start: number, width: number): void {
    const row = document.createElement("div");
    row.className = "mac-glyph-bits";
    row.setAttribute("aria-hidden", "true");
    for (const [i, byte] of bytes.entries()) {
      const group = document.createElement("span");
      for (let bit = 7; bit >= 0; bit--) {
        const column = i * 8 + 7 - bit - start;
        const digit = byte & (1 << bit) ? "1" : "0";
        if (column < 0 || column >= width) group.append(digit);
        else {
          const ink = document.createElement(column === x ? "mark" : "b");
          ink.textContent = digit; group.append(ink);
        }
      }
      row.append(group);
    }
    links.append(row);
  }

  function showDot(): void {
    links.replaceChildren(); dot.textContent = "";
    exportDot.hidden = true; exported.textContent = "";
    if (!current || !glyph) return;
    const { font, resource } = current;
    const { width, left, right, location, metric } = glyph;
    showBytes("Location", location, 4, `${left} → ${right}`);
    showBytes("Metrics", metric, 2, `$${hex(resource.payload[metric]!, 2)}${hex(resource.payload[metric + 1]!, 2)}`);
    if (!width) return;
    const { offset, bytes } = glyph.row(y), { address, bit, black } = glyph.dot(x, y);
    showBytes(`Row ${y}`, offset, bytes.length, Array.from(bytes, b => hex(b, 2)).join(" "));
    showBits(bytes, left & 7, width);
    dot.textContent = `(${x},${y}) · +$${hex(address, 4)} = $${hex(resource.payload[address]!, 2)} · bit ${bit} · ${black ? "black" : "white"}`;
    if (!glyph.absent) {
      exportDot.hidden = false;
      exportDot.onclick = () => exportByte(address, resource.payload[address]! ^ (1 << bit));
    }

    const size = Math.max(1, Math.min(12, Math.floor(200 / Math.max(width, font.height))));
    image.width = width * size; image.height = font.height * size;
    const context = image.getContext("2d")!;
    context.fillStyle = "#99a7bd"; context.fillRect(0, 0, image.width, image.height);
    const cell = size > 4 ? size - 1 : size;
    for (let j = 0; j < font.height; j++) {
      for (let i = 0; i < width; i++) {
        context.fillStyle = glyph.dot(i, j).black ? "#080d13" : "#f6f7fa";
        context.fillRect(i * size, j * size, cell, cell);
      }
    }
    context.strokeStyle = "#ff9900"; context.lineWidth = 2;
    context.strokeRect(x * size + 1, y * size + 1, Math.max(cell - 2, 1), Math.max(cell - 2, 1));
  }

  function refreshRam(available: boolean): void {
    base = undefined; status.replaceChildren();
    if (!current) return;
    if (available) {
      try {
        const match = actions.resident(current.id);
        if (!match) status.textContent = "No open handle for this font.";
        else if (match.mismatch >= 0) status.textContent = `RAM differs at +$${hex(match.mismatch, 4)}.`;
        else {
          base = match.start;
          status.append("Handle ", ramLink(match.handle), " → ", ramLink(base),
            ` · ${current.resource.payload.length.toLocaleString("en-US")} bytes match`);
        }
      } catch (error) { status.textContent = (error as Error).message; }
    }
    showDot();
  }

  function chooseGlyph(offset?: number): void {
    glyph = undefined; image.hidden = spacing.hidden = true;
    if (!current) return;
    const { font } = current;
    try {
      const g = font.glyph(Number(select.value));
      if (g.width > 256 || font.height > 256) throw new RangeError("Glyph exceeds the 256 × 256 preview limit.");
      glyph = g;
      // Only the low byte of a proportional glyph's metric controls its advance.
      // Keep the header's maximum valid and reserve $FF for missing characters.
      const max = Math.min(254, font.maxAdvance);
      if (!font.fixed && !g.absent && g.advance <= max) {
        advance.replaceChildren(...Array.from({ length: max + 1 }, (_, n) => new Option(String(n))));
        advance.value = String(g.advance);
        exportAdvance.disabled = true;
        spacing.hidden = false;
      }
      info.textContent = `${g.absent ? "Missing symbol · " : ""}${g.width} × ${font.height} · bearing ${g.bearing} · advance ${g.advance}`
        + ` · ascent ${font.ascent} · ${font.rowBytes}\u00a0bytes/row`;
      image.hidden = !g.width;
      x = y = 0;
      // Start on the requested bitmap byte, or the first ink dot for a table or header link.
      if (!g.width) return;
      if (offset !== undefined && offset >= font.bitmap && offset < font.bitmap + font.height * font.rowBytes) {
        const row = Math.floor((offset - font.bitmap) / font.rowBytes);
        const { offset: first, bytes } = g.row(row);
        if (offset >= first && offset < first + bytes.length) {
          y = row;
          x = Math.max(0, (offset - first) * 8 - (g.left & 7));
          return;
        }
      }
      for (let j = 0; j < font.height; j++) {
        for (let i = 0; i < g.width; i++) if (g.dot(i, j).black) { x = i; y = j; return; }
      }
    } catch (error) { info.textContent = (error as Error).message; }
  }
  select.onchange = () => { chooseGlyph(); showDot(); };
  image.onclick = event => {
    if (!current || !glyph) return;
    const point = rasterPixelAt(image.getBoundingClientRect(), event.clientX, event.clientY, glyph.width, current.font.height);
    if (point) { x = point.x; y = point.y; showDot(); }
  };
  image.onkeydown = event => {
    if (!current || !glyph) return;
    switch (event.key) {
      case "ArrowLeft": x = Math.max(0, x - 1); break;
      case "ArrowRight": x = Math.min(glyph.width - 1, x + 1); break;
      case "ArrowUp": y = Math.max(0, y - 1); break;
      case "ArrowDown": y = Math.min(current.font.height - 1, y + 1); break;
      default: return;
    }
    event.preventDefault(); showDot();
  };

  return {
    refreshRam,
    show(fonts: Map<number, MacResource> | undefined, id: number, target?: MacResourceLocation): void {
      current = undefined; glyph = undefined;
      const resource = fonts?.get(id);
      panel.hidden = !resource;
      if (!resource) return;
      const family = id >> 7, size = id & 127;
      const name = fonts?.get(family << 7)?.name ?? `Family ${family}`;
      at("title").textContent = size ? `${name} ${size} pt` : name;
      at("picker").hidden = image.hidden = spacing.hidden = true;
      runWidth.textContent = "";
      exportDot.hidden = true; exported.textContent = "";
      links.replaceChildren(); dot.textContent = ""; status.replaceChildren();
      if (!resource.payload.length) { info.textContent = "Family name only. Choose a size to see its glyphs."; return; }
      try {
        current = { id, resource, font: inspectMacFont(resource.payload) };
        at("picker").hidden = false;
        if (target?.glyph !== undefined) select.value = String(target.glyph);
        chooseGlyph(target?.offset);
        if (target?.text) {
          const { widths, total } = current.font.advances(target.text);
          const terms = widths.length <= 16 ? widths.join(" + ") + " = " : "";
          const label = macGlyphLabels(target.text).join("");
          runWidth.textContent = `“${label}” · Base advances · ${terms}${total} px`;
        }
      } catch (error) { info.textContent = (error as Error).message; }
    },
  };
}
