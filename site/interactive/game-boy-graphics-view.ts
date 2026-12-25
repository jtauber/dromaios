import type { GameBoy } from "../../src/machines/sm83/runtime.js";
import {
  inspectGameBoyPixel, mapBase, mapViewport, spriteEntry, spritePreview, tileMap, tileSheet,
  type MapChoice,
} from "./game-boy-graphics.js";
import { gameBoyShades, shadeCanvas } from "./game-boy-inspectors.js";
import { hex } from "./hex.js";
import { rasterPixelAt } from "./raster-pixel.js";

const address = (n: number) => "$" + hex(n, 4);
const byte = (n: number) => "$" + hex(n, 2);
const button = (parent: Element, name: string) => parent.querySelector<HTMLButtonElement>(`[data-${name}]`)!;
type Browse = (address: number) => void;

function rectangle(element: HTMLElement, x: number, y: number, width: number, height: number) {
  Object.assign(element.style, { left: x * 100 + "%", top: y * 100 + "%", width: width * 100 + "%", height: height * 100 + "%" });
}

/** Both sheets select an 8 × 8 cell. Keep the outline separate from the decoded dots. */
function sheet(panel: HTMLElement, changed: (index: number) => void) {
  const canvas = panel.querySelector<HTMLCanvasElement>(".gb-sheet canvas")!;
  const zoom = panel.querySelector<HTMLCanvasElement>("canvas[width='8']")!.getContext("2d")!;
  const marker = panel.querySelector<HTMLElement>(".gb-selection")!;
  const columns = canvas.width / 8, rows = canvas.height / 8;
  const draw = shadeCanvas(canvas);
  let index = 0, preview: number | undefined;
  function outline(next: number) {
    const x = next % columns, y = Math.floor(next / columns);
    rectangle(marker, x / columns, y / rows, 1 / columns, 1 / rows);
    zoom.drawImage(canvas, x * 8, y * 8, 8, 8, 0, 0, 8, 8);
    changed(next);
  }
  function select(next: number) {
    index = next;
    preview = undefined;
    outline(index);
  }
  function hover(next?: number) {
    if (preview === next) return;
    preview = next;
    outline(preview ?? index);
  }
  canvas.title = "Hover to preview · click to keep · arrow keys to move";
  function cellAt(event: MouseEvent) {
    const cell = rasterPixelAt(canvas.getBoundingClientRect(), event.clientX, event.clientY, columns, rows);
    return cell && cell.y * columns + cell.x;
  }
  canvas.onpointermove = event => hover(cellAt(event));
  canvas.onpointerleave = () => hover();
  canvas.onclick = event => {
    const cell = cellAt(event);
    if (cell !== undefined) select(cell);
  };
  canvas.onkeydown = event => {
    const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[event.key];
    if (offset === undefined) return;
    event.preventDefault();
    if (index + offset >= 0 && index + offset < columns * rows) select(index + offset);
  };
  return { select, hover, paint(pixels: Uint8Array) { draw(pixels); outline(preview ?? index); } };
}

function createTiles(panel: HTMLElement, browse: Browse) {
  const palette = panel.querySelector<HTMLSelectElement>("[data-tile-palette]")!;
  const swatches = panel.querySelector<HTMLElement>("[data-tile-shades]")!;
  const shades = gameBoyShades.map(() => swatches.appendChild(document.createElement("span")));
  const index = panel.querySelector("[data-tile-index]")!, link = button(panel, "tile-address");
  const bytes = [...panel.querySelectorAll<HTMLButtonElement>("td button")];
  // Hover must describe the displayed image even when live updates are off.
  let machine: GameBoy, image: ReturnType<typeof tileSheet>;
  const grid = sheet(panel, tile => {
    const start = tile * 16;
    index.textContent = "#" + tile;
    link.textContent = address(0x8000 + start);
    link.onclick = () => browse(0x8000 + start);
    bytes.forEach((element, i) => {
      element.textContent = hex(image.bytes[start + i]!, 2);
      element.title = `Show ${address(0x8000 + start + i)} in Memory`;
      element.onclick = () => browse(0x8000 + start + i);
    });
  });
  function paint(board: GameBoy) {
    machine = board;
    const { bgp, obp0, obp1 } = board.chip.snapshot();
    const value = { bgp, obp0, obp1, raw: 0xe4 }[palette.value]!;
    shades.forEach((swatch, i) => {
      const shade = board.chip.paletteShade(value, i);
      swatch.style.backgroundColor = `rgb(${gameBoyShades[shade]!.join(",")})`;
      swatch.title = `Colour ${i} → shade ${shade}`;
    });
    image = tileSheet(board, value);
    grid.paint(image.shades);
  }
  palette.onchange = () => paint(machine);
  return { paint, hover: grid.hover, select(board: GameBoy, tile: number, colours: string) {
    palette.value = colours;
    paint(board);
    grid.select(tile);
  } };
}

