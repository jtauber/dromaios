import type { LayoutNode, SplitItem, WorkspaceLayout } from "./workspace/layout.js";
import { withTab } from "./workspace/layout.js";
import { decodeWorkspaceState, encodeWorkspaceState } from "./workspace/state.js";
import type { StateStorage } from "./named-state-storage.js";

const panel = (weight: number, id: string, ...tabs: string[]): SplitItem => ({
  weight, node: { kind: "tabs", id: `spectrum-${id}`, panels: [id, ...tabs], active: id, collapsed: false },
});
const column = (id: string, ...items: SplitItem[]): LayoutNode => ({ kind: "split", id, axis: "vertical", items });

export const spectrumLayout: WorkspaceLayout = {
  root: { kind: "split", id: "spectrum-columns", axis: "horizontal", items: [
    { weight: .42, node: column("computer", panel(.62, "screen"), panel(.38, "keyboard", "walkthrough", "debugger")) },
    { weight: .26, node: column("processor", panel(.24, "execution"), panel(.28, "registers"), panel(.48, "code")) },
    { weight: .32, node: column("storage", panel(.18, "rom"), panel(.43, "memory"), panel(.39, "states", "ula", "cassette")) },
  ] },
};

export const spectrumWorkspaceKey = "dromaios:workspace:spectrum:3";

export function migrateSpectrumLayout(storage: Pick<StateStorage, "getItem" | "setItem">, ids: readonly string[]) {
  if (storage.getItem(spectrumWorkspaceKey) !== null) return;
  const previous = storage.getItem("dromaios:workspace:spectrum:2");
  const saved = previous ?? storage.getItem("dromaios:workspace:spectrum:1");
  if (!saved) return;
  let layout = decodeWorkspaceState(saved, ids);
  if (!previous) {
    layout = withTab(layout, "walkthrough", "keyboard");
    layout = withTab(layout, "debugger", "keyboard");
    layout = withTab(layout, "ula", "states");
  }
  layout = withTab(layout, "cassette", "states");
  storage.setItem(spectrumWorkspaceKey, encodeWorkspaceState(layout));
}
