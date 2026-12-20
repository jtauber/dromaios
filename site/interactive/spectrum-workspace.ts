import type { LayoutNode, SplitItem, WorkspaceLayout } from "./workspace/layout.js";

const panel = (weight: number, id: string): SplitItem => ({
  weight, node: { kind: "tabs", id: `spectrum-${id}`, panels: [id], active: id, collapsed: false },
});
const column = (id: string, ...items: SplitItem[]): LayoutNode => ({ kind: "split", id, axis: "vertical", items });

export const spectrumLayout: WorkspaceLayout = {
  root: { kind: "split", id: "spectrum-columns", axis: "horizontal", items: [
    { weight: .42, node: column("computer", panel(.62, "screen"), panel(.38, "keyboard")) },
    { weight: .26, node: column("processor", panel(.24, "execution"), panel(.28, "registers"), panel(.48, "code")) },
    { weight: .32, node: column("storage", panel(.19, "rom"), panel(.51, "memory"), panel(.30, "states")) },
  ] },
};
