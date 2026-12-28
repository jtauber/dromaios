import assert from "node:assert/strict";
import { test } from "node:test";
import { apple2WorkspaceKey, migrateApple2Workspace } from "../../site/interactive/apple2-workspace.js";
import { closePanel, groups, panelGroup } from "../../site/interactive/workspace/layout.js";
import type { WorkspaceLayout } from "../../site/interactive/workspace/layout.js";
import { decodeWorkspaceState, encodeWorkspaceState } from "../../site/interactive/workspace/state.js";

const ids = ["screen", "execution", "rom", "code"];
test("MLI joins Disk without reopening Game or changing the selected tool", () => {
  const tools = ["disk", "game", "code", "mli"];
  const layout: WorkspaceLayout = { root: { kind: "tabs", id: "tools", panels: ["code", "disk"], active: "code", collapsed: true } };
  const storage = preferences();
  storage.setItem("dromaios:workspace:apple2:13", encodeWorkspaceState(layout));
  migrateApple2Workspace(storage, tools);
  const next = decodeWorkspaceState(storage.getItem(apple2WorkspaceKey)!, tools);
  assert.deepEqual(next.root, { ...layout.root, panels: ["code", "disk", "mli"] });
});

test("the Game port joins System once without reopening previously hidden tools", () => {
  const tools = ["system", "game", "code", "applesoft-events"];
  const layout: WorkspaceLayout = { root: { kind: "tabs", id: "tools", panels: ["code", "system"], active: "code", collapsed: true } };
  const storage = preferences();
  storage.setItem("dromaios:workspace:apple2:12", encodeWorkspaceState(layout));
  migrateApple2Workspace(storage, tools);
  const next = decodeWorkspaceState(storage.getItem(apple2WorkspaceKey)!, tools);
  assert.deepEqual(next.root, { ...layout.root, panels: ["code", "system", "game"] });
  storage.setItem(apple2WorkspaceKey, encodeWorkspaceState(closePanel(next, "game")));
  migrateApple2Workspace(storage, tools);
  assert.equal(panelGroup(decodeWorkspaceState(storage.getItem(apple2WorkspaceKey)!, tools), "game"), undefined);
});

const original: WorkspaceLayout = { root: { kind: "split", id: "column", axis: "vertical", items: [
  { weight: 60, node: { kind: "tabs", id: "screen", panels: ["screen"], active: "screen", collapsed: false } },
  { weight: 40, node: { kind: "tabs", id: "tools", panels: ["rom", "code"], active: "code", collapsed: true } },
] } };
function preferences(layout?: WorkspaceLayout) {
  const values = new Map<string, string>(layout ? [["dromaios:workspace:apple2", encodeWorkspaceState(layout)]] : []);
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
}

test("older Apple II workspaces gain execution controls beneath the screen without rearranging other tools", () => {
  const storage = preferences(original);
  migrateApple2Workspace(storage, ids);
  const migrated = decodeWorkspaceState(storage.getItem(apple2WorkspaceKey)!, ids);
  assert.deepEqual(groups(migrated).map(group => group.panels), [["screen"], ["execution"], ["rom", "code"]]);
  assert.deepEqual(panelGroup(migrated, "code"), panelGroup(original, "code"));
  assert.equal(migrated.root?.kind, "split");
  if (migrated.root?.kind === "split") {
    const weights = migrated.root.items.map(item => item.weight);
    assert.equal(weights[2], 40);
    assert.equal(weights[0]! + weights[1]!, 60);
    assert.ok(weights[0]! > weights[1]!);
  }
  storage.setItem(apple2WorkspaceKey, encodeWorkspaceState(closePanel(migrated, "execution")));
  const hidden = storage.getItem(apple2WorkspaceKey);
  migrateApple2Workspace(storage, ids);
  assert.equal(storage.getItem(apple2WorkspaceKey), hidden, "later choices to hide controls survive reloads");
});

test("execution controls are accessible when an older workspace has no screen or no open panels", () => {
  for (const layout of [closePanel(original, "screen"), { root: null }]) {
    const storage = preferences(layout);
    migrateApple2Workspace(storage, ids);
    const migrated = decodeWorkspaceState(storage.getItem(apple2WorkspaceKey)!, ids);
    const execution = panelGroup(migrated, "execution");
    assert.equal(execution?.active, "execution");
    assert.equal(execution?.collapsed, false);
    for (const group of groups(layout)) for (const id of group.panels) assert.ok(panelGroup(migrated, id));
  }
  const fresh = preferences();
  migrateApple2Workspace(fresh, ids);
  assert.equal(fresh.getItem(apple2WorkspaceKey), null, "new visitors use the default layout");
});

