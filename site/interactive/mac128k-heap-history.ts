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
  readonly kind: "Moved" | "Flags" | "Released" | "Purged" | "Loaded" | "Replaced" | "Allocated" | "Reloaded" | "Emptied";
  readonly before: ResourceState;
  readonly after: ResourceState;
  readonly instruction: string;
}

/** An empty handle alone cannot distinguish a purge from a resource that has never been loaded. */
export interface PendingReload {
  readonly resource: string;
  readonly handle: number;
}

function changeKind(before: ResourceState, after: ResourceState, reloading: boolean): MacHeapChange["kind"] | undefined {
  if (before.handle !== after.handle) {
    if (!after.handle) return "Released";
    return before.handle ? "Replaced" : "Loaded";
  }
  const a = before.master, b = after.master;
  if (!a || !b || a.value === b.value) return;
  // The Resource Manager attaches the block first and sets the resource bit after reading the payload.
  if (reloading && b.target && b.resource) return "Reloaded";
  if (a.target === b.target) return "Flags";
  if (!a.target) return b.resource ? "Loaded" : "Allocated";
  if (!b.target) return a.resource ? "Purged" : "Emptied";
  return "Moved";
}

const historyLimit = 64;
const address = (target: number) => target ? "$" + hex(target, 6) : "Empty";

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
  #reload?: PendingReload;
  stopOnMove = false;
  stopOnPurge = false;
  stopOnReload = false;

  constructor(names: readonly (string | null)[]) { this.#names = names; }

  get resource() { return this.#resource; }
  get pendingReload() { return this.#reload; }
  get entries(): readonly MacHeapChange[] { return this.#entries; }
  clear(): void { this.#entries.length = 0; }

  /** Restore starts a fresh history. Only a matching handle can resume an observed purge. */
  follow(board?: Mac128k, resource?: HeapResourceIdentity, reload?: PendingReload): void {
    this.#detach?.();
    this.#detach = undefined;
    this.clear();
    this.#pending.length = 0;
    this.#dirty = false;
    this.#previous = undefined;
    this.#reload = undefined;
    if (board) {
      try {
        if (!resource && reload) resource = heapResources(board).find(r => heapResourceKey(r) === reload.resource);
        if (resource) this.#previous = this.#read(board, resource);
      } catch { /* A restored checkpoint can predate the map or interrupt a map update. */ }
    }
    if (!this.#previous || !resource || !this.#resource || heapResourceKey(resource) !== heapResourceKey(this.#resource)) {
      this.stopOnMove = this.stopOnPurge = this.stopOnReload = false;
    }
    this.#resource = this.#previous ? resource : undefined;
    if (!board || !this.#resource) return;
    if (reload?.resource === heapResourceKey(this.#resource) && reload.handle === this.#previous?.handle
      && this.#previous.master && !this.#previous.master.resource) this.#reload = reload;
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
      this.#reload = undefined;
      this.#previous = after;
      return;
    }
    const delayed = this.#pending.length > 0;
    const kind = changeKind(before, after, this.#reload?.handle === after.handle);
    if (kind && this.#pending.length < historyLimit) {
      this.#pending.push({ kind, before, after, instruction: macBoundaryText(record, this.#names) });
    }
    const first = this.#pending[0];
    if (first && first.kind !== "Flags" && !this.#confirmed(board, after)) return;
    this.#previous = after;
    if (!first) return;
    let stop: MacHeapChange | undefined;
    for (const change of this.#pending) {
      if (change.before.handle !== change.after.handle) this.#reload = undefined;
      if (change.kind === "Purged") {
        this.#reload = { resource: heapResourceKey(this.#resource), handle: change.after.handle };
        if (this.stopOnPurge) stop = change;
      } else if (change.kind === "Reloaded") {
        this.#reload = undefined;
        if (this.stopOnReload) stop = change;
      } else if (change.kind === "Moved" && this.stopOnMove) stop = change;
    }
    this.#entries.push(...this.#pending);
    this.#pending.length = 0;
    if (this.#entries.length > historyLimit) this.#entries.splice(0, this.#entries.length - historyLimit);
    if (!stop) return;
    const from = address(stop.before.master!.target), to = address(stop.after.master!.target);
    const detail = stop.kind === "Reloaded" ? `handle ${address(after.handle)} → ${to}` : `${from} → ${to}`;
    const confirmation = delayed && stop === first ? ` · confirmed by ${macBoundaryText(record, this.#names)}` : "";
    return `${heapResourceLabel(this.#resource)} ${stop.kind.toLowerCase()} · ${detail} · ${stop.instruction}${confirmation}`;
  }
}
