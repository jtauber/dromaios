import { tapeLimit, uefChunks } from "../../src/machines/6502/bbc-micro/uef.js";
import type { BbcSession } from "./bbc-session.js";
import { downloadImage } from "./disk-download.js";
import { hex } from "./hex.js";

/** A new recording takes its download name from the first MOS block. */
export function recordingName(image: Uint8Array) {
  const block = uefChunks(Array.from(image)).find(chunk => chunk.kind === "data");
  if (block?.kind !== "data" || image[block.offset] !== 0x2a) return "Recording.uef";
  const bytes = image.slice(block.offset + 1, block.offset + 11);
  const end = bytes.indexOf(0);
  const name = String.fromCharCode(...(end < 0 ? bytes : bytes.slice(0, end)));
  return /^[\w -]+$/.test(name) ? name + ".uef" : "Recording.uef";
}

export function createBbcCassetteView(root: HTMLElement, current: () => BbcSession, controls: {
  selecting(value: boolean): void;
  changed(): void;
}) {
  const at = (name: string) => root.querySelector<HTMLElement>(`[data-${name}]`)!;
  const button = (name: string) => root.querySelector<HTMLButtonElement>(`[data-tape-${name}]`)!;
  const file = root.querySelector<HTMLInputElement>("[data-tape-file]")!;
  const message = at("tape-message"), motor = at("motor");
  function action(work: (session: BbcSession) => void) {
    try { message.textContent = ""; work(current()); }
    catch (error) { message.textContent = (error as Error).message; }
    controls.changed();
  }
  button("load").onclick = () => file.click();
  file.onchange = async () => {
    const chosen = file.files?.[0];
    if (!chosen || button("load").disabled) return;
    controls.selecting(true);
    try {
      if (chosen.size > tapeLimit) throw new RangeError("Choose a UEF image up to 1 MiB.");
      current().mount(chosen.name, new Uint8Array(await chosen.arrayBuffer()));
      message.textContent = "";
    } catch (error) { message.textContent = (error as Error).message; }
    finally { file.value = ""; controls.selecting(false); }
  };
  button("record").onclick = () => action(session => session.record());
  button("eject").onclick = () => action(session => {
    if (session.tape.inspect().mode !== "record" || confirm("Eject this recording? Export first to keep a copy.")) session.eject();
  });
  button("rewind").onclick = () => action(session => session.mount(session.tapeName, session.tape.exportUef()));
  button("export").onclick = () => action(session => {
    const image = session.tape.exportUef();
    const name = session.tape.inspect().mode === "record" ? recordingName(image) : session.tapeName;
    message.textContent = `Exported ${downloadImage(name, image)} · ${image.length.toLocaleString()} bytes`;
  });

  return {
    clear() { message.textContent = ""; },
    refresh(disabled: boolean) {
      const session = current(), state = session.tape.inspect(), { serial } = session.machine;
      const on = serial.motor(), recording = state.mode === "record";
      button("load").disabled = disabled || recording;
      button("record").disabled = disabled || state.mode !== "empty";
      button("eject").disabled = disabled || state.mode === "empty";
      button("rewind").disabled = disabled || state.mode !== "play";
      button("export").disabled = disabled || state.mode === "empty" || recording && (on || !state.frames);
      motor.toggleAttribute("data-on", on);
      motor.toggleAttribute("data-recording", on && recording);
      motor.textContent = on ? "Motor on" : "Motor off";
      at("medium").textContent = recording ? "Recording" : session.tapeName || "No tape mounted";
      const part = state.mode === "record" ? `${state.frames} frame${state.frames === 1 ? "" : "s"} · ${(state.elapsed / session.machine.clock.hertz!).toFixed(2)} s`
        : state.mode === "empty" ? "Idle" : !state.section ? "End of tape"
        : `${state.section} ${state.chunk + 1}/${state.chunks} · cell ${state.cell}/${state.cells}`;
      at("tape-position").textContent = `${part} · ACIA $${hex(serial.status(), 2)}`;
      if (recording) {
        at("tape-hint").textContent = !state.frames ? "Press Return at the recording prompt."
          : on ? "Recording. Wait for the motor to stop before exporting."
          : "Export this tape before ejecting. Fresh power-on rewinds it for playback.";
      } else {
        at("tape-hint").textContent = state.mode === "play"
          ? "The motor starts automatically on LOAD. Pause before rewinding or changing tapes."
          : "Use *TAPE before SAVE or LOAD. At RECORD then RETURN choose Record, then press Return.";
      }
    },
  };
}
