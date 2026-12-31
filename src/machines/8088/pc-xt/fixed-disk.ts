import { IbmXtFixedDisk } from "../../../components/devices/generated/ibm-xt-fixed-disk.ts";
import type { IbmXtFixedDiskSnapshot } from "../../../components/devices/generated/ibm-xt-fixed-disk.ts";
import { checkUnsigned } from "../../../components/validation.ts";

const sectorSize = 512;
const trackSize = 17 * sectorSize;
const tracks = 306 * 4;
export const xtFixedDiskSize = tracks * trackSize;
export { tracks as xtFixedDiskTracks, trackSize as xtFixedDiskTrackSize, sectorSize as xtFixedDiskSectorSize };

export interface XtFixedDiskView {
  readonly length: number;
  /** Accepted sectors since mount or restore. Partial transfers live only in the controller buffer. */
  readonly lastWrite?: XtSectorCommit;
  at(index: number): number | undefined;
  slice(start: number, end: number): Uint8Array;
}

export interface XtSectorCommit {
  readonly medium: object;
  readonly number: number;
  readonly offset: number;
  readonly before: readonly number[];
}

export interface XtFixedDiskSnapshot {
  readonly controller: IbmXtFixedDiskSnapshot;
  readonly page: number;
  readonly buffer: readonly number[];
  readonly tracks: readonly (readonly number[] | null)[] | null;
}

function restoreBytes(bytes: readonly number[], size: number): Uint8Array {
  if (!Array.isArray(bytes) || bytes.length !== size) throw new RangeError("Invalid XT fixed disk block.");
  for (const byte of bytes) checkUnsigned("XT fixed disk byte", byte, 255);
  return Uint8Array.from(bytes);
}

/** The controller owns CHS and transfer timing. The board owns the DMA page, sector buffer and private disk copy. */
export class XtFixedDisk {
  readonly controller: IbmXtFixedDisk;
  page: number;
  readonly #buffer: Uint8Array;
  #image: Uint8Array | null = null;
  #view?: XtFixedDiskView;
  #lastWrite?: XtSectorCommit;

  constructor(state?: XtFixedDiskSnapshot) {
    this.controller = new IbmXtFixedDisk(state?.controller);
    this.page = state ? state.page : 0;
    this.#buffer = state ? restoreBytes(state.buffer, sectorSize) : new Uint8Array(sectorSize);
    if (!state) return;
    checkUnsigned("XT fixed disk DMA page", state.page, 15);
    if (!state.controller || state.controller.present !== (state.tracks !== null)) {
      throw new RangeError("XT fixed disk image does not match the drive.");
    }
    if (state.tracks !== null) {
      if (!Array.isArray(state.tracks) || state.tracks.length !== tracks) throw new RangeError("Invalid XT fixed disk geometry.");
      this.#image = new Uint8Array(xtFixedDiskSize);
      for (const [index, track] of state.tracks.entries()) {
        if (track !== null) this.#image.set(restoreBytes(track, trackSize), index * trackSize);
      }
    }
  }

  snapshot(): XtFixedDiskSnapshot {
    const image = this.#image;
    // Keep checkpoints JSON-safe without expanding every blank track into thousands of numbers.
    return { controller: this.controller.snapshot(), page: this.page, buffer: Array.from(this.#buffer),
      tracks: image && Array.from({ length: tracks }, (_, index) => {
        const track = image.subarray(index * trackSize, (index + 1) * trackSize);
        return track.some(Boolean) ? Array.from(track) : null;
      }) };
  }

  mount(bytes: Uint8Array | null): void {
    if (bytes !== null && (!(bytes instanceof Uint8Array) || bytes.length !== xtFixedDiskSize)) {
      throw new RangeError(`XT fixed disk requires a raw ${xtFixedDiskSize}-byte image.`);
    }
    this.#view = undefined;
    this.#lastWrite = undefined;
    this.#image = bytes && new Uint8Array(bytes);
    this.#buffer.fill(0);
    this.controller.attach(bytes !== null);
  }

  export(): Uint8Array | null { return this.#image?.slice() ?? null; }

  /** Live read-only access. Reacquire after a step. Each committed sector invalidates cached interpretations. */
  inspect(): XtFixedDiskView | null {
    const image = this.#image;
    if (!image) return null;
    return this.#view ??= Object.freeze({ length: image.length, lastWrite: this.#lastWrite,
      at: image.at.bind(image), slice: image.slice.bind(image) });
  }

  reset(): void {
    this.controller.reset();
    this.page = 0;
    this.#buffer.fill(0);
  }

  read(offset: number): number {
    const index = offset % sectorSize;
    if (index === 0 && !this.controller.bufferOnly()) {
      this.#buffer.set(this.#image!.subarray(offset, offset + sectorSize));
    }
    return this.#buffer[index]!;
  }

  write(offset: number, byte: number): void {
    const index = offset % sectorSize;
    this.#buffer[index] = byte;
    if (index === sectorSize - 1 && !this.controller.bufferOnly()) {
      const start = offset - index, image = this.#image!;
      this.#lastWrite = { medium: this.#lastWrite?.medium ?? {}, number: (this.#lastWrite?.number ?? 0) + 1,
        offset: start, before: Object.freeze(Array.from(image.subarray(start, start + sectorSize))) };
      this.#view = undefined;
      image.set(this.#buffer, start);
    }
  }
}
