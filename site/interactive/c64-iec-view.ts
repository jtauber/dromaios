import { hex } from "./6502-disassembly.js";
import type { createC64Debugger } from "./c64-debugger.js";
import { fileByte, inspectD64 } from "./c64-files.js";
import { iecCommand, wires, type IecDirection, type IecEdge, type IecTransfer } from "./c64-iec.js";
import { decodeIecStops, describeIecStop, iecByteStop, iecDirection, type IecCondition, type IecWire } from "./c64-iec-stops.js";
import type { C64Session } from "./c64-session.js";
import { createEventStopList } from "./event-stop-list.js";
import { parseMemoryAddress } from "./memory-window.js";

const signals = Object.keys(wires) as IecWire[];
const levels = (lines: number) => signals.map(key => key + " " + Number(!!(lines & wires[key]))).join("  ");
const changed = (edge: IecEdge) => signals.filter(key => (edge.before.lines ^ edge.lines) & wires[key]);
const endpoint = (edge: IecEdge) => edge.source === "c64" ? "C64" : "1541";

function describe(data: IecTransfer) {
  const offset = " +$" + hex(data.offset);
  const title = data.direction === "command" ? "Command" : iecDirection[data.direction] +
    (data.name ? " " + data.name : data.channel === null ? "" : " ch" + data.channel);
  return title + offset;
}

function row(edge: IecEdge, bytes: boolean) {
  const at = String(edge.clock).padStart(10) + "  ";
  if (bytes && edge.byte) {
    const byte = edge.byte;
    return at + describe(byte).padEnd(21) + "  $" + hex(byte.value, 2) +
      (byte.direction === "command" ? "  " + iecCommand(byte.value) : byte.eoi ? "  EOI" : "");
  }
  const action = edge.bit ? "Bit " + edge.bit.bits + " = " + (edge.lines & wires.DATA)
    : edge.byte ? "ACK $" + hex(edge.byte.value, 2) : changed(edge).join(" ");
  return at + endpoint(edge).padEnd(5) + "  " + levels(edge.lines) + "  " + action;
}

// Draw the actual wire levels up to this transition. A checkpoint in the
// middle of a byte must show only the bits already seen by the listener.
function drawScope(svg: SVGSVGElement, edges: readonly IecEdge[], selected: IecEdge) {
  const end = edges.indexOf(selected);
  let start = end;
  if (selected.bit || selected.byte) {
    while (start && start > end - 48 && edges[start]!.before.phase !== "ready") start--;
  } else start = Math.max(0, end - 24);
  const history = edges.slice(start, end + 1);
  const origin = history[0]!.clock;
  const x = (edge: IecEdge) => 57 + 555 * (edge.clock - origin) / Math.max(1, selected.clock - origin);
  svg.replaceChildren();
  function add(tag: "path" | "text", attrs: Record<string, string | number>, text = "") {
    const element = document.createElementNS(svg.namespaceURI, tag);
    for (const [k, value] of Object.entries(attrs)) element.setAttribute(k, String(value));
    element.textContent = text;
    svg.append(element);
  }
  for (const edge of history) {
    if (!edge.bit) continue;
    add("path", { d: "M" + x(edge) + " 15V89", stroke: "#425779", "stroke-dasharray": "2 3" });
    add("text", { x: x(edge), y: 13, fill: "#ffda7a", "text-anchor": "middle" }, String(edge.lines & wires.DATA));
  }
  signals.forEach((name, i) => {
    const colour = ["#d0b1ff", "#91cfff", "#8ce1ba"][i]!;
    const y = (value: number) => 21 + i * 25 + (value & wires[name] ? 0 : 13);
    add("text", { x: 7, y: 32 + 25 * i, fill: colour }, name);
    let path = "M44 " + y(history[0]!.before.lines);
    for (const edge of history) path += "H" + x(edge) + "V" + y(edge.lines);
    add("path", { d: path + "H634", stroke: colour, fill: "none", "stroke-width": 1.8 });
  });
  svg.setAttribute("aria-label", "IEC clocks " + origin + " to " + selected.clock + ". " + row(selected, !!selected.byte));
}

