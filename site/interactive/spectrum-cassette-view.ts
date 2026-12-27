import { spectrumTapeLimit, type SpectrumCassette } from "../../src/machines/z80/spectrum/cassette.js";
import { downloadImage } from "./disk-download.js";

export function createSpectrumCassetteView(root: HTMLElement, current: () => SpectrumCassette, controls: {
  changed(): void; selecting(value: boolean): void;
}) {
  const at = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>(`[data-cassette-${id}]`)!;
  const file = at<HTMLInputElement>("file"), message = at("message");
  const button = (id: string) => at<HTMLButtonElement>(id);
  const load = button("load"), download = button("export");
  function action(work: (tape: SpectrumCassette) => void) {
    try { message.textContent = ""; work(current()); }
    catch (error) { message.textContent = (error as Error).message; }
    controls.changed();
  }
  for (const command of ["blank", "record", "play", "stop", "rewind", "eject"] as const) {
    button(command).onclick = () => action(tape => tape[command]());
  }
  load.onclick = () => file.click();
  file.onchange = async () => {
    const chosen = file.files?.[0];
    if (!chosen || load.disabled) return;
    controls.selecting(true);
    try {
      if (chosen.size > spectrumTapeLimit) throw new RangeError("Choose a TAP or TZX of at most 1 MiB.");
      current().insert(chosen.name, new Uint8Array(await chosen.arrayBuffer()));
      message.textContent = "";
    } catch (error) { message.textContent = (error as Error).message; }
    finally { file.value = ""; controls.selecting(false); }
  };
  download.onclick = () => action(tape => {
    const { name, format } = tape.inspect();
    const base = name!.replace(/(?:-saved)?\.(tap|tzx)$/i, "");
    const bytes = tape.exportImage();
    const filename = downloadImage(base + "-saved." + format.toLowerCase(), bytes);
    message.textContent = `Exported ${filename} · ${bytes.length} bytes`;
  });

  function refresh(busy: boolean, running: boolean) {
    const tape = current().inspect();
    const { name, mode, blocks, length, current: block } = tape;
    const stopped = mode === "stop", locked = busy || running || !stopped;
    const end = block === blocks;
    at("medium").textContent = name ? `${name} · ${blocks} block${blocks === 1 ? "" : "s"} · ${length} bytes` : "No tape mounted";
    load.disabled = button("blank").disabled = locked || !!name;
    download.textContent = `Export ${tape.format}`;
    download.disabled = locked || !blocks;
    button("eject").disabled = locked || !name;
    button("play").disabled = busy || !stopped || end;
    button("record").disabled = busy || !stopped || !name || !!blocks;
    button("stop").disabled = busy || stopped;
    button("rewind").disabled = busy || !stopped || !blocks;
    for (const command of ["play", "record", "stop"]) button(command).setAttribute("aria-pressed", String(mode === command));

    at("lens").hidden = tape.program !== "E L I T E";
    at("status").textContent = position(tape);
    at("hint").textContent = !name ? "Pause to load a TAP or TZX, or create a blank tape."
      : mode === "record" ? "Wait for the program to finish saving and the block count to update. Choose Stop, then pause to export."
      : !length ? "Choose Record before saving. For the BASIC example, use Queue SAVE in Walkthrough."
      : !stopped ? "Pause the computer to checkpoint the exact tape position. Stop disconnects EAR."
      : end ? "Rewind to play again. Fresh power-on also rewinds. Export before ejecting a recording."
      : 'Choose Play when the program is ready to read. In BASIC, use Queue LOAD "" in Walkthrough first.';
  }
  return { refresh, clear() { message.textContent = ""; } };
}

function position(tape: ReturnType<SpectrumCassette["inspect"]>): string {
  const { mode, current, phase, pulse, elapsed, pending } = tape;
  if (!tape.name) return "";
  if (mode === "record") {
    if (phase === "pilot" && !pulse) return "Recording · Waiting for a pilot tone";
    const progress = phase === "data" ? `${pending} bytes received` : `${pulse} pilot pulses`;
    return `Recording · Block ${current + 1} · ${progress} · ${elapsed} T`;
  }
  if (!tape.length) return "Blank tape";
  if (current === tape.blocks) return "End of tape";
  const state = mode === "play" ? "Playing" : "Stopped";
  return `${state} · Block ${current + 1} · ${phase} · pulse ${pulse} · ${elapsed} T`;
}