function createMap(panel: HTMLElement, browse: Browse, showTile: (tile: number) => void) {
  const choice = panel.querySelector<HTMLSelectElement>("[data-map-choice]")!;
  const info = panel.querySelector("[data-map-info]")!, mode = panel.querySelector("[data-map-mode]")!;
  const bounds = panel.querySelector("[data-map-viewport]")!;
  const boxes = [...panel.querySelectorAll<HTMLElement>(".gb-viewport")];
  const coords = panel.querySelector("[data-cell-coords]")!, link = button(panel, "map-address");
  const tile = button(panel, "map-tile"), pattern = button(panel, "map-pattern");
  let machine: GameBoy, image: ReturnType<typeof tileMap>;
  const grid = sheet(panel, index => {
    const cell = image.cells[index]!;
    coords.textContent = `(${cell.column},${cell.row})`;
    link.textContent = address(cell.address);
    link.onclick = () => browse(cell.address);
    tile.textContent = `${byte(cell.number)} → #${cell.tile}`;
    tile.onclick = () => showTile(cell.tile);
    pattern.textContent = address(0x8000 + cell.tile * 16);
    pattern.onclick = () => browse(0x8000 + cell.tile * 16);
  });
  function paint(board: GameBoy) {
    machine = board;
    const source: MapChoice = choice.value === "9800" ? 0x9800 : choice.value === "9c00" ? 0x9c00
      : choice.value === "window" ? "window" : "background";
    const { scx, scy, wx, wy, lcdc } = board.chip.snapshot();
    const base = mapBase(board, source);
    info.textContent = `${address(base)} · 32 × 32`;
    mode.textContent = lcdc & 16 ? "Unsigned" : "Signed";
    const background = source !== "window" && base === mapBase(board, "background");
    const viewport = background ? mapViewport(scx, scy) : [];
    boxes.forEach((box, i) => {
      const rect = viewport[i];
      box.hidden = !rect;
      if (rect) rectangle(box, rect.x / 256, rect.y / 256, rect.width / 256, rect.height / 256);
    });
    if (background) bounds.textContent = `Scroll (${scx},${scy}) · 160 × 144 viewport`;
    else if (base === mapBase(board, "window")) {
      bounds.textContent = `Window origin (${wx - 7},${wy})${lcdc & 32 ? "" : " · off"}`;
    } else bounds.textContent = "Unused map";
    if (!(lcdc & 1)) bounds.textContent += " · layers off";
    image = tileMap(board, source);
    grid.paint(image.shades);
  }
  choice.onchange = () => paint(machine);
  return { paint, select(board: GameBoy, layer: string, index: number) {
    choice.value = layer;
    paint(board);
    grid.select(index);
  } };
}

function createSprites(panel: HTMLElement, browse: Browse, showTile: (tile: number, palette: string) => void) {
  const info = panel.querySelector("[data-sprite-info]")!, filter = panel.querySelector<HTMLInputElement>("input")!;
  const rows = [...panel.querySelectorAll<HTMLTableRowElement>("[data-sprite]")].map((row, slot) => {
    const canvas = row.querySelector("canvas")!, draw = shadeCanvas(canvas, true);
    const x = button(row, "x"), y = button(row, "y"), flags = button(row, "flags"), tile = button(row, "tile");
    const palette = row.querySelector("[data-palette]")!, flip = row.querySelector("[data-flip]")!;
    const priority = row.querySelector("[data-priority]")!;
    const start = 0xfe00 + 4 * slot;
    for (const [link, at] of [[button(row, "entry"), start], [x, start + 1], [y, start], [flags, start + 3]] as const) {
      link.title = `Show ${address(at)} in Memory`;
      link.onclick = () => browse(at);
    }
    function paint(board: GameBoy, selected: boolean) {
      const entry = spriteEntry(board, slot);
      row.hidden = filter.checked && !entry.onScreen;
      row.classList.toggle("gb-offscreen", !entry.onScreen);
      row.classList.toggle("gb-found", selected);
      if (row.hidden) return;
      if (canvas.height !== entry.height) canvas.height = entry.height;
      draw(spritePreview(board, entry));
      x.textContent = String(entry.x);
      y.textContent = String(entry.y);
      flags.textContent = byte(entry.flags);
      const obp = entry.flags & 16 ? "OBP1" : "OBP0";
      palette.textContent = obp;
      flip.textContent = ["—", "X", "Y", "XY"][(entry.flags >> 5) & 3]!;
      priority.textContent = entry.flags & 128 ? "Behind" : "Front";
      tile.textContent = byte(entry.number);
      tile.title = entry.height === 16 ? `Tiles #${entry.tile} and #${entry.tile + 1}` : `Tile #${entry.tile}`;
      tile.onclick = () => showTile(entry.tile, obp.toLowerCase());
    }
    return { row, paint };
  });
  let machine: GameBoy;
  function paint(board: GameBoy) {
    machine = board;
    const { line, lcdc } = board.chip.snapshot();
    const selected = new Set<number>();
    for (let i = 0; i < board.chip.spriteCount(); i++) selected.add(board.chip.spriteOffset(i) / 4);
    const phase = !(lcdc & 128) ? "LCD off" : !(lcdc & 2) ? "Sprites off" : line >= 144 ? "VBlank"
      : `Line ${line} · ${selected.size} selected`;
    info.textContent = `8 × ${board.chip.spriteHeight()} · ${phase}`;
    rows.forEach(({ paint }, i) => paint(board, selected.has(i)));
  }
  filter.onchange = () => paint(machine);
  return { paint, select(board: GameBoy, slot: number) {
    paint(board);
    rows.forEach(({ row }, i) => row.classList.toggle("gb-picked", i === slot));
    rows[slot]!.row.scrollIntoView({ block: "nearest" });
  } };
}

