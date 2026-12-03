import { checkUnsigned } from "../../../components/validation.ts";
import { checkMachineSnapshot } from "../../snapshot.ts";

export interface M0110State {
  readonly held: readonly number[];
  readonly transitions: readonly number[];
  readonly command: number | null;
  readonly waitFrames: number;
}

function checkKey(code: number): void {
  checkUnsigned("M0110 key transition", code, 0x75);
  if (!(code & 1) || [0x15, 0x6b, 0x6d].includes(code)) throw new RangeError("Unknown U.S. M0110 key.");
}

/** The keyboard retains switch transitions until the Mac asks for one. */
export class M0110 {
  readonly #held = new Set<number>();
  #transitions: number[] = [];
  #command: number | null = null;
  #waitFrames = 0;

  constructor(state?: M0110State) {
    if (state === undefined) return;
    checkMachineSnapshot(state, ["held", "transitions", "command", "waitFrames"]);
    if (!Array.isArray(state.held) || !Array.isArray(state.transitions)) throw new TypeError("Invalid M0110 keys.");
    for (const key of state.held) { checkKey(key); this.#held.add(key); }
    if (this.#held.size !== state.held.length) throw new RangeError("Repeated held M0110 key.");
    for (const byte of state.transitions) {
      checkUnsigned("M0110 transition byte", byte, 255);
      checkKey(byte & 0x7f);
    }
    if (state.command !== null) checkUnsigned("M0110 command", state.command, 255);
    checkUnsigned("M0110 inquiry timeout", state.waitFrames, state.command === 0x10 ? 15 : 0);
    this.#transitions = [...state.transitions];
    this.#command = state.command;
    this.#waitFrames = state.waitFrames;
  }

  snapshot(): M0110State {
    return { held: [...this.#held], transitions: [...this.#transitions], command: this.#command, waitFrames: this.#waitFrames };
  }

  held(code: number): boolean { return this.#held.has(code); }

  setKey(code: number, down: boolean): void {
    checkKey(code);
    if (this.#held.has(code) === down) return;
    if (down) this.#held.add(code);
    else this.#held.delete(code);
    this.#transitions.push(down ? code : code | 0x80);
  }

  request(command: number | null): void {
    this.#command = command;
    this.#waitFrames = command === 0x10 ? 15 : 0;
  }

  verticalBlank(): void { if (this.#waitFrames) this.#waitFrames--; }

  reply(): number | undefined {
    let byte: number;
    switch (this.#command) {
      case 0x10: // Inquiry waits up to a quarter second for the next switch transition.
        if (!this.#transitions.length && this.#waitFrames) return;
        byte = this.#transitions.shift() ?? 0x7b;
        break;
      case 0x14: byte = this.#transitions.shift() ?? 0x7b; break; // Instant
      case 0x16:
        this.#transitions = [...this.#held]; // The new scan after reset sees any held switches.
        byte = 0x09;
        break;
      case 0x36: byte = 0x7d; break; // Self-test passed
      default: return;
    }
    this.request(null);
    return byte;
  }
}
