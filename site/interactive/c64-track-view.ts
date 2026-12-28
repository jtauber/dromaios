import { fields, locateByte, sectorOffset, trackByte, trackCell, trackLayout,
  type D64, type D64Sector, type TrackField } from "../../src/machines/6502/commodore-1541/disk.js";
import { hex } from "./6502-disassembly.js";
import type { createDriveDebugger } from "./c64-drive-debugger.js";
import { matchingBuffer, sectorBuffer } from "./c64-file-stops.js";
import { inspectD64, sectorLabel } from "./c64-files.js";
import { codePair, inspectSector } from "./c64-gcr.js";
import type { C64Session } from "./c64-session.js";
import { decodeTrackStops, describeTrackStop, trackEventDetail, type TrackCondition } from "./c64-track.js";
import { createEventStopList } from "./event-stop-list.js";

const byte = (value: number) => "$" + hex(value, 2);
const binary = (value: number) => value.toString(2).padStart(5, "0");
const names = { headerSync: "Header SYNC", header: "Header", headerGap: "Gap", dataSync: "Data SYNC", data: "Data", gap: "Gap" };
const parts = Object.keys(names) as TrackField[];
function totals(reads: number, writes: number) {
  return `${reads} read${reads === 1 ? "" : "s"} · ${writes} write${writes === 1 ? "" : "s"}`;
}

function button(label: string, action: () => void, selected?: boolean) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = label;
  if (selected !== undefined) b.setAttribute("aria-pressed", String(selected));
  b.onclick = action;
  return b;
}

