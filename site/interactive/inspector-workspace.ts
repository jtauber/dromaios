import { createPanelUpdates } from "./panel-updates.js";
import { mountWorkspaceControls } from "./workspace/controls.js";
import { createWorkspace } from "./workspace/dock.js";
import type { WorkspaceLayout } from "./workspace/layout.js";

/** Attach the tools' header controls and repaint each inspector when its tab becomes visible. */
export function mountInspectorWorkspace(root: HTMLElement, panels: HTMLElement[], options: {
  machine: string;
  storageKey: string;
  defaults: WorkspaceLayout;
  controls: ReadonlyMap<string, HTMLElement>;
  refresh(id: string): void;
}) {
  const { machine, controls, refresh } = options;
  const updates = createPanelUpdates(root, refresh, `dromaios:inspectors:${machine}:live`);
  const status = document.createElement("span");
  status.className = "workspace-status"; status.setAttribute("role", "status");
  const host = root.querySelector<HTMLElement>("[data-workspace-root]")!;
  const parking = root.querySelector<HTMLElement>("[data-workspace-panels]")!;
  const workspace = createWorkspace(host, parking, panels.map(content => {
    const id = content.dataset.workspacePanel!, tools = document.createElement("span");
    tools.className = "lab-inspector-controls";
    for (const control of [controls.get(id), updates.controls(id)]) if (control) tools.append(control);
    return { id, title: content.dataset.panelTitle!, heading: content.dataset.panelHeading,
      detail: content.dataset.panelDetail, content, controls: tools };
  }), {
    defaults: options.defaults, storageKey: options.storageKey,
    onShow: id => queueMicrotask(() => refresh(id)), onStatus: message => { status.textContent = message; },
  });
  mountWorkspaceControls(document.getElementById(`${machine}-layout-controls`)!, workspace, status);
  return { workspace, updates };
}
