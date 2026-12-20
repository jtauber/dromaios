import { hex } from "./hex.js";
import { inspectMacResources, compareStackResource, type MacResource, type MacResourceKey, type MacResourceLocation, type MacStack } from "./mac-resources.js";
import { createMacFontView, type MacFontActions } from "./mac-font-view.js";
import { inspectMacMenu } from "./mac-menu.js";
import { memoryLink } from "./memory-link.js";

export function createResourceBrowser(panel: HTMLElement, browseFork: (offset: number, length: number, reveal?: boolean) => void,
  stack: () => MacStack | undefined, browseRam: (address: number) => void,
  fontActions: MacFontActions, follow: (key: MacResourceKey) => void) {
  const at = <T extends HTMLElement>(name: string) => panel.querySelector<T>(`[data-rsrc-${name}]`)!;
  const type = at<HTMLSelectElement>("type"), id = at<HTMLSelectElement>("id"), info = at("info");
  const controls = at("selection"), compare = at<HTMLButtonElement>("compare"), result = at("comparison");
  const typeEntry = at<HTMLButtonElement>("type-entry"), reference = at<HTMLButtonElement>("reference");
  const payload = at<HTMLButtonElement>("payload");
  const heap = at<HTMLButtonElement>("heap");
  const font = createMacFontView(at("font"), (offset, length) => browseFork(offset, length, true), browseRam, fontActions);
  const menu = at("menu"), menuTitle = at("menu-title"), menuTable = at<HTMLTableElement>("menu-items");
  let types: ReturnType<typeof inspectMacResources> = new Map();
  const selectedType = () => types.get(type.value);
  const selected = () => id.value === "" ? undefined : selectedType()?.resources.get(Number(id.value));
  let canCompare = false, previousStep = -1;

  function showMenu(resource?: MacResource): void {
    const body = menuTable.tBodies[0]!;
    body.replaceChildren();
    menu.hidden = !resource;
    if (!resource) return;
    menuTable.hidden = true;
    try {
      const { id, title, definition, items } = inspectMacMenu(resource.payload);
      menuTitle.textContent = `${title === "\x14" ? "Apple" : title} · menu ${id}`;
      if (definition !== 0) { menuTitle.append(` · custom menu definition ${definition}`); return; }
      if (!items.length) { menuTitle.append(" · no items"); return; }
      menuTable.hidden = false;
      for (const [index, item] of items.entries()) {
        const row = body.insertRow(), button = document.createElement("button");
        button.type = "button"; button.className = "lab-memory-link";
        button.textContent = item.name === "-" ? "Separator" : item.name;
        button.title = `Inspect the shortcut byte for item ${index + 1}`;
        button.onclick = () => browseFork(resource.payloadOffset + item.keyOffset, 1);
        row.insertCell().textContent = String(index + 1);
        row.insertCell().append(button);
        row.insertCell().textContent = item.shortcut ? `Command-${item.shortcut}` : "—";
      }
    } catch (error) { menuTitle.textContent = (error as Error).message; }
  }

  function chooseId(jump: boolean, target?: MacResourceLocation): void {
    result.replaceChildren();
    const resource = selected(), group = selectedType();
    controls.hidden = !resource;
    showMenu(type.value === "MENU" ? resource : undefined);
    font.show(type.value === "FONT" ? group?.resources : undefined, Number(id.value), target);
    font.refreshRam(canCompare);
    compare.disabled = !canCompare || !resource?.payload.length;
    if (!resource || !group) return;
    typeEntry.textContent = `Type entry $${hex(group.typeOffset, 4)}`;
    reference.textContent = `Reference $${hex(resource.referenceOffset, 4)}`;
    payload.textContent = `Payload $${hex(resource.payloadOffset, 4)} · ${resource.payload.length.toLocaleString("en-US")} bytes`;
    if (jump) browseFork(resource.payloadOffset, resource.payload.length);
  }
  function chooseType(previousId?: string): void {
    const group = selectedType();
    id.replaceChildren(...Array.from(group?.resources.keys() ?? [], key => new Option(String(key))));
    id.disabled = !id.options.length;
    if (previousId && group?.resources.has(Number(previousId))) id.value = previousId;
  }
  type.onchange = () => { chooseType(); chooseId(true); };
  id.onchange = () => chooseId(true);
  typeEntry.onclick = () => browseFork(selectedType()!.typeOffset, 8);
  reference.onclick = () => browseFork(selected()!.referenceOffset, 12);
  payload.onclick = () => { const r = selected()!; browseFork(r.payloadOffset, r.payload.length); };
  function showComparison(context: MacStack, { handle, master, start, mismatch }: ReturnType<typeof compareStackResource>,
    source: "stack" | "heap"): void {
    result.replaceChildren();
    const resource = selected()!;
    const link = (a: number) => memoryLink(a, browseRam, `$${hex(a, 6)}`);
    if (source === "stack") result.append("Stack ", link(context.address), " → handle ");
    else result.append("Heap handle ");
    result.append(link(handle), ` → $${hex(master, 8)} · RAM `, link(start), ". ");
    if (mismatch < 0) result.append(`All ${resource.payload.length.toLocaleString("en-US")} bytes match.`);
    else result.append("First difference at ", link(start + mismatch),
      ` · RAM $${hex(context.ram.read(start + mismatch), 2)} · fork $${hex(resource.payload[mismatch]!, 2)}.`);
  }
  function compareSelected(): void {
    const context = stack(), resource = selected();
    if (!context || !resource) return;
    try { showComparison(context, compareStackResource(context, resource.payload), "stack"); }
    catch (error) { result.textContent = (error as Error).message; }
  }
  compare.onclick = compareSelected;
  heap.onclick = () => {
    result.replaceChildren();
    try { follow({ type: type.value, id: Number(id.value) }); }
    catch (error) { result.textContent = (error as Error).message; }
  };
  return {
    compareSelected,
    showComparison,
    browse(target: MacResourceLocation): boolean {
      const { type: code, id: resourceId, offset, glyph } = target;
      const resource = types.get(code)?.resources.get(resourceId);
      if (!resource || offset < 0 || offset >= resource.payload.length) return false;
      type.value = code;
      chooseType(String(resourceId)); chooseId(false, target);
      browseFork(resource.payloadOffset + offset, resource.payload.length - offset);
      if (glyph !== undefined) at("font").scrollIntoView({ block: "nearest" });
      return true;
    },
    load(read: (() => Uint8Array) | undefined, preserve: boolean): void {
      const oldType = type.value, oldId = id.value;
      panel.hidden = !read;
      types.clear(); type.replaceChildren(); info.textContent = "";
      if (read) {
        try {
          types = inspectMacResources(read());
          type.add(new Option("Choose type", ""));
          for (const code of types.keys()) type.add(new Option(code, code));
          if (!types.size) info.textContent = "The resource map contains no types.";
        } catch (error) { info.textContent = (error as Error).message; }
      }
      type.disabled = !types.size;
      if (preserve && types.has(oldType)) type.value = oldType;
      chooseType(preserve ? oldId : undefined); chooseId(false);
    },
    refreshRam(available: boolean, step: number): void {
      if (canCompare === available && step === previousStep) return;
      canCompare = available; previousStep = step;
      heap.disabled = !available;
      font.refreshRam(available);
      result.replaceChildren(); compare.disabled = !canCompare || !selected()?.payload.length;
    },
  };
}
