import type { SplitItem, WorkspaceLayout } from "./workspace/layout.js";

const panel = (weight: number, id: string, ...tabs: string[]): SplitItem => ({
  weight, node: { kind: "tabs", id: `altair-${id}`, panels: [id, ...tabs], active: id, collapsed: false },
});

export const altairLayout: WorkspaceLayout = {
  root: { kind: "split", id: "altair-columns", axis: "horizontal", items: [
    { weight: .66, node: { kind: "split", id: "computer", axis: "vertical", items: [
      panel(.54, "panel"),
      { weight: .46, node: { kind: "split", id: "experiments", axis: "horizontal", items: [
        panel(.46, "walkthrough", "debugger"), panel(.54, "memory"),
      ] } },
    ] } },
    { weight: .34, node: { kind: "split", id: "processor", axis: "vertical", items: [
      panel(.24, "registers"), panel(.50, "code"), panel(.26, "states"),
    ] } },
  ] },
};
