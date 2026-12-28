import type { LayoutNode, SplitItem, WorkspaceLayout } from "./workspace/layout.js";

const panel = (weight: number, id: string, ...tabs: string[]): SplitItem => ({
  weight, node: { kind: "tabs", id: `c64-${id}`, panels: [id, ...tabs], active: id, collapsed: false },
});
const column = (id: string, ...items: SplitItem[]): LayoutNode => ({ kind: "split", id, axis: "vertical", items });

export const c64Layout: WorkspaceLayout = {
  root: { kind: "split", id: "c64-columns", axis: "horizontal", items: [
    { weight: .41, node: column("computer", panel(.62, "screen", "drive-cpu", "gcr"), panel(.38, "walkthrough", "drive", "files", "iec", "keyboard", "rom")) },
    { weight: .27, node: column("processor", panel(.32, "execution"), panel(.21, "registers"), panel(.47, "code", "instruction", "stack")) },
    { weight: .32, node: column("board", panel(.42, "memory"), panel(.30, "video", "sid", "cia1", "cia2", "bus", "via1", "via2"), panel(.28, "states", "debugger", "drive-stops")) },
  ] },
};
