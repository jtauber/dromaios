import { MacVia, type MacViaSnapshot } from "../../../components/devices/generated/mac-via.ts";

type StartupVia = Omit<MacViaSnapshot, "t2" | "t2_low" | "t2_pending" | "t2_armed">;

/** Restore startup-board checkpoints written before the timer was connected. */
export class MacBoardVia extends MacVia {
  constructor(state?: MacViaSnapshot | StartupVia) {
    if (state && !("t2" in state)) {
      if ("t2_low" in state || "t2_pending" in state || "t2_armed" in state) throw new TypeError("Incomplete VIA timer state.");
      super({ ...state, t2: 0, t2_low: 0, t2_pending: false, t2_armed: false });
    } else {
      super(state);
    }
  }
}
