import type { Mac128k, stepMac128k } from "../../src/machines/68000/mac-128k/board.js";
import {
  heapBlockMatches, heapResourceKey, heapResourceLabel, heapResources, masterPointer, type HeapResourceIdentity,
} from "./mac128k-heap.js";
import { macBoundaryText, ramLong } from "./mac128k-inspection.js";
import { hex } from "./hex.js";

interface ResourceState {
  readonly slot: number;
  readonly handle: number;
  readonly master?: ReturnType<typeof masterPointer>;
}

export interface MacHeapChange {
  readonly kind: "Moved" | "Flags" | "Released" | "Purged" | "Loaded" | "Replaced";
  readonly before: ResourceState;
  readonly after: ResourceState;
  readonly instruction: string;
}

function changeKind(before: ResourceState, after: ResourceState): MacHeapChange["kind"] | undefined {
  if (before.handle !== after.handle) {
    if (!after.handle) return "Released";
    return before.handle ? "Replaced" : "Loaded";
  }
  const a = before.master, b = after.master;
  if (!a || !b || a.value === b.value) return;
  if (a.target === b.target) return "Flags";
  if (!a.target) return "Loaded";
  return b.target ? "Moved" : "Purged";
}

const historyLimit = 64;

/** Only re-read the selected resource after a relevant write, once the entire instruction has finished. */
export class MacHeapHistory {
  readonly #names: readonly (string | null)[];
  #watched = new Set<number>();
  readonly #entries: MacHeapChange[] = [];
  readonly #pending: MacHeapChange[] = [];
  #detach?: () => void;
  #dirty = false;
  #previous?: ResourceState;
  #resource?: HeapResourceIdentity;
  stopOnMove = false;

  constructor(names: readonly (string | null)[]) { this.#names = names; }

  get resource() { return this.#resource; }
  get entries(): readonly MacHeapChange[] { return this.#entries; }
  clear(): void { this.#entries.length = 0; }

  /** Restore rebinds the selection to the new RAM. Old observations belong to the previous run. */
  follow(board?: Mac128k, resource?: HeapResourceIdentity): void {
    this.#detach?.();
    this.#detach = undefined;
    this.clear();
    this.#pending.length = 0;
    this.#dirty = false;
    this.#previous = undefined;
    if (board && resource) {
      try { this.#previous = this.#read(board, resource); }
      catch { /* A restored checkpoint can predate the map or interrupt a map update. */ }
    }
    if (!this.#previous || !resource || !this.#resource || heapResourceKey(resource) !== heapResourceKey(this.#resource)) {
      this.stopOnMove = false;
    }
    this.#resource = this.#previous ? resource : undefined;
    if (!board || !this.#resource) return;
    this.#detach = board.ram.observeWrites(({ address, before, after }) => {
      if (before !== after && this.#watched.has(address)) this.#dirty = true;
    });
  }

  #read(board: Mac128k, resource: HeapResourceIdentity): ResourceState | undefined {
    const key = heapResourceKey(resource);
    const watched = new Set<number>();
    const watch = (at: number) => {
      for (let byte = 0; byte < 4; byte++) watched.add(at + byte);
    };
    const entry = heapResources(board, watch).find(r => heapResourceKey(r) === key);
    // Keep the old watch intact if a half-written resource map failed to parse.
    this.#watched = watched;
    if (!entry) return;
    const { slot, handle } = entry;
    watch(slot);
    if (!handle) return { slot, handle };
    if (handle % 2 || handle + 4 > board.ram.size) return;
    watch(handle);
    const master = masterPointer(ramLong(board, handle));
    if (master.target >= board.ram.size || master.target % 2) throw new RangeError("Invalid resource data address.");
    return { slot, handle, master };
  }

  #confirmed(board: Mac128k, { handle, master }: ResourceState): boolean {
    if (!master?.target) return true;
    try { if (heapBlockMatches(board, handle, master.target)) return true; }
    catch { /* The destination may still contain unrelated bytes. */ }
    for (let at = master.target - 8; at < master.target; at++) this.#watched.add(at);
    return false;
  }

  observe(board: Mac128k, record: ReturnType<typeof stepMac128k>): string | undefined {
    if (!this.#dirty || !this.#resource) return;
    this.#dirty = false;
    let after: ResourceState | undefined;
    try { after = this.#read(board, this.#resource); }
    catch { return; } // A map update can span several instructions.

    // Compaction redirects the handle before copying the header. Keep the writer and any
    // flag changes until the header confirms ownership. Discard a free-list link on release.
    const pending = this.#pending.at(-1)?.after;
    if (pending && (pending.handle !== after?.handle || pending.master?.target !== after?.master?.target)) {
      this.#pending.length = 0;
    }
    const before = this.#pending.at(-1)?.after ?? this.#previous;
    if (!before || !after) {
      this.#previous = after;
      return;
    }
    const delayed = this.#pending.length > 0;
    const kind = changeKind(before, after);
    if (kind && this.#pending.length < historyLimit) {
      this.#pending.push({ kind, before, after, instruction: macBoundaryText(record, this.#names) });
    }
    const first = this.#pending[0];
    if (first && first.kind !== "Flags" && !this.#confirmed(board, after)) return;
    this.#previous = after;
    if (!first) return;
    this.#entries.push(...this.#pending);
    this.#pending.length = 0;
    if (this.#entries.length > historyLimit) this.#entries.splice(0, this.#entries.length - historyLimit);
    if (first.kind !== "Moved" || !this.stopOnMove) return;
    const from = hex(first.before.master!.target, 6), to = hex(first.after.master!.target, 6);
    const confirmation = delayed ? ` · confirmed by ${macBoundaryText(record, this.#names)}` : "";
    return `${heapResourceLabel(this.#resource)} moved · $${from} → $${to} · ${first.instruction}${confirmation}`;
  }
}