export function createTrackView(root: HTMLElement, stops: ReturnType<typeof createDriveDebugger>["track"],
  file: (name: string, offset: number) => void, memory: (address: number) => void) {
  const at = <T extends HTMLElement = HTMLElement>(key: string) => root.querySelector<T>(`[data-gcr-${key}]`)!;
  const control = (key: string) => at<HTMLButtonElement>(key);
  const tracks = at<HTMLSelectElement>("track"), sectors = at<HTMLSelectElement>("sector"), index = at<HTMLInputElement>("index");
  const pages = root.querySelectorAll<HTMLButtonElement>("[data-gcr-page]");
  const map = sectorMap(at("grid"), at("hover"), (track, sector) => jump(track, trackByte(track, sector, "data")));
  for (let t = 1; t <= 35; t++) tracks.add(new Option(String(t)));
  let session: C64Session | undefined, follow = true, track = 18, cursor = 0;
  let cache: { disk: D64; write?: D64Sector; track: number; bytes: Uint8Array } | undefined;

  function page(key: string) {
    for (const tab of pages) {
      const current = tab.dataset.gcrPage!;
      tab.setAttribute("aria-pressed", String(current === key));
      at(current).hidden = current !== key;
    }
  }
  for (const tab of pages) tab.onclick = () => { page(tab.dataset.gcrPage!); draw(); };
  const list = createEventStopList<TrackCondition>(root, {
    storageKey: "dromaios:c64:track-stops:1", key: describeTrackStop, describe: describeTrackStop,
    values: stops.values, set: stops.set, decode: decodeTrackStops, changed: () => page("stops"),
  });
  function jump(t: number, position: number) {
    follow = false;
    track = t;
    const length = trackLayout(t)!.length;
    cursor = (position + length) % length;
    draw();
  }
  function select(point: TrackCondition) {
    const { track: t, sector } = point;
    const field = point.kind === "sync" ? point.field === "header" ? "headerSync" : "dataSync"
      : point.kind === "ready" ? point.field : "data";
    jump(t, trackByte(t, sector, field, point.kind === "ready" ? point.offset : 0));
  }
  control("follow").onclick = () => { follow = !follow; draw(); };
  control("prev").onclick = () => jump(track, cursor - 16);
  control("next").onclick = () => jump(track, cursor + 16);
  tracks.onchange = () => jump(+tracks.value, trackByte(+tracks.value, 0, "data"));
  sectors.onchange = () => jump(track, trackByte(track, +sectors.value, "data"));
  function go() {
    const n = parseInt(index.value, 16);
    if (/^[0-9a-f]{1,4}$/i.test(index.value) && n < trackLayout(track)!.length) jump(track, n);
    index.value = hex(cursor);
  }
  index.onchange = go;
  index.onkeydown = e => { if (e.key === "Enter") { go(); index.blur(); } };

  function linkPayload(block: D64Sector, offset: number, value: number) {
    const disk = session!.bus.drive!.disk!, directory = inspectD64(disk);
    const base = sectorOffset(track, block.sector);
    at("byte").textContent = sectorLabel(block) + " +" + byte(offset) + " = " + byte(value) + " · image $" + hex(base + offset, 5);
    const link = control("file"), buffer = control("buffer");
    link.hidden = true;
    for (const entry of directory.files) {
      if (entry.issues.length || offset < 2) continue;
      const part = entry.chain.find(b => b.imageOffset === base && offset - 2 < b.length);
      if (!part || directory.files.filter(f => f.name === entry.name).length !== 1) continue;
      const position = part.fileOffset + offset - 2;
      link.textContent = entry.name + " +$" + hex(position);
      link.hidden = false;
      link.onclick = () => file(entry.name, position);
      break;
    }
    const job = sectorBuffer(session!.bus, directory.image, { ...block, imageOffset: base });
    const seen = session!.track?.activity.get(sectorLabel(block))?.reads;
    const start = job ?? (seen ? matchingBuffer(session!.bus.drive!, directory.image, base) : undefined);
    buffer.hidden = start === undefined;
    if (start !== undefined) {
      buffer.textContent = (job === undefined ? "Matches 1541 $" : "1541 $") + hex(start + offset);
      buffer.onclick = () => memory(start + offset);
    }
    at("location").hidden = false;
  }

  function detail(bytes: Uint8Array, block: ReturnType<typeof locateByte>) {
    const { sector, field, offset } = block;
    const { header, data, headerValid, dataValid } = inspectSector(bytes, block);
    const h = header.decoded;
    at("checks").textContent = h && data.decoded
      ? "Header " + Array.from(h, v => hex(v, 2)).join(" ") + " · XOR " + byte(h[1]!) + (headerValid ? " ✓" : " failed") +
        " · Data XOR " + byte(data.decoded[257]!) + (dataValid ? " ✓" : " failed")
      : "Invalid GCR code";
    const area = field === "header" || field === "headerSync" ? "header" : "data";
    const target = { track, sector };
    control("sync").textContent = names[area] + " SYNC";
    control("sync").onclick = () => list.add({ ...target, kind: "sync", field: area });
    control("decoded").onclick = () => list.add({ ...target, kind: "decoded" });
    control("written").onclick = () => list.add({ ...target, kind: "written" });
    const ready = control("ready");
    ready.disabled = field !== "data" && field !== "header";
    ready.onclick = () => list.add({ ...target, kind: "ready", field: area, offset });
    at("location").hidden = true;
    const group = at("group"), pair = at("pair");
    group.textContent = names[field] + " +$" + hex(offset);
    pair.textContent = "";
    if (field !== "data" && field !== "header") {
      pair.textContent = field.endsWith("Sync") ? "Ten consecutive ones hold the byte counter at zero." : "Filler between fields";
      return;
    }
    const { decoded, encoded, start } = field === "header" ? header : data;
    if (!decoded) return;
    const first = Math.floor(offset / 5) * 5;
    const chosen = first / 5 * 4 + Math.min(offset % 5, 3);
    group.append(" · " + Array.from(encoded.subarray(first, first + 5), v => hex(v, 2)).join(" ") + " → ");
    for (let i = first / 5 * 4; i < first / 5 * 4 + 4; i++) {
      group.append(button(hex(decoded[i]!, 2), () => jump(track, start + codePair(encoded, i).offset), i === chosen));
    }
    const codes = codePair(encoded, chosen);
    const source = encoded.subarray(codes.offset, codes.offset + 2);
    const bits = Array.from(source, v => v.toString(2).padStart(8, "0")).join("");
    const mark = document.createElement("strong");
    mark.textContent = binary(codes.high) + " " + binary(codes.low);
    const code = document.createElement("span");
    code.append(bits.slice(0, codes.shift), mark, bits.slice(codes.shift + 10));
    pair.append(Array.from(source, byte).join(" "), code, "→ " + byte(decoded[chosen]!));
    if (field === "data" && chosen > 0 && chosen <= 256) linkPayload(target, chosen - 1, decoded[chosen]!);
    else {
      const label = field === "header" ? ["Marker", "Checksum", "Sector", "Track", "ID", "ID", "Pad", "Pad"][chosen]
        : chosen === 0 ? "Marker" : chosen === 257 ? "Checksum" : "Pad";
      pair.append(" · " + label);
    }
  }

  function draw() {
    const unit = session?.bus.drive, disk = unit?.disk, log = session?.track;
    at("content").hidden = !disk;
    at("map").hidden = !disk || pages[0]!.getAttribute("aria-pressed") !== "true";
    const signals = at("signals");
    if (!disk || !log) {
      cache = undefined;
      signals.textContent = at("head").textContent = "Mount a disk in Drive 8.";
      return;
    }
    const live = trackLayout(unit.track) && !unit.changing;
    const cell = live ? trackCell(unit.track, unit.position) : undefined;
    const head = cell === undefined ? undefined : cell >> 3;
    at("head").textContent = unit.changing ? "Changing disk…" : "Head " + unit.track +
      (head === undefined ? " · no track" : "/" + unit.sector + " · $" + hex(head) + " bit " + (7 - (cell! & 7))) +
      (unit.motor ? unit.writtenBits ? " · writing" : " · spinning" : " · stopped");
    if (follow && head !== undefined) { track = unit.track; cursor = head; }
    control("follow").setAttribute("aria-pressed", String(follow));
    if (cache?.disk !== disk || cache.track !== track || cache.write !== disk.lastWrite) {
      cache = { disk, track, write: disk.lastWrite, bytes: disk.encodedTrack(track) };
    }
    const bytes = cache.bytes, layout = trackLayout(track)!;
    const block = locateByte(track, cursor);
    if (sectors.length !== layout.sectors) {
      sectors.replaceChildren(...Array.from({ length: layout.sectors }, (_, i) => new Option(String(i))));
    }
    tracks.value = String(track);
    sectors.value = String(block.sector);
    if (document.activeElement !== index) index.value = hex(cursor);
    at("geometry").textContent = "Zone " + layout.zone + " · " + bytes.length.toLocaleString("en-US") + " bytes/turn";
    const rows = [];
    for (let row = -1; row <= 1; row++) {
      const start = (cursor - cursor % 16 + row * 16 + bytes.length) % bytes.length;
      const label = document.createElement("span");
      label.textContent = "$" + hex(start);
      rows.push(label);
      for (let n = 0; n < 16; n++) {
        const pos = (start + n) % bytes.length;
        const { field } = locateByte(track, pos);
        const b = button(hex(bytes[pos]!, 2), () => jump(track, pos), pos === cursor);
        b.dataset.field = field;
        b.title = "$" + hex(pos) + " · " + names[field];
        if (unit.track === track && pos === head) b.className = "gcr-head";
        rows.push(b);
      }
    }
    at("window").replaceChildren(...rows);
    at("fields").replaceChildren(...parts.map(field => {
      const b = button(names[field], () => jump(track, trackByte(track, block.sector, field)), field === block.field);
      b.dataset.field = field;
      return b;
    }));
    detail(bytes, block);
    if (!at("map").hidden) {
      map(disk, log, block, live ? sectorLabel({ track: unit.track, sector: unit.sector! }) : "");
      const count = log.activity.get(sectorLabel(block));
      at("stats").textContent = sectorLabel(block) + " · " + totals(count?.reads ?? 0, count?.writes ?? 0);
    }
    if (!signals.hidden) {
      signals.replaceChildren(...log.recent.slice().reverse().map(e => button(trackEventDetail(e), () => select(e))));
      if (!log.recent.length) signals.textContent = "No GCR signals yet.";
    }
  }
  return {
    select,
    refresh(current: C64Session | undefined) { session = current; draw(); },
  };
}

