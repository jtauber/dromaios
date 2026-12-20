import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import { hex } from "./hex.js";
import {
  heapResourceFile, heapResourceKey as key, heapResourceLabel as label, heapResources, inspectMacHeap,
  type HeapResource, type MacHeapBlock,
} from "./mac128k-heap.js";
import type { MacHeapHistory, MacHeapChange } from "./mac128k-heap-history.js";
import { ramLong } from "./mac128k-inspection.js";
import { memoryLink } from "./memory-link.js";

const address = (n: number) => "$" + hex(n, 6);
const count = (n: number) => n.toLocaleString("en-US");

function flags({ master }: Pick<MacHeapBlock, "master">): string {
  if (!master) return "";
  return [master.locked && "Locked", master.purgeable && "Purgeable", master.resource && "Resource"]
    .filter(Boolean).join(" · ") || "—";
}

export function macHeapView(panel: HTMLElement, browse: (address: number) => void, history: MacHeapHistory,
  compare: (drive: number, fileNumber: number, resource: HeapResource) => void) {
  const zone = panel.querySelector<HTMLSelectElement>("[data-heap-zone]")!;
  const choice = panel.querySelector<HTMLSelectElement>("[data-heap-resource]")!;
  const status = panel.querySelector<HTMLElement>("[data-heap-status]")!;
  const detail = panel.querySelector<HTMLElement>("[data-heap-follow]")!;
  const map = panel.querySelector<HTMLElement>("[data-heap-map]")!;
  const list = panel.querySelector<HTMLElement>("[data-heap-blocks]")!;
  const body = list.querySelector("tbody")!;
  const link = (at: number) => memoryLink(at, browse, address(at));
  const disk = panel.querySelector<HTMLButtonElement>("[data-heap-compare]")!;
  const tools = panel.querySelector<HTMLElement>("[data-heap-tools]")!;
  const blocksButton = panel.querySelector<HTMLButtonElement>("[data-heap-show-blocks]")!;
  const historyButton = panel.querySelector<HTMLButtonElement>("[data-heap-show-history]")!;
  const total = panel.querySelector<HTMLElement>("[data-heap-count]")!;
  const clear = panel.querySelector<HTMLButtonElement>("[data-heap-clear]")!;
  const changes = panel.querySelector<HTMLElement>("[data-heap-history]")!;
  const table = changes.querySelector("table")!, empty = changes.querySelector<HTMLElement>("[data-heap-empty]")!;
  let showHistory = false;
  const stops = (["Move", "Purge", "Reload"] as const).map(event => {
    const box = panel.querySelector<HTMLInputElement>(`[data-heap-stop-${event.toLowerCase()}]`)!;
    const setting = `stopOn${event}` as const;
    box.onchange = () => { history[setting] = box.checked; };
    return { box, setting };
  });

  function state(cell: HTMLTableCellElement, state: MacHeapChange["before"]) {
    const { handle, master } = state;
    if (!master) { cell.textContent = "No handle"; return; }
    cell.append(link(handle), " → ", master.target ? link(master.target) : "Empty");
    const raw = document.createElement("div");
    raw.textContent = `$${hex(master.value, 8)} · ${flags(state)}`;
    cell.append(raw);
  }

  function renderHistory() {
    total.textContent = String(history.entries.length);
    clear.hidden = !showHistory;
    clear.disabled = !history.entries.length;
    blocksButton.setAttribute("aria-pressed", String(!showHistory));
    historyButton.setAttribute("aria-pressed", String(showHistory));
    changes.hidden = !showHistory;
    if (!showHistory) return;
    empty.hidden = !!history.entries.length;
    table.hidden = !history.entries.length;
    const body = table.tBodies[0]!;
    body.replaceChildren();
    for (const change of [...history.entries].reverse()) {
      const row = body.insertRow();
      row.insertCell().textContent = change.kind;
      row.insertCell().textContent = change.instruction;
      row.insertCell().append(link(change.after.slot));
      state(row.insertCell(), change.before);
      state(row.insertCell(), change.after);
    }
  }
  clear.onclick = () => { history.clear(); renderHistory(); };

  function centre(row: HTMLTableRowElement) {
    list.scrollTop += row.getBoundingClientRect().top - list.getBoundingClientRect().top - list.clientHeight / 2;
  }

  function segment(block: MacHeapBlock, row: HTMLTableRowElement, title: string) {
    const band = document.createElement("button");
    band.type = "button";
    band.tabIndex = -1; // Each block has a keyboard-accessible header link in the table.
    band.className = block.kind;
    band.style.flex = String(block.size);
    band.title = `${address(block.header)} · ${title} · ${count(block.size)} bytes`;
    band.onclick = () => {
      if (showHistory) {
        showHistory = false; renderHistory(); list.hidden = false;
      }
      centre(row);
      row.querySelector("button")!.focus({ preventScroll: true });
    };
    map.append(band);
    return band;
  }

  function follow(board: Mac128k, entry: HeapResource, block?: MacHeapBlock) {
    detail.hidden = false;
    detail.replaceChildren("Map slot ", link(entry.slot));
    const handle = entry.handle;
    if (!handle) { detail.append(" · No handle in the live map."); return; }
    if (handle % 2 || handle + 4 > board.ram.size) { detail.append(" · Invalid handle."); return; }
    const master = ramLong(board, handle), target = master & 0xffffff;
    detail.append(" → handle ", link(handle), " → $" + hex(master, 8));
    if (!target) { detail.append(" · Empty handle."); return; }
    if (!block) { detail.append(" · No matching relocatable block in this zone."); return; }
    if (target !== block.data) {
      const notice = document.createElement("strong");
      notice.append(" · Master points to ", target < board.ram.size ? link(target) : address(target),
        ", block data at ", link(block.data));
      detail.append(notice);
    } else detail.append(" → data ", link(target), " · header ", link(block.header), ` · ${count(block.length)} bytes`);
  }

  function render(board: Mac128k, resources: HeapResource[]) {
    const following = history.resource ? key(history.resource) : "";
    const selected = resources.find(r => key(r) === following);
    choice.value = following;
    for (const { box, setting } of stops) {
      box.disabled = !selected;
      box.checked = history[setting];
    }
    const file = selected?.handle && heapResourceFile(board, selected);
    disk.disabled = !file;
    disk.onclick = () => { if (file && selected) compare(file.drive, file.number, selected); };
    tools.hidden = !following;
    if (!following) showHistory = false;
    renderHistory();
    detail.hidden = true;
    list.hidden = map.hidden = true;
    try {
      let heap = inspectMacHeap(board, zone.value === "system" ? "system" : "application");
      if (selected?.handle && (!heap || selected.handle < heap.base || selected.handle >= heap.limit)) {
        const other = zone.value === "system" ? "application" : "system";
        const candidate = inspectMacHeap(board, other);
        if (candidate && selected.handle >= candidate.base && selected.handle < candidate.limit) {
          heap = candidate; zone.value = other;
        }
      }
      if (!heap) { status.textContent = "Waiting for the Memory Manager to initialise this zone."; return; }
      const { base, limit, current, blocks, free, largest } = heap;
      status.replaceChildren(current ? "Current zone " : "Zone ", link(base), " · trailer ", link(limit),
        ` · ${blocks.length} blocks · ${count(free)} bytes free · largest free block ${count(largest)}`);
      const byHandle = new Map(resources.map(r => [r.handle, r]));
      body.replaceChildren(); map.replaceChildren();
      map.hidden = false;
      list.hidden = showHistory;
      let active: HTMLTableRowElement | undefined;
      for (const block of blocks) {
        const { header, kind, size, handle, master, data, length } = block;
        const row = body.insertRow(), isFree = kind === "free";
        if (isFree) row.className = "is-free";
        row.insertCell().append(link(header));
        row.insertCell().textContent = count(size);
        row.insertCell().textContent = kind;
        row.insertCell().append(handle ? link(handle) : "—");
        row.insertCell().append(isFree ? "—" : link(data));
        row.insertCell().textContent = isFree ? "—" : count(length);
        const state = row.insertCell();
        if (master && master.target !== data) {
          state.className = "is-moving"; state.textContent = "Pointer mismatch";
        } else state.textContent = flags(block);
        const resource = handle && byHandle.get(handle), cell = row.insertCell();
        const band = segment(block, row, resource ? label(resource) : kind);
        if (resource) {
          const button = document.createElement("button");
          button.type = "button"; button.className = "lab-memory-link"; button.textContent = label(resource);
          button.onclick = () => {
            if (resource !== selected) history.follow(board, resource);
            render(board, resources);
          };
          cell.append(button);
          if (resource === selected) {
            row.className = "is-followed"; band.classList.add("is-followed"); active = row;
          }
        }
      }
      if (selected) follow(board, selected, blocks.find(b => b.handle === selected.handle));
      if (active && !showHistory) centre(active);
    } catch (error) { status.textContent = (error as Error).message; }
  }

  function refresh(board: Mac128k | undefined, paused: boolean) {
    if (panel.hidden) return;
    zone.disabled = choice.disabled = !board || !paused;
    if (!board || !paused) {
      detail.hidden = list.hidden = map.hidden = tools.hidden = changes.hidden = true;
      status.textContent = board ? "Pause to inspect the heap." : "Load the Macintosh ROM to inspect the heap.";
      return;
    }
    let resources: HeapResource[] = [];
    try { resources = heapResources(board); }
    catch { /* The Memory Manager can operate while a resource map is incomplete. */ }
    choice.replaceChildren(new Option("Choose resource", ""), ...resources.map(r => new Option(label(r), key(r))));
    const selected = history.resource;
    if (selected && !resources.some(r => key(r) === key(selected))) {
      choice.add(new Option(label(selected) + " (unavailable)", key(selected)));
    }
    choice.disabled = !resources.length && !selected;
    zone.onchange = () => { history.follow(); list.scrollTop = 0; render(board, resources); };
    choice.onchange = () => { history.follow(board, resources.find(r => key(r) === choice.value)); render(board, resources); };
    blocksButton.onclick = () => { showHistory = false; render(board, resources); };
    historyButton.onclick = () => { showHistory = true; render(board, resources); };
    render(board, resources);
  }
  return {
    refresh,
    select(board: Mac128k, resource: HeapResource) {
      if (!history.resource || key(resource) !== key(history.resource)) history.follow(board, resource);
      refresh(board, true);
    },
  };
}
