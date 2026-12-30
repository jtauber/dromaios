import { createEventStopList } from "./event-stop-list.js";
import { decodeFileStops, describeFileStop, fileByte, possibleBloadByte, type Apple2FileByte, type Apple2FileStop } from "./apple2-file-stops.js";
import type { Apple2DiskTrace } from "./apple2-disk-trace.js";

export function createApple2FileStopsView(panel: HTMLElement, trace: Apple2DiskTrace, record: HTMLInputElement) {
  const section = panel.querySelector<HTMLDetailsElement>("[data-file-stops]")!;
  const name = section.querySelector<HTMLInputElement>("[data-file-name]")!;
  const offset = section.querySelector<HTMLInputElement>("[data-file-offset]")!;
  const direction = section.querySelector<HTMLSelectElement>("[data-file-direction]")!;
  const actions = panel.querySelector<HTMLElement>("[data-file-actions]")!;
  const bload = actions.querySelector<HTMLButtonElement>("[data-file-bload]")!;
  const sector = actions.querySelector<HTMLButtonElement>("[data-file-sector]")!;
  const warning = section.querySelector<HTMLElement>("[data-file-warning]")!;
  function showWarning(): void {
    warning.hidden = record.checked || !trace.points.some(point => point.enabled && point.direction === "field");
  }
  const list = createEventStopList<Apple2FileStop>(section, {
    storageKey: "dromaios:apple2:file-stops:1", key: describeFileStop, describe: describeFileStop,
    values: () => trace.points, set: trace.setPoints, decode: decodeFileStops, changed: showWarning,
  });
  record.addEventListener("change", showWarning);
  showWarning();
  let selected: Apple2FileByte | undefined;
  for (const kind of ["read", "sector", "write", "field", "bload"] as const) {
    panel.querySelector<HTMLButtonElement>(`[data-file-${kind}]`)!.onclick = () => {
      if (!selected) return;
      list.add({ name: selected.name, offset: selected.offset, direction: kind });
      section.open = true;
      section.scrollIntoView({ block: "nearest" });
    };
  }
  name.oninput = offset.oninput = direction.onchange = () => name.setCustomValidity("");
  section.querySelector<HTMLFormElement>("form")!.onsubmit = event => {
    event.preventDefault();
    const point = fileByte(name.value.trim().toUpperCase(), parseInt(offset.value, 16));
    if (!point) {
      name.setCustomValidity("Enter a DOS name or a ProDOS path beginning with /VOLUME/ and a valid offset.");
      name.reportValidity();
      return;
    }
    if (direction.value === "bload" && !possibleBloadByte(point)) {
      name.setCustomValidity("BLOAD needs a DOS 3.3 binary name and a payload offset starting at $04.");
      name.reportValidity();
      return;
    }
    if (direction.value === "sector" && !point.name.startsWith("/")) {
      name.setCustomValidity("Use a full ProDOS path beginning with /VOLUME/ for a ProDOS sector stop.");
      name.reportValidity();
      return;
    }
    list.add({ ...point, direction: direction.value as Apple2FileStop["direction"] });
  };
  return {
    select(byte?: Apple2FileByte, binary = false) {
      selected = byte;
      actions.hidden = !byte;
      sector.hidden = !byte?.name.startsWith("/");
      bload.hidden = !binary;
      bload.disabled = !byte || !possibleBloadByte(byte);
    },
  };
}
