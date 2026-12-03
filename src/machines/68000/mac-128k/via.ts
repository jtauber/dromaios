import { MacVia, type MacViaSnapshot } from "../../../components/devices/generated/mac-via.ts";
import { M0110, type M0110State } from "./keyboard.ts";

type TimerFields = "t2" | "t2_low" | "t2_pending" | "t2_armed";
type MouseFields = "button_down" | "x2" | "y2";
type ShiftFields = "shift_pending" | "shift_clocks" | "shift_byte";
type BoardViaState = MacViaSnapshot & { readonly keyboard: M0110State };
export type EarlierVia = Omit<MacViaSnapshot, ShiftFields | MouseFields | TimerFields> &
  Partial<Pick<BoardViaState, ShiftFields | MouseFields | TimerFields | "keyboard">>;

/** Older boards recorded the timer, mouse and keyboard fields in successive versions. */
function restoreRegisters(state: EarlierVia): MacViaSnapshot {
  for (const fields of [["t2", "t2_low", "t2_armed", "t2_pending"], ["button_down", "x2", "y2"],
    ["shift_pending", "shift_clocks", "shift_byte", "keyboard"]]) {
    if (fields.some(key => key in state) && !fields.every(key => key in state)) {
      throw new TypeError(`Incomplete VIA state. Expected ${fields.join(", ")} together.`);
    }
  }
  const { keyboard, ...registers } = state;
  return { t2: 0, t2_low: 0, t2_pending: false, t2_armed: false, button_down: false, x2: false, y2: false,
    shift_pending: false, shift_byte: 0, shift_clocks: 0, ...registers };
}

/** Connect the external-clock shift modes of the VIA to the M0110. */
export class MacBoardVia extends MacVia {
  readonly #keyboard: M0110;

  constructor(state?: BoardViaState | EarlierVia) {
    super(state && restoreRegisters(state));
    this.#keyboard = new M0110(state?.keyboard);
  }

  override snapshot(): BoardViaState { return { ...super.snapshot(), keyboard: this.#keyboard.snapshot() }; }
  override reset(): void { super.reset(); this.#keyboard.request(null); }
  keyHeld(code: number): boolean { return this.#keyboard.held(code); }

  setKey(code: number, down: boolean): void {
    this.#keyboard.setKey(code, down);
    this.#clockReply();
  }

  override verticalBlank(): void {
    super.verticalBlank();
    this.#keyboard.verticalBlank();
    this.#clockReply();
  }

  override write(address: number, value: number): void | "bus-error" {
    const abortCommand = address === 11 && this.shiftMode() === 0x1c && (value & 0x1c) !== 0x1c && this.shifting();
    const result = super.write(address, value);
    if (address === 10 && this.shiftMode() === 0x1c) this.#keyboard.request(value);
    if (address === 11) {
      if (abortCommand || !this.shiftMode()) this.#keyboard.request(null);
      this.#clockReply();
    }
    return result;
  }

  #clockReply(): void {
    if (this.shiftMode() !== 0x0c) return;
    const byte = this.#keyboard.reply();
    if (byte !== undefined) this.beginShift(byte);
  }
}
