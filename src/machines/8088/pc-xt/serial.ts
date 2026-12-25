import { Ins8250, type Ins8250Snapshot } from "../../../components/devices/generated/ins8250.ts";
import { MicrosoftSerialMouse, type MicrosoftSerialMouseSnapshot } from "../../../components/devices/generated/microsoft-serial-mouse.ts";
import { checkUnsigned } from "../../../components/validation.ts";

interface Motion { dx: number; dy: number; buttons: number }
export interface XtSerialSnapshot {
  readonly uart: Ins8250Snapshot;
  readonly mouse: MicrosoftSerialMouseSnapshot;
  readonly remainingUs: number;
  readonly transmitTime: number;
  readonly buttons: number;
  readonly queue: readonly Readonly<Motion>[];
}

const characterUs = 7500; // 1 start + 7 data + 1 stop at 1,200 baud.
const count = (value: number) => Math.max(-128, Math.min(127, value));

function checkMotion(dx: number, dy: number, buttons: number): void {
  if (!Number.isSafeInteger(dx) || !Number.isSafeInteger(dy)) throw new RangeError("XT mouse movement requires integer counts.");
  checkUnsigned("XT mouse buttons", buttons, 3);
}

/** COM1. The mouse and UART have independent clocks. Neither waits for a guest read. */
export class XtSerial {
  readonly #uart: Ins8250;
  readonly #mouse: MicrosoftSerialMouse;
  #remainingUs = 0;
  #transmitTime = 0;
  #buttons = 0;
  readonly #queue: Motion[] = [];

  constructor(state?: XtSerialSnapshot) {
    this.#uart = new Ins8250(state?.uart);
    this.#mouse = new MicrosoftSerialMouse(state?.mouse);
    if (state !== undefined) {
      checkUnsigned("XT serial character time", state.remainingUs, characterUs);
      checkUnsigned("XT transmit time", state.transmitTime, 65535 * 12 * 16 * 625);
      checkUnsigned("XT mouse buttons", state.buttons, 3);
      if (state.mouse.powered !== this.powered || Boolean(this.#mouse.pending()) !== Boolean(state.remainingUs)
        || state.uart.busy !== Boolean(state.transmitTime) || !Array.isArray(state.queue)
        || (!this.powered && state.buttons) || (!state.remainingUs && state.queue.length)
        || (state.queue.length && state.queue.at(-1)!.buttons !== state.buttons)) {
        throw new RangeError("Inconsistent XT serial mouse state.");
      }
      this.#remainingUs = state.remainingUs;
      this.#transmitTime = state.transmitTime;
      this.#buttons = state.buttons;
      for (const { dx, dy, buttons } of state.queue) {
        checkMotion(dx, dy, buttons);
        this.#queue.push({ dx, dy, buttons });
      }
    }
  }

  get powered(): boolean { return (this.#uart.modem() & 0x13) === 3; } // DTR + RTS, outside loopback.
  get irq(): boolean { return this.#uart.irq(); }
  get active(): boolean { return this.#remainingUs > 0 || this.#transmitTime > 0; }

  snapshot(): XtSerialSnapshot {
    return { uart: this.#uart.snapshot(), mouse: this.#mouse.snapshot(), remainingUs: this.#remainingUs,
      transmitTime: this.#transmitTime, buttons: this.#buttons, queue: this.#queue.map(sample => ({ ...sample })) };
  }

  inspect() {
    return { ...this.snapshot(), status: this.#uart.status(), cause: this.#uart.cause(), divisor: this.#uart.divisor(), irq: this.irq };
  }

  reset(): void {
    this.#uart.reset();
    this.#transmitTime = 0;
    this.#disconnect();
  }

  #disconnect(): void {
    this.#mouse.power(false);
    this.#remainingUs = 0;
    this.#buttons = 0;
    this.#queue.length = 0;
  }

  read(offset: number): number { return this.#uart.read(offset); }

  write(offset: number, value: number): void {
    this.#uart.write(offset, value);
    if (offset === 4) {
      if (!this.powered) this.#disconnect();
      else {
        this.#mouse.power(true);
        if (!this.#remainingUs && this.#mouse.pending()) this.#remainingUs = characterUs;
      }
    }
    if (!this.#transmitTime) this.#startTransmit();
  }

  #startTransmit(): void {
    const clocks = this.#uart.transmitClocks();
    if (clocks) {
      this.#uart.beginTransmit();
      this.#transmitTime = clocks * 625; // 1.8432 MHz = 1152 crystal clocks per 625 µs.
    }
  }

  /** Combine movement between samples, preserving each button edge even on a short click. */
  move(dx: number, dy: number, buttons: number): void {
    checkMotion(dx, dy, buttons);
    if (!this.powered || (!dx && !dy && buttons === this.#buttons)) return;
    const tail = this.#queue.at(-1);
    if (tail && tail.buttons === buttons) {
      checkMotion(tail.dx + dx, tail.dy + dy, buttons);
      tail.dx += dx; tail.dy += dy;
    } else this.#queue.push({ dx, dy, buttons });
    this.#buttons = buttons;
    if (!this.#remainingUs) this.#nextCharacter();
  }

  #nextCharacter(): void {
    const sample = this.#queue[0];
    if (!this.#mouse.pending() && sample) {
      const dx = count(sample.dx), dy = count(sample.dy);
      this.#mouse.report(dx & 255, dy & 255, Boolean(sample.buttons & 1), Boolean(sample.buttons & 2));
      sample.dx -= dx; sample.dy -= dy;
      if (!sample.dx && !sample.dy) this.#queue.shift();
    }
    this.#remainingUs = this.#mouse.pending() ? characterUs : 0;
  }

  /** The XT clock visits each whole microsecond. Only a completed character can change IRQ4 here. */
  advanceMicrosecond(): boolean {
    let changed = false;
    if (this.#transmitTime && (this.#transmitTime -= 1152) <= 0) {
      this.#transmitTime = 0;
      this.#uart.endTransmit();
      this.#startTransmit();
      changed = true;
    }
    if (this.#remainingUs && --this.#remainingUs === 0) {
      if (this.#uart.divisor() === 96 && (this.#uart.format() & 0x0f) === 2) {
        this.#uart.receive(this.#mouse.data());
        changed = true;
      }
      this.#mouse.sent();
      this.#nextCharacter();
    }
    return changed;
  }
}
