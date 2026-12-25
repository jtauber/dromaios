import type { DiskCatalogue, DiskStore, LibraryDisk } from "./disk-library.js";
import { downloadDiskImage } from "./disk-download.js";
import { createXtDisks, xtImageDrive, xtImageSize, type XtDrive, type XtSession } from "./xt-disks.js";
import type { XtBoundary, XtSessionState } from "./xt-session.js";

const reason = (error: unknown) => error instanceof Error ? error.message : String(error);

export function createXtDiskView(root: HTMLElement, session: XtSession, store: DiskStore, actions: {
  refresh(): void;
  openLibrary(): void;
  changed(drive: XtDrive): void;
  suspend(): () => void;
}) {
  const disks = createXtDisks(session, store);
  const at = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>(`[data-${id}]`)!;
  const button = (id: string) => at<HTMLButtonElement>(id);
  const list = at<HTMLSelectElement>("library-disks"), detail = at("library-detail");
  const message = at("disk-message"), libraryMessage = at("library-message"), status = at("library-state");
  const fixed = disks.drives.includes("C");
  let catalogue: DiskCatalogue | undefined, busy = false, saving = false, error = "";
  let lastSave = 0, running = false, transferring = false, locked = true;
  const selected = () => catalogue?.disks.get(list.value);

  function controls() {
    const disk = selected(), drive = disk && xtImageDrive(disk.size);
    const mounted = disk && [...catalogue!.slots.values()].some(slot => slot.id === disk.id);
    const unavailable = locked || busy || !disks.available;
    const changing = drive === "C" && (!fixed || running || transferring);
    const blocked = unavailable || !disk;
    list.disabled = button("library-refresh").disabled = button("library-import").disabled = button("library-blank").disabled = unavailable;
    button("library-mount").disabled = blocked || changing;
    button("library-write").disabled = blocked || drive !== "A";
    button("library-write").hidden = drive !== "A";
    button("library-rename").disabled = button("library-remove").disabled = blocked || Boolean(mounted);
    button("library-copy").disabled = button("library-export").disabled = blocked;
    button("library-mount").textContent = drive === "C" ? "Mount in C" : "Insert in A";
    detail.textContent = disk ? [drive === "C" ? "10 MB · writable" : "360 KiB · floppy",
      ...[...catalogue!.slots].filter(([, value]) => value.id === disk.id).map(([key]) => key)].join(" · ")
      : "Import a disk or create a blank fixed disk.";
  }

  async function catalogueView(id = list.value) {
    catalogue = await disks.library.catalogue();
    const entries = [...catalogue.disks.values()];
    list.replaceChildren(...entries.map((disk, i) =>
      new Option(`${xtImageDrive(disk.size)} · ${disk.name}  #${i + 1}`, disk.id)));
    if (catalogue.disks.has(id)) list.value = id;
    else if (entries.length) list.selectedIndex = entries.length - 1;
    controls();
  }

  function showState() {
    status.classList.toggle("is-error", Boolean(error) || !disks.available);
    const label = !disks.available ? "This visit only" : error ? "Save failed" : disks.pending ? "Saving…" : "Saved locally";
    if (status.textContent !== label) status.textContent = label;
    if (status.title !== error) status.title = error;
  }

  // Coalesce writes from the same DOS operation. A pause also flushes the last sector.
  function autosave() {
    if (!disks.pending || saving || busy || error || running && performance.now() - lastSave < 500) return;
    saving = true;
    lastSave = performance.now();
    void disks.flush().catch(cause => {
      error = reason(cause);
      message.textContent = `${error} Export your disk before leaving.`;
    }).finally(() => { saving = false; showState(); });
  }

  function refresh(unavailable: boolean, active: boolean) {
    const io = session.machine.io;
    const controllerBusy = "fixedDiskState" in io && io.fixedDiskState().controller.phase !== 0;
    const update = unavailable !== locked || running !== active || transferring !== controllerBusy;
    transferring = controllerBusy;
    locked = unavailable;
    running = active;
    const disabled = unavailable || busy;
    for (const drive of disks.drives) {
      const prefix = drive === "A" ? "disk" : "fixed";
      const name = disks.name(drive), element = at(prefix + "-name");
      if (element.textContent !== (name ?? "Empty")) element.textContent = element.title = name ?? "Empty";
      const motor = at(drive === "A" ? "disk-motor" : "fixed-busy");
      const working = drive === "A" ? io.disketteMotorOn : transferring;
      const label = drive === "A" ? working ? "Motor on" : "Motor off" : working ? "Busy" : "Idle";
      if (motor.textContent !== label) { motor.classList.toggle("is-on", working); motor.textContent = label; }
      const changing = disabled || drive === "C" && (active || transferring);
      button(prefix + "-insert").disabled = changing;
      button(prefix + "-eject").disabled = changing || !name;
      button(prefix + "-export").disabled = disabled || !name || working;
    }
    button("disk-writable").disabled = disabled;
    const permission = at("disk-protection"), mode = io.disketteWritable ? "Writable" : "Write-protected";
    permission.hidden = !session.diskName;
    if (permission.textContent !== mode) permission.textContent = mode;
    if (update || busy) controls();
    autosave();
    showState();
  }

  async function action(output: HTMLElement, work: () => Promise<string>, suspend = false) {
    if (busy || locked) return;
    const resume = suspend ? actions.suspend() : undefined;
    busy = true; output.textContent = ""; actions.refresh();
    try {
      await disks.flush();
      error = "";
      const result = await work();
      if (disks.available) await catalogueView();
      output.textContent = result;
    } catch (cause) { output.textContent = reason(cause); }
    finally { busy = false; controls(); actions.refresh(); resume?.(); }
  }

  async function insert(file: File, drive: XtDrive, writable: boolean) {
    if (file.size !== xtImageSize[drive]) throw new Error(`Drive ${drive} requires ${xtImageSize[drive].toLocaleString()} bytes.`);
    await disks.insert(drive, file.name, new Uint8Array(await file.arrayBuffer()), writable);
    actions.changed(drive);
    list.value = "";
    return drive === "C" ? "Drive C mounted. Choose Quick boot or Run." : "";
  }

  let writable = false;
  for (const drive of disks.drives) {
    const prefix = drive === "A" ? "disk" : "fixed";
    const file = at<HTMLInputElement>(prefix + "-file");
    button(prefix + "-insert").onclick = () => { writable = drive === "C"; file.click(); };
    if (drive === "A") button("disk-writable").onclick = () => { writable = true; file.click(); };
    file.onchange = () => {
      const image = file.files?.[0]; file.value = "";
      if (image) void action(message, () => insert(image, drive, writable), true);
    };
    button(prefix + "-eject").onclick = () => void action(message, async () => {
      await disks.eject(drive); actions.changed(drive); return "";
    }, true);
    button(prefix + "-export").onclick = () => {
      try { message.textContent = `Exported ${downloadDiskImage(disks.name(drive)!, ".img", disks.bytes(drive))}.`; }
      catch (cause) { message.textContent = reason(cause); }
    };
  }
  list.onchange = () => { controls(); libraryMessage.textContent = ""; };
  button("library-open").onclick = () => { actions.openLibrary(); if (disks.available) void action(libraryMessage, async () => ""); };
  button("library-refresh").onclick = () => void action(libraryMessage, async () => "");
  const files = at<HTMLInputElement>("library-file");
  button("library-import").onclick = () => files.click();
  files.onchange = () => {
    const images = [...(files.files ?? [])]; files.value = "";
    if (!images.length) return;
    void action(libraryMessage, async () => {
      for (const file of images) xtImageDrive(file.size);
      for (const file of images) await disks.library.add(file.name, new Uint8Array(await file.arrayBuffer()));
      list.value = "";
      return images.length === 1 ? "Imported one disk." : `Imported ${images.length} disks.`;
    });
  };
  button("library-blank").onclick = () => void action(libraryMessage, async () => {
    await disks.library.add("Blank XT.img", new Uint8Array(xtImageSize.C)); list.value = "";
    return "Blank disk saved. Boot a DOS floppy to partition and format it.";
  });
  function libraryAction(id: string, work: (disk: LibraryDisk) => Promise<string>, suspend = false) {
    button("library-" + id).onclick = () => {
      const disk = selected();
      if (disk) void action(libraryMessage, () => work(disk), suspend);
    };
  }
  async function mount(disk: LibraryDisk, writable: boolean) {
    const drive = xtImageDrive(disk.size);
    const current = disks.mounted(drive)?.disk;
    await disks.mount(current?.id === disk.id ? current : disk, writable);
    actions.changed(drive);
    return drive === "C" ? "Mounted in C. Choose Quick boot or Run." : "Inserted in A.";
  }
  libraryAction("mount", disk => mount(disk, false), true);
  libraryAction("write", disk => mount(disk, true), true);
  libraryAction("export", async disk => `Exported ${downloadDiskImage(disk.name, ".img", await disks.library.read(disk))}.`);
  libraryAction("copy", async disk => {
    await disks.library.add(("Copy of " + disk.name).slice(0, 255), await disks.library.read(disk));
    list.value = ""; return "Saved an independent copy.";
  });
  libraryAction("rename", async disk => {
    const name = window.prompt("Disk name", disk.name)?.trim();
    if (name) await disks.library.rename(disk.id, name);
    return "";
  });
  libraryAction("remove", async disk => {
    if (window.confirm(`Delete “${disk.name}” from this browser?`)) await disks.library.remove(disk.id);
    return "";
  });
  window.addEventListener("beforeunload", event => {
    if (disks.pending) { event.preventDefault(); event.returnValue = true; }
  });
  return {
    refresh,
    get busy() { return busy; },
    observe(dma: XtBoundary["dma"]) { disks.observe(dma); },
    async load() {
      try { await disks.load(); await catalogueView(); }
      catch (cause) { message.textContent = `Disk library unavailable. ${reason(cause)}`; }
    },
    async restore(state: XtSessionState) {
      await disks.restore(state);
      message.textContent = "";
      if (disks.available) await catalogueView();
    },
  };
}