test("saved layouts gain a watch tab once while preserving memory selection, collapse, and hidden execution controls", () => {
  const ids = ["screen", "execution", "memory", "watches"];
  const layout: WorkspaceLayout = { root: { kind: "tabs", id: "memory-tools", panels: ["memory"], active: "memory", collapsed: true } };
  const storage = preferences();
  storage.setItem("dromaios:workspace:apple2:2", encodeWorkspaceState(layout));
  migrateApple2Workspace(storage, ids);
  const updated = decodeWorkspaceState(storage.getItem(apple2WorkspaceKey)!, ids);
  assert.deepEqual(panelGroup(updated, "memory"), { ...layout.root, panels: ["memory", "watches"] });
  assert.equal(panelGroup(updated, "execution"), undefined);
  storage.setItem(apple2WorkspaceKey, encodeWorkspaceState(closePanel(updated, "watches")));
  migrateApple2Workspace(storage, ids);
  assert.equal(panelGroup(decodeWorkspaceState(storage.getItem(apple2WorkspaceKey)!, ids), "watches"), undefined);
});

test("version 3 gains Call stack beside Stack without reopening hidden Watches or other instruments", () => {
  const ids = ["stack", "calls", "memory", "watches", "execution"];
  const layout: WorkspaceLayout = { root: { kind: "tabs", id: "tools", panels: ["stack", "memory"], active: "memory", collapsed: true } };
  const storage = preferences(); storage.setItem("dromaios:workspace:apple2:3", encodeWorkspaceState(layout));
  migrateApple2Workspace(storage, ids);
  const updated = decodeWorkspaceState(storage.getItem(apple2WorkspaceKey)!, ids);
  assert.deepEqual(panelGroup(updated, "calls"), { ...layout.root, panels: ["stack", "memory", "calls"] });
  assert.equal(panelGroup(updated, "watches"), undefined); assert.equal(panelGroup(updated, "execution"), undefined);
  storage.setItem(apple2WorkspaceKey, encodeWorkspaceState(closePanel(updated, "calls")));
  migrateApple2Workspace(storage, ids);
  assert.equal(panelGroup(decodeWorkspaceState(storage.getItem(apple2WorkspaceKey)!, ids), "calls"), undefined);
});


test("version 4 gains Device activity beside System without reopening hidden instruments or changing its active tab", () => {
  const ids = ["system", "activity", "rom", "calls", "watches", "execution"];
  const layout: WorkspaceLayout = { root: { kind: "tabs", id: "tools", panels: ["system", "rom"], active: "rom", collapsed: true } };
  const storage = preferences(); storage.setItem("dromaios:workspace:apple2:4", encodeWorkspaceState(layout));
  migrateApple2Workspace(storage, ids);
  const updated = decodeWorkspaceState(storage.getItem(apple2WorkspaceKey)!, ids);
  assert.deepEqual(panelGroup(updated, "activity"), { ...layout.root, panels: ["system", "rom", "activity"] });
  for (const id of ["calls", "watches", "execution"]) assert.equal(panelGroup(updated, id), undefined);
  storage.setItem(apple2WorkspaceKey, encodeWorkspaceState(closePanel(updated, "activity")));
  migrateApple2Workspace(storage, ids);
  assert.equal(panelGroup(decodeWorkspaceState(storage.getItem(apple2WorkspaceKey)!, ids), "activity"), undefined);
});

test("version 5 gains Walkthrough beside ROM without reopening hidden instruments or changing selection", () => {
  const ids = ["rom", "walkthrough", "system", "activity", "calls", "watches", "execution"];
  const layout: WorkspaceLayout = { root: { kind: "tabs", id: "tools", panels: ["rom", "system"], active: "system", collapsed: true } };
  const storage = preferences(); storage.setItem("dromaios:workspace:apple2:5", encodeWorkspaceState(layout));
  migrateApple2Workspace(storage, ids);
  const updated = decodeWorkspaceState(storage.getItem(apple2WorkspaceKey)!, ids);
  assert.deepEqual(panelGroup(updated, "walkthrough"), { ...layout.root, panels: ["rom", "system", "walkthrough"] });
  for (const id of ["activity", "calls", "watches", "execution"]) assert.equal(panelGroup(updated, id), undefined);
  storage.setItem(apple2WorkspaceKey, encodeWorkspaceState(closePanel(updated, "walkthrough")));
  migrateApple2Workspace(storage, ids);
  assert.equal(panelGroup(decodeWorkspaceState(storage.getItem(apple2WorkspaceKey)!, ids), "walkthrough"), undefined);
});

test("version 6 adds Saved states beside ROM once and preserves hidden tools and selection", () => {
  const ids = ["rom", "states", "walkthrough", "activity", "execution"];
  const layout: WorkspaceLayout = { root: { kind: "tabs", id: "tools", panels: ["rom"], active: "rom", collapsed: true } };
  const storage = preferences(); storage.setItem("dromaios:workspace:apple2:6", encodeWorkspaceState(layout));
  migrateApple2Workspace(storage, ids);
  const updated = decodeWorkspaceState(storage.getItem(apple2WorkspaceKey)!, ids);
  assert.deepEqual(panelGroup(updated, "states"), { ...layout.root, panels: ["rom", "states"] });
  for (const id of ["walkthrough", "activity", "execution"]) assert.equal(panelGroup(updated, id), undefined);
  storage.setItem(apple2WorkspaceKey, encodeWorkspaceState(closePanel(updated, "states")));
  migrateApple2Workspace(storage, ids);
  assert.equal(panelGroup(decodeWorkspaceState(storage.getItem(apple2WorkspaceKey)!, ids), "states"), undefined);
});