// Keep the grid stable under the pointer while the head moves. Tracks run
// across the panel, so the four recording zones end on different rows.
function sectorMap(grid: HTMLElement, hover: HTMLElement, select: (track: number, sector: number) => void) {
  const tiles = new Map<string, HTMLButtonElement>();
  function label(value: string) {
    const span = document.createElement("span");
    span.textContent = value;
    grid.append(span);
  }
  label("T");
  for (let t = 1; t <= 35; t++) label(t === 1 || t % 5 === 0 ? String(t) : "");
  for (let s = 0; s < 21; s++) {
    label(String(s));
    for (let t = 1; t <= 35; t++) {
      if (s >= trackLayout(t)!.sectors) { label(""); continue; }
      const key = sectorLabel({ track: t, sector: s });
      const tile = button("", () => select(t, s));
      tile.tabIndex = -1;
      tile.setAttribute("aria-label", "Track " + t + " sector " + s);
      tile.onkeydown = event => {
        const x = Number(event.key === "ArrowRight") - Number(event.key === "ArrowLeft");
        const y = Number(event.key === "ArrowDown") - Number(event.key === "ArrowUp");
        if (!x && !y) return;
        event.preventDefault();
        tiles.get(sectorLabel({ track: t + x, sector: s + y }))?.focus();
      };
      tile.onmouseenter = tile.onfocus = () => { hover.textContent = tile.title; };
      tile.onmouseleave = tile.onblur = () => { hover.textContent = ""; };
      grid.append(tile);
      tiles.set(key, tile);
    }
  }
  let previous: D64 | undefined, selected = "", head = "";
  return (disk: D64, log: NonNullable<C64Session["track"]>, block: D64Sector, current: string) => {
    if (previous !== disk) {
      hover.textContent = "";
      for (const [key, tile] of tiles) {
        delete tile.dataset.usage;
        tile.title = key + " · no transfers";
      }
      previous = disk;
    }
    for (const [key, a] of log.activity) {
      const tile = tiles.get(key)!;
      tile.dataset.usage = a.reads && a.writes ? "both" : a.reads ? "read" : "write";
      tile.title = trackEventDetail(a.last) + " · " + totals(a.reads, a.writes);
    }
    tiles.get(head)?.classList.remove("gcr-head");
    const old = tiles.get(selected);
    if (old) { old.tabIndex = -1; old.removeAttribute("aria-pressed"); }
    head = current;
    selected = sectorLabel(block);
    tiles.get(head)?.classList.add("gcr-head");
    const tile = tiles.get(selected)!;
    tile.tabIndex = 0;
    tile.setAttribute("aria-pressed", "true");
  };
}
