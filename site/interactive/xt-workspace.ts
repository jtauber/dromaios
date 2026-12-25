import { decodeWorkspaceState, encodeWorkspaceState } from "./workspace/state.js";
import { activatePanel, closePanel, collapseGroup, groups, movePanel, normalizeSplit, openPanel, panelGroup } from "./workspace/layout.js";
import type { LayoutNode, Split, TabGroup, WorkspaceLayout } from "./workspace/layout.js";

const group = (id: string): TabGroup => ({ kind: "tabs", id: "xt-" + id, active: id, panels: [id], collapsed: false });
const area = (weight: number, node: LayoutNode) => ({ weight, node });
const column = (id: string, ...items: Split["items"]): Split => ({ id, kind: "split", axis: "vertical", items });
const tools = column("xt-inspectors", area(.31, group("registers")), area(.40, group("code")), area(.29, group("memory")));
export const xtWorkspaceKey = "dromaios:workspace:xt:11";
/** Add a tab without changing which tool is visible or expanding a collapsed group. */
function addTab(layout: WorkspaceLayout, panel: string, destination: TabGroup | undefined): WorkspaceLayout {
  if (!destination || panelGroup(layout, panel)) return layout;
  const next = movePanel(layout, panel, { group: destination.id, side: "tab" });
  return collapseGroup(activatePanel(next, destination.active), destination.id, destination.collapsed);
}
function addSerialTool(layout: WorkspaceLayout): WorkspaceLayout {
  return addTab(layout, "serial", panelGroup(layout, "pic") ?? panelGroup(layout, "registers"));
}
function addChanges(layout: WorkspaceLayout): WorkspaceLayout {
  const destination = panelGroup(layout, "code") ?? groups(layout)[0];
  return destination ? addTab(layout, "log", destination) : openPanel(layout, "log");
}
function addDmaTool(layout: WorkspaceLayout): WorkspaceLayout {
  return addTab(layout, "dma", panelGroup(layout, "drive"));
}
function addInterruptTools(layout: WorkspaceLayout): WorkspaceLayout {
  // Keep a hidden Registers/Disassembly group hidden; the new tools remain available in Panels.
  for (const [panel, beside] of [["calls", "registers"], ["pic", "registers"], ["ports", "code"]] as const) {
    layout = addTab(layout, panel, panelGroup(layout, beside));
  }
  return addDmaTool(layout);
}
export const xtDefaultLayout: WorkspaceLayout = addSerialTool(addInterruptTools(addChanges({ root: { kind: "split", id: "xt-columns", axis: "horizontal", items: [
  area(.42, column("xt-console", area(.50, group("screen")), area(.22, group("execution")), area(.28, group("instruction")))),
  area(.36, tools),
  area(.22, column("xt-session", area(.31, { ...group("rom"), panels: ["rom", "library"] }), area(.25, group("drive")),
    area(.26, { ...group("debugger"), panels: ["debugger", "walkthrough"], active: "walkthrough" }), area(.18, group("snapshot")))),
] } })));