test("version 7 gains the Applesoft listing beside Disassembly and keeps the user's tab selection", () => {
  const tools = [...ids, "applesoft", "states"];
  const storage = preferences();
  storage.setItem("dromaios:workspace:apple2:7", encodeWorkspaceState(original));
  migrateApple2Workspace(storage, tools);
  const updated = decodeWorkspaceState(storage.getItem(apple2WorkspaceKey)!, tools);
  assert.deepEqual(panelGroup(updated, "applesoft"), { ...panelGroup(original, "code"), panels: ["rom", "code", "applesoft"] });
  assert.equal(panelGroup(updated, "states"), undefined);
});

test("version 8 adds Variables beside Stack without reopening a closed Applesoft listing", () => {
  const tools = ["stack", "calls", "variables", "applesoft", "code"];
  const layout: WorkspaceLayout = { root: { kind: "tabs", id: "stack-tools", panels: ["stack", "calls", "code"], active: "calls", collapsed: true } };
  const storage = preferences();
  storage.setItem("dromaios:workspace:apple2:8", encodeWorkspaceState(layout));
  migrateApple2Workspace(storage, tools);
  const updated = decodeWorkspaceState(storage.getItem(apple2WorkspaceKey)!, tools);
  assert.deepEqual(panelGroup(updated, "variables"), { ...layout.root, panels: ["stack", "calls", "code", "variables"] });
  assert.equal(panelGroup(updated, "applesoft"), undefined);
});

test("version 9 adds Applesoft stack beside Variables or Stack and preserves closed tabs", () => {
  const tools = ["stack", "variables", "applesoft-stack"];
  for (const previous of [["variables"], ["stack"]]) {
    const layout: WorkspaceLayout = { root: { kind: "tabs", id: "basic", panels: previous, active: previous[0]!, collapsed: true } };
    const storage = preferences(); storage.setItem("dromaios:workspace:apple2:9", encodeWorkspaceState(layout));
    migrateApple2Workspace(storage, tools);
    const next = decodeWorkspaceState(storage.getItem(apple2WorkspaceKey)!, tools);
    assert.deepEqual(next.root, { ...layout.root, panels: [...previous, "applesoft-stack"] });
    storage.setItem(apple2WorkspaceKey, encodeWorkspaceState(closePanel(next, "applesoft-stack")));
    migrateApple2Workspace(storage, tools);
    assert.equal(panelGroup(decodeWorkspaceState(storage.getItem(apple2WorkspaceKey)!, tools), "applesoft-stack"), undefined);
  }
});

test("version 10 adds Applesoft history beside the listing or Disassembly without reopening a closed tool", () => {
  const tools = ["code", "applesoft", "applesoft-history", "variables", "applesoft-stack"];
  for (const neighbor of ["applesoft", "code"]) {
    const layout: WorkspaceLayout = { root: { kind: "tabs", id: "tools", panels: [neighbor, "variables"], active: neighbor, collapsed: true } };
    const storage = preferences(); storage.setItem("dromaios:workspace:apple2:10", encodeWorkspaceState(layout));
    migrateApple2Workspace(storage, tools);
    const next = decodeWorkspaceState(storage.getItem(apple2WorkspaceKey)!, tools);
    assert.deepEqual(next.root, { ...layout.root, panels: [neighbor, "variables", "applesoft-history"] });
    storage.setItem(apple2WorkspaceKey, encodeWorkspaceState(closePanel(next, "applesoft-history")));
    migrateApple2Workspace(storage, tools);
    assert.equal(panelGroup(decodeWorkspaceState(storage.getItem(apple2WorkspaceKey)!, tools), "applesoft-history"), undefined);
  }
});

test("version 11 introduces Applesoft events once and keeps previously hidden history closed", () => {
  const tools = ["code", "applesoft", "applesoft-history", "applesoft-events"];
  for (const neighbor of ["applesoft", "code"]) {
    const layout: WorkspaceLayout = { root: { kind: "tabs", id: "tools", panels: [neighbor], active: neighbor, collapsed: true } };
    const storage = preferences(); storage.setItem("dromaios:workspace:apple2:11", encodeWorkspaceState(layout));
    migrateApple2Workspace(storage, tools);
    const next = decodeWorkspaceState(storage.getItem(apple2WorkspaceKey)!, tools);
    assert.deepEqual(next.root, { ...layout.root, panels: [neighbor, "applesoft-events"] });
    storage.setItem(apple2WorkspaceKey, encodeWorkspaceState(closePanel(next, "applesoft-events")));
    migrateApple2Workspace(storage, tools);
    assert.equal(panelGroup(decodeWorkspaceState(storage.getItem(apple2WorkspaceKey)!, tools), "applesoft-events"), undefined);
  }
});
