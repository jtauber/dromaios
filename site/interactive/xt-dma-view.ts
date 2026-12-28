import { xtDisketteCommand, xtDisketteResult } from "./xt-diskette-decode.js";
import { XtFixedIo, type XtIo } from "../../src/machines/8088/pc-xt/io.js";
import { xtHex as hex } from "./8088-disassembly.js";
import { memoryLink } from "./memory-link.js";

/** Controller state is detached; no port reads, acknowledgements or media copies. */
export function createXtDmaView(root: HTMLElement, browse: (address: number) => void) {
  const at = (name: string) => root.querySelector<HTMLElement>(`[data-${name}]`)!;
  const ram = (address: number) => memoryLink(address, () => browse(address), `$${hex(address, 5)}`);
  function registers(dma: ReturnType<XtIo["disketteState"]>["dma"], channel: 2 | 3, page: number, dreq: boolean) {
    const prefix = channel === 2 ? "dma" : "fixed-dma";
    const mode = dma.mode[channel]!, address = page * 0x10000 + dma.address[channel]!, base = page * 0x10000 + dma.base_address[channel]!;
    const direction = mode & 8 ? "RAM → disk (DMA read)" : mode & 4 ? "disk → RAM (DMA write)" : "Verify / unconfigured";
    at(prefix + "-address").replaceChildren("Next RAM ", ram(address), " · base ", ram(base), ` · page $${hex(page, 2)}`);
    at(prefix + "-count").textContent = `Count $${hex(dma.count[channel]!, 4)} · base ${dma.base_count[channel]! + 1} bytes · mode $${hex(mode, 2)} · ${direction}`;
    at(prefix + "-signals").textContent = `DREQ${channel} ${+dreq} · masked ${+Boolean(dma.mask & (1 << channel))} · terminal count ${+Boolean(dma.terminal & (1 << channel))}`
      + ` · controller disabled ${+Boolean(dma.command & 4)} · next register byte ${dma.high_byte ? "high" : "low"}`;
  }
  return {
    refresh(io: XtIo): void {
      const { dma, page, diskette: fdc, status, dreq, irq } = io.disketteState();
      at("fixed-registers").hidden = !(io instanceof XtFixedIo);
      if (io instanceof XtFixedIo) {
        const fixed = io.fixedDiskState(), { controller } = fixed;
        registers(dma, 3, fixed.page, fixed.dreq);
        at("fixed-command").textContent = `Adapter $${hex(fixed.status, 2)} · IRQ5 ${+fixed.irq} · `
          + (fixed.dreq ? `LBA ${controller.sector} · byte ${controller.position}/512` : "No DMA request");
      }
      registers(dma, 2, page, dreq);
      const phases = ["Idle", "Receiving command", "Result", "Searching for sector", "Transferring data"];
      at("fdc-command").textContent = `${phases[fdc.phase]} · ${xtDisketteCommand(fdc.command)} $${hex(fdc.command, 2)} · MSR $${hex(status, 2)} · DOR $${hex(fdc.dor, 2)}`;
      const [select, c, h, r, n] = fdc.parameters;
      at("fdc-position").textContent = `Physical cylinder ${fdc.cylinder} · command C/H/R/N ${c}/${h}/${r}/${n} · byte ${fdc.byte_offset}/512`
        + ` · next byte in ${fdc.byte_us} µs`;
      at("fdc-signals").textContent = `Media ${fdc.media ? (fdc.writable ? "writable" : "read-only") : "absent"} · motor ${fdc.dor & 16 ? "on" : "off"}`
        + ` · head ${select! >> 2 & 1} · seek ${fdc.seek_busy ? "busy" : "idle"} · IRQ6 ${+irq} · parameters ${fdc.received}/${fdc.expected}`;
      at("fdc-result").textContent = fdc.result_left
        ? `Unread result: ${fdc.results.slice(fdc.result_index, fdc.result_index + fdc.result_left).map(byte => hex(byte, 2)).join(" ")} · ${xtDisketteResult(fdc.result_index + fdc.result_left === 7 ? fdc.command : undefined, fdc.results.slice(0, fdc.result_index + fdc.result_left))}`
        : "No unread result bytes.";
    },
  };
}
