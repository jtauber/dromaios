import type { LayoutNode, SplitItem, WorkspaceLayout } from "./workspace/layout.js";

const panel = (weight: number, id: string, ...tabs: string[]): SplitItem => ({
  weight, node: { kind: "tabs", id: `bbc-${id}`, panels: [id, ...tabs], active: id, collapsed: false },
});
const column = (id: string, ...items: SplitItem[]): LayoutNode => ({ kind: "split", id, axis: "vertical", items });

export const bbcLayout: WorkspaceLayout = {
  root: { kind: "split", id: "bbc-columns", axis: "horizontal", items: [
    { weight: .41, node: column("computer", panel(.65, "screen"), panel(.35, "walkthrough", "debugger", "rom")) },
    { weight: .27, node: column("processor", panel(.32, "execution"), panel(.21, "registers"), panel(.47, "code", "instruction")) },
    { weight: .32, node: column("storage", panel(.45, "memory"), panel(.27, "drive", "files", "cassette"), panel(.28, "states")) },
  ] },
};
