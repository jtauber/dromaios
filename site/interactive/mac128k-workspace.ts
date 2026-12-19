import { groups, movePanel, panelGroup, type TabGroup, type WorkspaceLayout } from "./workspace/layout.js";
import { decodeWorkspaceState, encodeWorkspaceState } from "./workspace/state.js";

const group = (id: string, ...tabs: string[]): TabGroup => ({ kind: "tabs", id: "mac-" + id, active: id, panels: [id, ...tabs], collapsed: false });
export const macLayout: WorkspaceLayout = { root: { kind: "split", id: "mac-columns", axis: "horizontal", items: [
  { weight: .55, node: { kind: "split", id: "mac-console", axis: "vertical", items: [
    { weight: .58, node: group("screen") }, { weight: .12, node: group("execution") },
    { weight: .3, node: { kind: "split", id: "mac-media-tools", axis: "horizontal", items: [
      { weight: .5, node: group("media", "mfs", "clipboard", "windows", "regions", "events") }, { weight: .5, node: group("session") },
    ] } },
  ] } },
  { weight: .45, node: { kind: "split", id: "mac-debugger", axis: "vertical", items: [
    { weight: .26, node: group("registers", "calls", "heap") }, { weight: .43, node: group("code", "toolbox-history", "disk-io") },
    { weight: .31, node: group("memory") },
  ] } },
] } };

export const macWorkspaceKey = "dromaios:workspace:mac128k:3";

/** Keep the existing layout and add each generation of inspectors once. */
export function migrateMacWorkspace(storage: Pick<Storage, "getItem" | "setItem">): void {
  if (storage.getItem(macWorkspaceKey) !== null) return;
  const withCpu = storage.getItem("dromaios:workspace:mac128k:2");
  const previous = withCpu ?? storage.getItem("dromaios:workspace:mac128k:1");
  if (previous === null) return;
  let layout = decodeWorkspaceState(previous, ["screen", "execution", "media", "session", "registers", "code"]);
  const anchor = panelGroup(layout, "screen") ?? groups(layout)[0];
  if (withCpu === null && anchor) {
    layout = movePanel(layout, "registers", { group: anchor.id, side: "right" });
    layout = movePanel(layout, "code", { group: panelGroup(layout, "registers")!.id, side: "below" });
  }
  const debuggerGroup = panelGroup(layout, "code") ?? anchor;
  if (debuggerGroup) layout = movePanel(layout, "memory", { group: debuggerGroup.id, side: "below" });
  storage.setItem(macWorkspaceKey, encodeWorkspaceState(layout));
}
