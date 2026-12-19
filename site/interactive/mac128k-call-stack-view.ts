import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import { macCallLabel, type MacFrame } from "./mac128k-call-stack.js";
import { fileBlockOffset } from "./mac128k-file-manager.js";
import type { MacTrapCatalogue } from "./mac128k-toolbox.js";
import { memoryLink } from "./memory-link.js";
import { hex } from "./hex.js";

/** Keep the same invocation selected while younger calls enter and return. */
export function macCallStackView(panel: HTMLElement, catalogue: MacTrapCatalogue, browse: (address: number) => void) {
  const body = panel.querySelector("tbody")!, table = panel.querySelector("table")!;
  const status = panel.querySelector<HTMLElement>("[data-call-stack-status]")!;
  let choice: MacFrame | undefined, selected: MacFrame | undefined;
  let displayed: readonly MacFrame[] = [];
  return {
    get selected() { return selected; },
    refresh(frames: readonly MacFrame[], paused: boolean, board?: Mac128k): void {
      if (choice && !frames.includes(choice)) choice = undefined;
      selected = choice ?? frames.at(-1);
      if (panel.hidden) return;
      table.hidden = !paused || !frames.length;
      status.textContent = !paused ? "Pause to inspect the call stack." : frames.length
        ? "Step out returns from the selected frame." : "No active observed calls.";
      if (table.hidden) { displayed = []; body.replaceChildren(); return; }
      // Reusing the rows preserves keyboard focus while the workspace refreshes.
      if (displayed.length === frames.length && frames.every((frame, i) => frame === displayed[i])) return;
      displayed = [...frames];
      body.replaceChildren();
      for (const frame of [...frames].reverse()) {
        const row = body.insertRow(), label = document.createElement("label"), radio = document.createElement("input");
        radio.type = "radio"; radio.name = "mac-call-frame"; radio.checked = selected === frame;
        radio.onchange = () => { choice = selected = frame; };
        const cell = row.insertCell();
        label.append(radio, " " + macCallLabel(frame.call, catalogue.labels)); cell.append(label);
        const { parameterBlock, trapOpcode } = frame.call;
        const file = trapOpcode && catalogue.files.get(trapOpcode);
        if (board && parameterBlock && file) {
          const target = fileBlockOffset(board, parameterBlock, file.inputs);
          if (target !== undefined) {
            cell.append(document.createElement("br"), memoryLink(target, browse, "A0 $" + hex(parameterBlock, 6)));
          }
        }
        for (const address of [frame.call.caller, frame.call.entry, frame.call.returnPc]) {
          row.insertCell().textContent = "$" + hex(address, 6);
        }
      }
    },
  };
}