export function createIecView(root: HTMLElement, watches: ReturnType<typeof createC64Debugger>["iec"],
  files: (name: string, offset: number) => void) {
  const at = <T extends Element = HTMLElement>(key: string) => root.querySelector<T>(`[data-iec-${key}]`)!;
  const button = (key: string) => at<HTMLButtonElement>(key);
  const stops = at<HTMLDetailsElement>("stops");
  function revealStops() {
    stops.open = true;
    stops.scrollIntoView({ block: "nearest" });
  }
  const list = createEventStopList<IecCondition>(root, {
    storageKey: "dromaios:c64:iec:1", key: describeIecStop, describe: describeIecStop,
    values: watches.values, set: watches.set, decode: decodeIecStops,
  });
  const kind = at<HTMLSelectElement>("kind"), phase = at<HTMLSelectElement>("phase");
  const value = at<HTMLInputElement>("value"), offset = at<HTMLInputElement>("offset");
  function fields() {
    const wire = Object.hasOwn(wires, kind.value);
    at("edge").hidden = !wire;
    phase.hidden = at("offset-label").hidden = wire;
    at("byte-label").hidden = wire || phase.value !== "0";
    at("error").textContent = "";
  }
  kind.onchange = phase.onchange = fields;
  at("form").onsubmit = event => {
    event.preventDefault();
    try {
      if (Object.hasOwn(wires, kind.value)) {
        list.add({ kind: "edge", wire: kind.value as IecWire, high: at<HTMLSelectElement>("edge").value === "high" });
      } else {
        const stream = { direction: kind.value as IecDirection,
          ...(offset.value && { offset: parseMemoryAddress(offset.value, 0x2ffff) }) };
        if (phase.value !== "0") list.add({ ...stream, kind: "bit", bits: Number(phase.value) });
        else list.add({ ...stream, kind: "byte", ...(value.value && { value: parseMemoryAddress(value.value, 255) }) });
      }
      at("error").textContent = "";
    } catch (error) { at("error").textContent = (error as Error).message; }
  };

  let session: C64Session | undefined;
  let active: IecEdge | undefined, latest: IecEdge | undefined;
  let displayed: IecEdge | undefined;
  let bytes = true, page = 0;
  const pageSize = 24;
  const history = () => session?.iec?.edges ?? [];
  function action(label: string, point: IecCondition) {
    const control = document.createElement("button");
    control.type = "button";
    control.textContent = label;
    control.title = describeIecStop(point);
    control.onclick = () => { list.add(point); revealStops(); };
    at("actions").append(control);
  }
  function showFileLink() {
    const file = button("file"), disk = session?.bus.drive?.disk;
    const data = displayed && session?.iec?.fileTransfer(displayed);
    file.hidden = true;
    file.onclick = null;
    if (!data || !disk) return;
    const matches = inspectD64(disk).files.filter(f => f.name === data.name);
    if (matches.length !== 1 || !fileByte(matches[0]!, data.offset)) return;
    file.hidden = false;
    file.textContent = "Files ↗";
    file.onclick = () => files(data.name, data.offset);
  }
  function draw() {
    const edges = history();
    const rows = bytes ? edges.filter(edge => edge.byte) : edges;
    const total = rows.length;
    button("bytes").setAttribute("aria-pressed", String(bytes));
    button("signals").setAttribute("aria-pressed", String(!bytes));
    const selected = active ?? rows[total - 1];
    const end = total - page * pageSize, start = Math.max(0, end - pageSize);
    button("older").disabled = !start;
    button("newer").disabled = page === 0;
    at("range").textContent = total ? `${total - end + 1}–${total - start} of ${total} · PAL clocks` : "No acknowledged bytes yet";
    const output = at("rows"), scroll = output.scrollTop;
    output.replaceChildren();
    for (const edge of rows.slice(start, end).reverse()) {
      const control = document.createElement("button");
      control.type = "button";
      control.setAttribute("aria-pressed", String(selected === edge));
      control.textContent = row(edge, bytes);
      control.onclick = () => { active = edge; draw(); };
      output.append(control);
    }
    output.scrollTop = scroll;
    const svg = at<SVGSVGElement>("scope");
    displayed = selected;
    showFileLink();
    at("actions").replaceChildren();
    at("description").textContent = "";
    svg.replaceChildren();
    if (!selected) return;
    drawScope(svg, edges, selected);
    const data = selected.byte ?? selected.bit;
    at("description").textContent = data ? describe(data) + (selected.byte ? " · $" + hex(data.value, 2) + " ACK"
      : " · " + data.bits + "/8 bits") : endpoint(selected) + " · " + levels(selected.lines);
    if (data) {
      if (selected.byte) {
        action("Stop on this byte", iecByteStop(data));
        action("Stop halfway", iecByteStop(data, 4));
      } else action("Stop on this bit", iecByteStop(data, data.bits));
    }
    if (!bytes) for (const wire of changed(selected)) {
      const point = { kind: "edge", wire, high: !!(selected.lines & wires[wire]) } as const;
      action("Stop when " + describeIecStop(point), point);
    }
  }
  function select(edge?: IecEdge, byteList = !!edge?.byte) {
    bytes = byteList;
    const rows = bytes ? history().filter(e => e.byte) : history();
    active = edge && rows.includes(edge) ? edge : undefined;
    page = active ? Math.floor((rows.length - 1 - rows.indexOf(active)) / pageSize) : 0;
    draw();
    at("rows").scrollTop = at("rows").querySelector<HTMLElement>("[aria-pressed=true]")?.offsetTop ?? 0;
  }
  button("bytes").onclick = () => select(active, true);
  button("signals").onclick = () => select(active, false);
  button("latest").onclick = () => select(undefined, bytes);
  button("older").onclick = () => { page++; draw(); at("rows").scrollTop = 0; };
  button("newer").onclick = () => { page--; draw(); at("rows").scrollTop = 0; };
  return {
    select,
    showStops: revealStops,
    refresh(current: C64Session | undefined, running: boolean) {
      const monitor = current?.iec;
      at("levels").textContent = monitor ? levels(monitor.state.lines) : "Connect the 1541 in Drive 8.";
      at("status").textContent = !monitor ? "" : running ? "Recording. Pause to inspect the trace." :
        !monitor.edges.length ? "Waiting for the first signal change." : "";
      at("trace").hidden = running || !monitor?.edges.length;
      const last = monitor?.edges.at(-1);
      const changed = current !== session || latest !== last;
      session = current;
      if (running) return;
      latest = last;
      if (changed && last) {
        root.scrollTop = 0;
        const sample = watches.hit ?? (monitor?.state.bits ? last : monitor?.edges.filter(e => e.byte).at(-1) ?? last);
        select(sample);
      } else showFileLink(); // A disk exchange can leave the entire cable trace unchanged.
    },
  };
}
