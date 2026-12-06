import { hex } from "./hex.js";
import { inspectMacResources, compareStackResource, type MacStack } from "./mac-resources.js";
import { memoryLink } from "./memory-link.js";

export function createResourceBrowser(panel: HTMLElement, browseFork: (offset: number, length: number) => void,
  stack: () => MacStack | undefined, browseRam: (address: number) => void) {
  const at = <T extends HTMLElement>(name: string) => panel.querySelector<T>(`[data-rsrc-${name}]`)!;
  const type = at<HTMLSelectElement>("type"), id = at<HTMLSelectElement>("id"), info = at("info");
  const controls = at("selection"), compare = at<HTMLButtonElement>("compare"), result = at("comparison");
  const typeEntry = at<HTMLButtonElement>("type-entry"), reference = at<HTMLButtonElement>("reference");
  const payload = at<HTMLButtonElement>("payload");
  let types: ReturnType<typeof inspectMacResources> = new Map();
  const selectedType = () => types.get(type.value);
  const selected = () => id.value === "" ? undefined : selectedType()?.resources.get(Number(id.value));
  let canCompare = false, previousStep = -1;

  function chooseId(jump: boolean): void {
    result.replaceChildren();
    const resource = selected(), group = selectedType();
    controls.hidden = !resource;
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
  compare.onclick = () => {
    result.replaceChildren();
    const context = stack(), resource = selected();
    if (!context || !resource) return;
    try {
      const { handle, master, start, mismatch } = compareStackResource(context, resource.payload);
      const link = (a: number) => memoryLink(a, browseRam, `$${hex(a, 6)}`);
      result.append("Stack ", link(context.address), " → handle ", link(handle),
        ` → $${hex(master, 8)} · RAM `, link(start), ". ");
      if (mismatch < 0) result.append(`All ${resource.payload.length.toLocaleString("en-US")} bytes match.`);
      else result.append("First difference at ", link(start + mismatch),
        ` · RAM $${hex(context.ram.read(start + mismatch), 2)} · fork $${hex(resource.payload[mismatch]!, 2)}.`);
    } catch (error) { result.textContent = (error as Error).message; }
  };
  return {
    browse(code: string, resourceId: number, offset: number): boolean {
      const resource = types.get(code)?.resources.get(resourceId);
      if (!resource || offset < 0 || offset >= resource.payload.length) return false;
      type.value = code;
      chooseType(String(resourceId)); chooseId(false);
      browseFork(resource.payloadOffset + offset, resource.payload.length - offset);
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
      result.replaceChildren(); compare.disabled = !canCompare || !selected()?.payload.length;
    },
  };
}
