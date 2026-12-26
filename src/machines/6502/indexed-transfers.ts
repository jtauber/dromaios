/** Recover indexed peripheral reads omitted from the instruction-level 6502 record.
 * The CPU may address the original page before it corrects the high byte.
 * A VIA can acknowledge an interrupt on that provisional read.
 */
export class IndexedTransfers {
  cycle = 0;
  #opcode = 0;
  #basePage = 0;

  begin() {
    this.cycle = this.#opcode = this.#basePage = 0;
  }

  read(byte: number) {
    if (this.cycle === 1) this.#opcode = byte;
    const indirectY = (this.#opcode & 0x1f) === 0x11;
    if (this.cycle === (indirectY ? 4 : 3)) this.#basePage = byte;
  }

  /** Return the discarded address, if any. The real transfer is at cycle. */
  next(address: number, store: boolean): number | undefined {
    const cycle = ++this.cycle;
    if (cycle < 4 || cycle > 5) return;
    const mode = this.#opcode & 0x1f;
    if (mode === 0x01 && cycle === 4) {
      this.cycle++; // (zp,X) already spent an extra clock in zero page.
      return;
    }
    const absolute = mode === 0x19 || (mode & 0x1c) === 0x1c;
    if (!(absolute && cycle === 4 || mode === 0x11 && cycle === 5)) return;
    const provisional = (this.#basePage << 8) | (address & 255);
    if (store || mode === 0x1e || provisional !== address) {
      this.cycle++;
      return provisional;
    }
  }
}