export function createGameBoyGraphics(root: HTMLElement, screen: HTMLCanvasElement, actions: {
  machine(): GameBoy;
  show(id: string): void;
  browse: Browse;
  until(x: number, y: number, shade: number): void;
}) {
  const panel = (id: string) => root.querySelector<HTMLElement>(`[data-workspace-panel="${id}"]`)!;
  const tiles = createTiles(panel("tiles"), actions.browse);
  function showTile(tile: number, palette = "bgp") {
    actions.show("tiles");
    tiles.select(actions.machine(), tile, palette);
  }
  const map = createMap(panel("map"), actions.browse, showTile);
  const sprites = createSprites(panel("sprites"), actions.browse, showTile);
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "gb-inspect";
  toggle.textContent = "Inspect pixel";
  toggle.title = "Select a dot on the paused P1 screen";
  const marker = root.querySelector<HTMLElement>("[data-pixel-marker]")!;
  const detail = root.querySelector<HTMLElement>("[data-pixel-inspector]")!;
  const readout = detail.querySelector("output")!;
  const until = button(detail, "pixel-until");
  const mapLink = button(detail, "dot-map"), spriteLink = button(detail, "dot-sprite");
  const tileLink = button(detail, "dot-tile"), rowLink = button(detail, "dot-row");
  let enabled = false, x = 80, y = 72;
  function refreshDot() {
    const dot = inspectGameBoyPixel(actions.machine(), x, y);
    const { cell, sprite, front, address: row } = dot;
    marker.style.left = (x + .5) / 160 * 100 + "%";
    marker.style.top = (y + .5) / 144 * 100 + "%";
    readout.textContent = `P1 (${x},${y}) · LCD ${dot.shade}` + (dot.shade === dot.projected ? "" : ` · now ${dot.projected}`);
    mapLink.hidden = !cell;
    if (cell) {
      mapLink.textContent = `${dot.layer === "window" ? "Window" : "BG"} ${address(cell.address)}`;
      mapLink.onclick = () => {
        actions.show("map");
        map.select(actions.machine(), dot.layer, cell.row * 32 + cell.column);
      };
    }
    spriteLink.hidden = !sprite;
    if (sprite) {
      spriteLink.textContent = `Sprite ${sprite.slot}${front ? "" : " (behind)"}`;
      spriteLink.onclick = () => { actions.show("sprites"); sprites.select(actions.machine(), sprite.slot); };
    }
    tileLink.hidden = rowLink.hidden = row === undefined;
    if (row !== undefined) {
      const tile = (row - 0x8000) >> 4;
      tileLink.textContent = `Tile #${tile}`;
      tileLink.onclick = () => showTile(tile, dot.palette);
      rowLink.textContent = `Row ${address(row)}`;
      rowLink.onclick = () => actions.browse(row);
    }
    until.onclick = () => actions.until(x, y, dot.shade);
  }
  function inspect(paused: boolean) {
    toggle.disabled = !paused;
    const active = enabled && paused;
    marker.hidden = detail.hidden = !active;
    toggle.setAttribute("aria-pressed", String(active));
    screen.classList.toggle("gb-picking", active);
    if (active) refreshDot();
  }
  toggle.onclick = () => { enabled = !enabled; inspect(true); screen.focus({ preventScroll: true }); };
  const tilePanel = panel("tiles");
  screen.addEventListener("pointermove", event => {
    if (toggle.disabled || !detail.hidden || !tilePanel.getClientRects().length) return;
    const point = rasterPixelAt(screen.getBoundingClientRect(), event.clientX, event.clientY, 160, 144);
    if (point) tiles.hover(inspectGameBoyPixel(actions.machine(), point.x, point.y).cell?.tile);
  });
  screen.addEventListener("pointerleave", () => tiles.hover());
  screen.addEventListener("click", event => {
    if (detail.hidden) return;
    const point = rasterPixelAt(screen.getBoundingClientRect(), event.clientX, event.clientY, 160, 144);
    if (point) { x = point.x; y = point.y; refreshDot(); }
  });
  screen.addEventListener("keydown", event => {
    if (detail.hidden || !event.key.startsWith("Arrow")) return;
    event.preventDefault();
    if (event.key === "ArrowLeft" && x > 0) x--;
    if (event.key === "ArrowRight" && x < 159) x++;
    if (event.key === "ArrowUp" && y > 0) y--;
    if (event.key === "ArrowDown" && y < 143) y++;
    refreshDot();
  });
  return { toggle, inspect, tiles: tiles.paint, map: map.paint, sprites: sprites.paint };
}