/** Add new tools once per version, preserving existing tabs, hidden panels and relative sizes. */
export function migrateXtWorkspace(storage: { getItem(key: string): string | null; setItem(key: string, value: string): void }): void {
  if (storage.getItem(xtWorkspaceKey) !== null) return;
  const version10 = storage.getItem("dromaios:workspace:xt:10");
  if (version10 !== null) {
    const old = decodeWorkspaceState(version10, ["screen", "execution", "rom", "library", "snapshot", "registers", "code", "memory", "debugger", "instruction", "walkthrough", "log", "drive", "calls", "pic", "ports", "dma"]);
    storage.setItem(xtWorkspaceKey, encodeWorkspaceState(addSerialTool(old)));
    return;
  }
  const version9 = storage.getItem("dromaios:workspace:xt:9");
  if (version9 !== null) {
    const old = decodeWorkspaceState(version9, ["screen", "execution", "rom", "snapshot", "registers", "code", "memory", "debugger", "instruction", "walkthrough", "log", "drive", "calls", "pic", "ports"]);
    storage.setItem(xtWorkspaceKey, encodeWorkspaceState(addDmaTool(old)));
    return;
  }
  const version8 = storage.getItem("dromaios:workspace:xt:8");
  if (version8 !== null) {
    const old = decodeWorkspaceState(version8, ["screen", "execution", "rom", "snapshot", "registers", "code", "memory", "debugger", "instruction", "walkthrough", "log", "drive", "calls"]);
    // Call stack already existed in this version; preserve a deliberate choice to hide it.
    const withTools = addInterruptTools(old);
    storage.setItem(xtWorkspaceKey, encodeWorkspaceState(panelGroup(old, "calls") ? withTools : closePanel(withTools, "calls")));
    return;
  }
  const version7 = storage.getItem("dromaios:workspace:xt:7");
  if (version7 !== null) {
    const old = decodeWorkspaceState(version7, ["screen", "execution", "rom", "snapshot", "registers", "code", "memory", "debugger", "instruction", "walkthrough", "log", "drive"]);
    storage.setItem(xtWorkspaceKey, encodeWorkspaceState(addInterruptTools(old)));
    return;
  }
  // Add the drive below Firmware when it is visible. Custom layouts that hid
  // Firmware can open Drive A from the Panels menu.
  function saveWithDrive(layout: WorkspaceLayout): void {
    const firmware = panelGroup(layout, "rom");
    const next = firmware ? movePanel(layout, "drive", { group: firmware.id, side: "below" }) : layout;
    storage.setItem(xtWorkspaceKey, encodeWorkspaceState(addInterruptTools(next)));
  }
  const version6 = storage.getItem("dromaios:workspace:xt:6");
  if (version6 !== null) {
    saveWithDrive(decodeWorkspaceState(version6, ["screen", "execution", "rom", "snapshot", "registers", "code", "memory", "debugger", "instruction", "walkthrough", "log"]));
    return;
  }
  const version5 = storage.getItem("dromaios:workspace:xt:5");
  if (version5 !== null) {
    const old = decodeWorkspaceState(version5, ["screen", "execution", "rom", "snapshot", "registers", "code", "memory", "debugger", "instruction", "walkthrough"]);
    saveWithDrive(addChanges(old));
    return;
  }
  function addDebugger(layout: WorkspaceLayout): WorkspaceLayout {
    const destination = panelGroup(layout, "rom") ?? panelGroup(layout, "snapshot");
    return destination ? movePanel(layout, "debugger", { group: destination.id, side: "below" }) : openPanel(layout, "debugger");
  }
  function save(layout: WorkspaceLayout): void {
    const destination = panelGroup(layout, "execution") ?? panelGroup(layout, "registers") ?? groups(layout)[0];
    layout = destination ? movePanel(layout, "instruction", { group: destination.id, side: "below" }) : openPanel(layout, "instruction");
    const debuggerGroup = panelGroup(layout, "debugger");
    const guideDestination = debuggerGroup ?? groups(layout)[0];
    layout = guideDestination ? movePanel(layout, "walkthrough", { group: guideDestination.id, side: debuggerGroup ? "tab" : "below" }) : openPanel(layout, "walkthrough");
    saveWithDrive(addChanges(layout));
  }
  const version4 = storage.getItem("dromaios:workspace:xt:4");
  if (version4 !== null) {
    save(decodeWorkspaceState(version4, ["screen", "execution", "rom", "snapshot", "registers", "code", "memory", "debugger"]));
    return;
  }
  const version3 = storage.getItem("dromaios:workspace:xt:3");
  if (version3 !== null) {
    const old = decodeWorkspaceState(version3, ["screen", "execution", "rom", "snapshot", "registers", "code", "memory"]);
    save(addDebugger(old));
    return;
  }
  const version2 = storage.getItem("dromaios:workspace:xt:2");
  if (version2 !== null) {
    const old = decodeWorkspaceState(version2, ["screen", "execution", "rom", "snapshot", "registers", "code"]);
    const destination = panelGroup(old, "code") ?? panelGroup(old, "registers");
    const layout = destination ? movePanel(old, "memory", { group: destination.id, side: "below" }) : openPanel(old, "memory");
    save(addDebugger(layout));
    return;
  }
  const saved = storage.getItem("dromaios:workspace:xt:1");
  if (saved === null) return;
  const old = decodeWorkspaceState(saved, ["screen", "execution", "rom", "snapshot"]);
  const root = old.root ? normalizeSplit({ kind: "split", id: "xt-expanded", axis: "horizontal", items: [
    area(.64, old.root), area(.36, tools),
  ] }) : tools;
  save(addDebugger({ root }));
}
