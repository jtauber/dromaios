import type { XtIo } from "../../src/machines/8088/pc-xt/io.js";
import { xtHex as hex } from "./8088-disassembly.js";
import type { XtEventCondition } from "./xt-event-stops.js";

const buttons = ["up", "left", "right", "both"];
const causes: Record<number, string> = { 0: "modem", 1: "none", 2: "transmit", 4: "receive", 6: "line status" };

/** A click at the destination needs a movement report before its first button edge. */
export function sendXtMouse(io: Pick<XtIo, "moveMouse">, dx: number, dy: number, action: string): void {
  if (action !== "click" && action !== "double") return io.moveMouse(dx, dy, Number(action));
  io.moveMouse(dx, dy, 0);
  const clicks = action === "double" ? 2 : 1;
  for (let i = 0; i < clicks; i++) {
    io.moveMouse(0, 0, 1);
    io.moveMouse(0, 0, 0);
  }
}

/** Read the inspector from detached state. Reading RBR, IIR, LSR or MSR on the bus has side effects. */
export function describeXtSerial(state: ReturnType<XtIo["serialState"]>) {
  const { uart, mouse, remainingUs, queue, divisor, cause, status, irq } = state;
  const rate = divisor ? Math.round(115200 / divisor) + " baud" : "No baud rate";
  const parity = !(uart.lcr & 8) ? "N" : ["O", "E", "1", "0"][(uart.lcr >> 4) & 3];
  const bits = 5 + (uart.lcr & 3), stops = !(uart.lcr & 4) ? 1 : bits === 5 ? 1.5 : 2;
  const pins = ["DTR", "RTS", "OUT1", "OUT2", "Loop"].filter((_, bit) => uart.mcr & (1 << bit));
  const pending = [mouse.first, mouse.second, mouse.third].slice(0, mouse.count).map(value => hex(value, 2));
  return {
    link: `${rate} · ${bits}${parity}${stops} · IRQ4 ${irq ? "high" : "low"}`,
    registers: [
      `Divisor ${divisor} · LCR ${hex(uart.lcr, 2)}${uart.lcr & 128 ? " (DLAB)" : ""} · MCR ${hex(uart.mcr, 2)} ${pins.join(" ")}`,
      `IER ${hex(uart.ier, 2)} · IIR ${hex(cause, 2)} (${causes[cause]}) · LSR ${hex(status, 2)}${uart.overrun ? " overrun" : ""}`,
      `RBR ${hex(uart.rbr, 2)} (${uart.ready ? "unread" : "empty"}) · Buttons ${buttons[state.buttons]}`,
    ].join("\n"),
    wire: !mouse.powered ? "Mouse unpowered. The driver raises DTR and RTS to start identification."
      : !mouse.count ? "Mouse ready · line idle"
      : `On wire ${pending.join(" ")} · next byte in ${remainingUs.toLocaleString()} µs · ${queue.length} queued`,
  };
}

export function createXtSerialControls(root: HTMLElement, board: () => XtIo, actions: {
  show(panel: "serial" | "ports"): void;
  stop(condition: XtEventCondition): void;
  changed(): void;
}) {
  const at = <T extends HTMLElement>(name: string) => root.querySelector<T>(`[data-${name}]`)!;
  const screen = at("screen"), capture = at<HTMLButtonElement>("mouse-capture");
  const send = at<HTMLButtonElement>("mouse-send"), up = at<HTMLButtonElement>("mouse-up");
  const dx = at<HTMLInputElement>("mouse-x"), dy = at<HTMLInputElement>("mouse-y");
  const select = at<HTMLSelectElement>("mouse-buttons");
  let captured = false, held = 0, locked = false;
  function showCapture() {
    capture.setAttribute("aria-pressed", String(captured));
    capture.textContent = captured ? locked ? "Esc to release" : "Release mouse" : "Capture mouse";
    screen.classList.toggle("is-captured", captured);
  }
  function release() {
    if (!captured) return;
    if (held) board().moveMouse(0, 0, 0);
    captured = locked = false;
    held = 0;
    if (document.pointerLockElement === screen) document.exitPointerLock();
    showCapture();
  }
  capture.onclick = async () => {
    if (captured) return release();
    captured = true;
    screen.focus({ preventScroll: true });
    showCapture();
    // Browsers without pointer lock still deliver relative movement over the monitor.
    try { await screen.requestPointerLock?.(); } catch { /* Continue within the monitor. */ }
  };
  document.addEventListener("pointerlockchange", () => {
    if (document.pointerLockElement === screen) {
      if (!captured) { document.exitPointerLock(); return; }
      locked = true;
      showCapture();
    } else if (locked) release();
  });
  screen.addEventListener("keydown", event => {
    if (captured && event.code === "Escape") {
      event.stopImmediatePropagation(); event.preventDefault(); release();
    }
  }, true);
  screen.addEventListener("blur", release);
  screen.addEventListener("mouseleave", () => { if (!locked && held) release(); });
  screen.addEventListener("contextmenu", event => { if (captured) event.preventDefault(); });
  function input(event: MouseEvent) {
    if (!captured) return;
    event.preventDefault();
    held = event.buttons & 3;
    const move = event.type === "mousemove";
    board().moveMouse(move ? Math.round(event.movementX) : 0, move ? Math.round(event.movementY) : 0, held);
  }
  screen.addEventListener("mousedown", input);
  screen.addEventListener("mouseup", input);
  screen.addEventListener("mousemove", input);

  at("mouse-inspect").onclick = () => actions.show("serial");
  at("serial-trace").onclick = () => actions.show("ports");
  at("serial-read").onclick = () => actions.stop({ kind: "input", port: 0x3f8 });
  at("serial-irq").onclick = () => actions.stop({ kind: "interrupt", source: "intr", vector: 0x0c });
  at<HTMLFormElement>("mouse-form").onsubmit = event => {
    event.preventDefault();
    if (send.disabled) return;
    sendXtMouse(board(), dx.valueAsNumber, dy.valueAsNumber, select.value);
    actions.changed();
  };
  up.onclick = () => { board().moveMouse(0, 0, 0); actions.changed(); };
  return {
    release,
    refresh(runnable: boolean, running: boolean) {
      const connected = runnable && board().mousePowered;
      capture.disabled = !connected || !running;
      if (capture.disabled) release();
      send.disabled = up.disabled = !connected;
    },
    inspect() {
      const state = describeXtSerial(board().serialState());
      at("serial-link").textContent = state.link;
      at("serial-state").textContent = state.registers;
      at("serial-wire").textContent = state.wire;
    },
  };
}
