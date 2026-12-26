import { D64, d64Size } from "../../src/machines/6502/commodore-1541/disk.js";
import { hex } from "./6502-disassembly.js";
import type { C64Session } from "./c64-session.js";
import type { C64Stop } from "./c64-debugger.js";

export function createDrive8(panel: HTMLElement, stops: C64Stop[], actions: {
  current(): C64Session | undefined;
  loadRom(): void;
  select(busy: boolean): void;
  power(): C64Session;
  resume(stop: C64Stop): void;
  browse(address: number): void;
}) {
  const at = <T extends HTMLElement = HTMLElement>(key: string) => panel.querySelector<T>(`[data-${key}]`)!;
  const button = (key: string) => at<HTMLButtonElement>(key);
  const rom = button("drive-rom"), file = at<HTMLInputElement>("disk-file");
  const mount = button("mount"), eject = button("eject"), error = at("disk-error");
  const directory = button("directory"), answer = button("answer"), finish = button("finish");
  const cancel = button("disk-cancel"), memory = button("disk-memory");
  const listed = stops[0]!, halfway = stops[1]!, ran = stops[2]!;

  function change(disk: D64 | null) {
    const session = actions.current()!;
    session.bus.drive!.mount(disk);
    if (stops.some(stop => stop.label === session.stop)) session.stop = "";
    error.textContent = "";
  }
  mount.onclick = () => file.click();
  file.onchange = async () => {
    const chosen = file.files?.[0];
    if (!chosen || mount.disabled) return;
    actions.select(true);
    try {
      if (chosen.size !== d64Size) throw new RangeError("Choose a standard 35-track D64 of 174,848 bytes.");
      change(new D64(new Uint8Array(await chosen.arrayBuffer()), chosen.name));
    } catch (cause) {
      error.textContent = (cause as Error).message;
    } finally {
      file.value = "";
      actions.select(false);
    }
  };
  eject.onclick = () => { change(null); actions.select(false); };
  rom.onclick = actions.loadRom;
  button("cable").onclick = () => actions.browse(0xdd00);
  memory.onclick = () => actions.browse(0x0801);
  directory.onclick = () => { actions.power().traceDisk("directory"); actions.resume(listed); };
  answer.onclick = () => { actions.power().traceDisk("answer"); actions.resume(halfway); };
  finish.onclick = () => actions.resume(ran);
  cancel.onclick = () => { actions.current()!.cancel(); actions.select(false); };

  return function refresh(busy: boolean, running: boolean, loaded: boolean, live: boolean) {
    const session = actions.current(), drive = session?.bus.drive;
    const locked = busy || running;
    rom.hidden = !!drive;
    rom.disabled = locked || (loaded && !session);
    rom.textContent = loaded ? "Connect & restart" : session ? "Load drive ROM & restart…" : "Load drive ROM…";
    at("drive-setup").textContent = drive ? "" : loaded
      ? session ? "This checkpoint was saved without a drive." : "Choose the three computer ROMs in Firmware."
      : "Choose dos1541-325302-01+901229-05.bin. Connecting Drive 8 powers on both machines.";
    at("drive-detail").hidden = !drive;
    mount.disabled = locked || !drive || !!session?.guiding;
    eject.disabled = mount.disabled || !drive?.disk;
    at("disk-name").textContent = !drive ? "" : drive.disk ? drive.disk.name + " · read-only" : "Empty";
    if (!drive || !session) return;
    directory.disabled = answer.disabled = eject.disabled;
    cancel.hidden = !session.diskStep;
    cancel.disabled = finish.disabled = locked;
    finish.hidden = session.stop !== halfway.label || !session.diskStep;
    const reached = stops.find(stop => stop.label === session.stop);
    memory.hidden = !reached;
    at("disk-hint").textContent = !drive.disk ? "Mount a 35-track D64. Checkpoints include the mounted disk."
      : running && session.diskStep ? "Typing through the keyboard matrix and waiting for BASIC…"
      : reached?.note ?? "Both examples restart the C64. Trace ANSWER needs the sample disk.";
    if (!live) return;
    const { board, controller, cpu } = drive.machine;
    const pins = controller.driveB();
    at("spindle").classList.toggle("lit", drive.lamp);
    at("spindle").textContent = drive.motor ? "Motor on" : "Motor off";
    at("head").textContent = `Track ${drive.track} · Sector ${drive.sector ?? "—"}`;
    at("density").textContent = `Density ${board.density(pins)}`;
    at("sync").textContent = board.sync() ? "SYNC" : "";
    at("drive-cpu").textContent = "6502 $" + hex(cpu.snapshot().pc);
    at("drive-byte").textContent = "PA $" + hex(board.data(), 2);
    const line = (low: boolean) => low ? "L" : "H";
    at("cable").textContent = `ATN ${line(board.attention())} · CLK ${line(!(drive.computerPins & 64))} · DATA ${line(!(drive.computerPins & 128))}`;
  };
}
