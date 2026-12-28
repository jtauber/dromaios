import { screenHeight, screenWidth, type C64Bus } from "../../src/machines/6510/commodore-64/bus.js";
import { c64Keys, type C64Key } from "../../src/machines/6510/commodore-64/keyboard.js";
import { c64Chord, c64Text, type C64Session } from "./c64-session.js";

// RGB swatches sampled from the PAL reference capture, indexed by VIC-II colour.
const palette = [
  0x000000, 0xffffff, 0xab3c65, 0x87f0cb, 0xb23def, 0x5ed638, 0x3a31ff, 0xffff3b,
  0xb76418, 0x814c00, 0xea79a3, 0x626262, 0x949494, 0xb2ff8d, 0x8178ff, 0xcdcdcd,
];
export function paintC64(context: CanvasRenderingContext2D, image: ImageData, pixels: Uint8Array) {
  const { data } = image;
  for (let i = 0; i < pixels.length; i++) {
    const rgb = palette[pixels[i]!]!;
    data[4*i] = rgb >>> 16; data[4*i+1] = (rgb >>> 8) & 255; data[4*i+2] = rgb & 255; data[4*i+3] = 255;
  }
  context.putImageData(image, 0, 0);
}

function screenText(bus: C64Bus) {
  const start = bus.video.screenBase(), rows = [];
  for (let row = 0; row < 25; row++) {
    let line = "";
    for (let x = 0; x < 40; x++) {
      const code = bus.videoRead(start + row * 40 + x) & 127;
      line += String.fromCharCode(code < 32 ? code + 64 : code < 64 ? code : 32);
    }
    rows.push(line.trimEnd());
  }
  return rows.join("\n");
}

const arrows: Record<string, number> = { ArrowUp: 1, ArrowDown: 2, ArrowLeft: 4, ArrowRight: 8, " ": 16 };
const short: Partial<Record<C64Key, string>> = { LeftShift: "⇧ L", RightShift: "⇧ R", Commodore: "C=", RunStop: "Stop",
  Delete: "Del", Control: "Ctrl", Return: "Ret", Right: "→", Down: "↓" };

export function createC64Screen(root: HTMLElement, current: () => C64Session | undefined,
  changed: () => void, select: (cell: number) => void) {
  const get = <T extends HTMLElement = HTMLElement>(key: string) => root.querySelector<T>(`[data-${key}]`)!;
  const canvas = get<HTMLCanvasElement>("screen"), context = canvas.getContext("2d")!;
  const image = context.createImageData(screenWidth, screenHeight);
  const mode = get<HTMLButtonElement>("input-mode"), port = get<HTMLSelectElement>("stick");
  const grid = get("keys"), error = get("input-error"), restore = get<HTMLButtonElement>("restore-key");
  const stickButtons = [...root.querySelectorAll<HTMLButtonElement>("[data-joy]")];
  const contacts = new Map<C64Key, HTMLButtonElement>();
  let enabled = false, running = false, joystick = false;
  const pointers = new Map<number, number>();
  let arrowsDown = 0;
  function drive() {
    let mask = 0;
    for (const bit of pointers.values()) mask |= bit;
    current()?.bus.setJoysticks(port.value === "1" ? mask : 0, arrowsDown | (port.value === "2" ? mask : 0));
    for (const button of stickButtons) button.setAttribute("aria-pressed", String(!!(mask & Number(button.dataset.joy))));
  }
  function release() {
    if (!pointers.size && !arrowsDown) return;
    pointers.clear(); arrowsDown = 0; drive();
  }
  function send(strokes: () => C64Key[][]) {
    if (!enabled) return;
    try {
      current()!.keyboard.send(strokes());
      error.textContent = "";
      changed();
    } catch (cause) { error.textContent = (cause as Error).message; }
  }
  for (const [row, keys] of c64Keys.entries()) {
    for (const [column, key] of keys.entries()) {
      const button = document.createElement("button");
      button.type = "button"; button.textContent = short[key] ?? key;
      button.title = `${key} · PA${row} / PB${column}`;
      button.onclick = () => send(() => [[key]]);
      contacts.set(key, button); grid.append(button);
    }
  }
  restore.onclick = () => send(() => [["Restore"]]);
  contacts.set("Restore", restore);
  port.onchange = release;
  for (const button of stickButtons) {
    button.onpointerdown = event => {
      if (!running || !enabled) return;
      button.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, Number(button.dataset.joy)); drive();
    };
    button.onlostpointercapture = event => { pointers.delete(event.pointerId); drive(); };
  }
  mode.onclick = () => {
    release(); joystick = !joystick; canvas.focus();
    mode.setAttribute("aria-pressed", String(joystick));
    mode.textContent = joystick ? "Joystick" : "Keyboard";
  };
  canvas.onkeydown = event => {
    if (!enabled || event.metaKey || event.ctrlKey || event.altKey || ["Tab", "Shift"].includes(event.key)) return;
    event.preventDefault();
    if (joystick && Object.hasOwn(arrows, event.key)) {
      if (running && !event.repeat) { arrowsDown |= arrows[event.key]!; drive(); }
    } else send(() => [c64Chord(event.key)]);
  };
  canvas.onkeyup = event => {
    if (Object.hasOwn(arrows, event.key)) { arrowsDown &= ~arrows[event.key]!; drive(); }
  };
  canvas.onpaste = event => {
    event.preventDefault(); send(() => c64Text(event.clipboardData?.getData("text/plain") ?? ""));
  };
  canvas.onblur = release;
  window.addEventListener("blur", release);
  canvas.onclick = event => {
    const video = current()?.bus.video;
    if (!video) return;
    // Like the cell inspector, use the registers at the current beam position.
    const rect = canvas.getBoundingClientRect();
    const left = 32 + video.scroll(), top = 32 + (video.inspect(0x11) & 7);
    const x = Math.floor(((event.clientX - rect.left) * screenWidth / rect.width - left) / 8);
    const y = Math.floor(((event.clientY - rect.top) * screenHeight / rect.height - top) / 8);
    if (x >= 0 && x < 40 && y >= 0 && y < 25) select(y * 40 + x);
  };
  return {
    release,
    focus() { canvas.focus({ preventScroll: true }); },
    enable(available: boolean, active: boolean) {
      enabled = available && !current()?.guiding; running = active;
      if (!running || !enabled) release();
      mode.disabled = !enabled;
      for (const button of contacts.values()) button.disabled = !enabled;
      for (const button of stickButtons) button.disabled = !enabled || !running;
    },
    draw(bus: C64Bus) {
      paintC64(context, image, bus.pixels);
      canvas.textContent = screenText(bus);
      const session = current()!;
      get("screen-status").textContent = session.diskStep ? "Tracing Drive 8"
        : session.typingTone ? "Tracing SID tone" : session.guiding ? "Tracing PRINT 6*7"
        : session.keyboard.pending ? `${session.keyboard.pending} queued`
        : !running ? "Paused" : joystick ? "Port 2 · arrows + Space" : "Type or paste";
    },
    keyboard(session: C64Session | undefined) {
      const held = session?.keyboard.held ?? [], pending = session?.keyboard.pending;
      const rows = session?.bus.cia1.inspect(0) ?? 0xff;
      for (const [i, keys] of c64Keys.entries()) {
        for (const key of keys) contacts.get(key)!.classList.toggle("scanning", !(rows & (1 << i)));
      }
      for (const [key, button] of contacts) button.setAttribute("aria-pressed", String(held.includes(key)));
      get("contacts").textContent = held.length ? "Held · " + held.join(" + ") : pending ? pending + " queued" : "No keys held";
    },
  };
}
