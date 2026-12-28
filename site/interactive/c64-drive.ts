import { D64, d64Size } from "../../src/machines/6502/commodore-1541/disk.js";
import { hex } from "./6502-disassembly.js";
import { firstProgram, firstProgramName } from "./c64-prg.js";
import type { C64Session } from "./c64-session.js";
import { downloadDiskImage } from "./disk-download.js";
import type { C64Stop, C64Target, C64WriteStop } from "./c64-debugger.js";

export function createDrive8(panel: HTMLElement, { stops, write }: { stops: C64Stop[]; write: C64WriteStop }, actions: {
  current(): C64Session | undefined;
  loadRom(): void;
  select(busy: boolean): void;
  power(): C64Session;
  loader(): void;
  resume(stop?: C64Target): void;
  browse(address: number, view?: "ram"): void;
}) {
  const at = <T extends HTMLElement = HTMLElement>(key: string) => panel.querySelector<T>(`[data-${key}]`)!;
  const button = (key: string) => at<HTMLButtonElement>(key);
  const rom = button("drive-rom"), file = at<HTMLInputElement>("disk-file");
  const mount = button("mount"), eject = button("eject"), error = at("disk-error");
  const exchange = button("exchange");
  const boot = button("disk-boot"), fast = button("fast-boot");
  const directory = button("directory"), answer = button("answer"), finish = button("finish");
  const cancel = button("disk-cancel"), memory = button("disk-memory");
  const copy = button("disk-copy"), exportDisk = button("disk-export"), save = button("disk-save");
  const listed = stops[0]!, halfway = stops[1]!, ran = stops[2]!, saved = stops[3]!;
  const targets = [...stops, write];

  function change(disk: D64 | null | "exchange") {
    const session = actions.current()!;
    if (disk === "exchange") session.disks.exchange();
    else {
      if (session.bus.drive?.disk?.writable &&
          !confirm("Replace the writable copy? Export the D64 or save a checkpoint first to keep its changes.")) return;
      session.bus.drive!.mount(disk);
    }
    if (targets.some(stop => stop.label === session.stop)) session.stop = "";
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
  exchange.onclick = () => { change("exchange"); actions.select(false); };
  copy.onclick = () => {
    actions.current()!.bus.drive!.makeWritable();
    error.textContent = "";
    actions.select(false);
  };
  exportDisk.onclick = () => {
    const disk = actions.current()!.bus.drive!.disk!;
    try {
      downloadDiskImage(disk.name, ".d64", disk.exportD64());
      error.textContent = "";
    } catch (cause) { error.textContent = (cause as Error).message; }
  };
  rom.onclick = actions.loadRom;
  memory.onclick = () => actions.browse(0x0801);
  fast.onclick = () => { actions.power().traceDisk("bootDisk"); actions.loader(); };
  boot.onclick = () => { actions.power().traceDisk("bootDisk"); actions.resume(); };
  directory.onclick = () => { actions.power().traceDisk("directory"); actions.resume(listed); };
  answer.onclick = () => { actions.power().traceDisk("answer"); actions.resume(halfway); };
  save.onclick = () => { actions.power().traceDisk("program"); actions.resume(write); };
  finish.onclick = () => actions.resume(actions.current()!.stop === write.label ? saved : ran);
  cancel.onclick = () => { actions.current()!.cancel(); actions.select(false); };

  function showProgram(session: C64Session, disk?: D64 | null) {
    const program = disk && firstProgram(disk);
    at("disk-file-info").hidden = !program;
    if (!program) return;
    at("prg").textContent = program.kind === "empty" ? "18/1 · Empty directory"
      : `18/1 · ${program.name} · ${program.kind} PRG · ${program.track}/${program.sector}`;
    const link = button("prg-ram");
    link.hidden = program.kind !== "closed";
    if (program.kind !== "closed") return;
    const { address, payload } = program;
    const matches = payload.every((byte, i) => byte === session.bus.ram.read(address + i));
    link.textContent = payload.length + " bytes · " + (matches ? "match RAM $" : "differ from RAM $") + hex(address);
    link.onclick = () => actions.browse(address, "ram");
  }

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
    mount.disabled = locked || !drive || !!session?.guiding || !!drive.writtenBits;
    const disk = drive?.disk, aside = session?.disks.aside;
    exchange.disabled = mount.disabled || (!disk && !aside);
    exchange.textContent = !aside ? "Set aside" : (disk ? "Swap with " : "Insert ") + aside.name +
      (aside.writable ? " · writable copy" : "");
    eject.disabled = mount.disabled || !disk;
    copy.disabled = eject.disabled || !!disk?.writable;
    exportDisk.disabled = save.disabled = eject.disabled || !disk?.writable || !!drive?.writtenBits;
    at("disk-name").textContent = !drive ? "" : disk ? disk.name + (disk.writable ? " · writable copy" : " · read-only") : "Empty";
    if (!drive || !session) return;
    fast.hidden = running || !disk || firstProgramName(disk) !== "FIREBIRD";
    fast.disabled = eject.disabled;
    boot.disabled = directory.disabled = answer.disabled = eject.disabled;
    cancel.hidden = !session.diskStep;
    cancel.disabled = finish.disabled = locked;
    const saving = session.stop === write.label;
    finish.hidden = !(saving || session.stop === halfway.label) || !session.diskStep;
    finish.textContent = saving ? "Finish SAVE" : "Finish and RUN";
    const reached = targets.find(stop => stop.label === session.stop);
    memory.hidden = !reached;
    at("disk-hint").textContent = !drive.disk ? "Mount a 35-track D64. Checkpoints include the mounted disk and any disk set aside."
      : running && session.diskStep ? "Typing through the keyboard matrix and waiting for BASIC…"
      : reached?.note ?? (disk?.writable ? "Export D64 keeps your changes. Save ANSWER restarts the computer and needs a blank disk."
        : 'Boot disk restarts and types LOAD"*",8,1. Pause to exchange disks. Trace ANSWER needs the sample disk.');
    if (!live) return;
    showProgram(session, running ? undefined : disk);
    const { board, controller, cpu } = drive.machine;
    const pins = controller.driveB();
    at("spindle").classList.toggle("lit", drive.lamp);
    at("spindle").textContent = drive.motor ? "Motor on" : "Motor off";
    at("head").textContent = `Track ${drive.track} · Sector ${drive.sector ?? "—"}`;
    at("density").textContent = `Density ${board.density(pins)}`;
    at("sync").textContent = board.sync() ? "SYNC" : "";
    at("drive-cpu").textContent = "6502 $" + hex(cpu.snapshot().pc);
    at("drive-byte").textContent = "PA $" + hex(controller.inspect(1), 2);
    at("drive-operation").textContent = drive.changing ? "Changing disk…" : drive.writtenBits ? `Writing · ${drive.writtenBits} bits` : "";
    const status = Array.from({ length: 42 }, (_, i) => drive.peek(0x2d5 + i));
    // DOS reuses the buffer. A short reply can leave the end of the greeting behind.
    const message = /^\d\d, [A-Z0-9 .?]+,\d\d,\d\d/.exec(String.fromCharCode(...status));
    at("dos-status").textContent = message ? "DOS " + message[0] : "";
    const line = (low: boolean) => low ? "L" : "H";
    at("cable").textContent = `ATN ${line(board.attention())} · CLK ${line(!(drive.computerPins & 64))} · DATA ${line(!(drive.computerPins & 128))}`;
  };
}
