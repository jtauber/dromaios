import type { Ram, RamWrite } from "../../src/components/memory/ram.js";

/** Observe stores to watched RAM bytes during a CPU boundary, including stores of the same value. */
export function createRamWriteCapture(current: () => Ram) {
  let watched = new Set<number>(), ram: Ram | undefined, detach = () => {};
  let observe: ((write: RamWrite) => void) | undefined;
  function connect(): void {
    const next = watched.size ? current() : undefined;
    if (next === ram) return;
    detach(); ram = next;
    detach = ram?.observeWrites(write => {
      if (observe && watched.has(write.address)) observe(write);
    }) ?? (() => {});
  }
  function captureEach<T>(step: () => T, onWrite: (write: RamWrite) => void): T {
    connect(); observe = onWrite;
    try { return step(); }
    finally { observe = undefined; }
  }
  return {
    get armed() { return watched.size > 0; },
    watch(addresses: Iterable<number>): void { watched = new Set(addresses); if (!watched.size) connect(); },
    captureEach,
    capture<T>(step: () => T): { readonly record: T; readonly write?: RamWrite } {
      let write: RamWrite | undefined;
      const record = captureEach(step, observed => { write ??= observed; });
      return { record, write };
    },
    reconnect: connect,
    dispose(): void { detach(); ram = undefined; },
  };
}
