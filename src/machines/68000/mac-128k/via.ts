import { MacVia, type MacViaSnapshot } from "../../../components/devices/generated/mac-via.ts";

type TimerFields = "t2" | "t2_low" | "t2_pending" | "t2_armed";
type MouseFields = "button_down" | "x2" | "y2";
export type EarlierVia = Omit<MacViaSnapshot, MouseFields> | Omit<MacViaSnapshot, MouseFields | TimerFields>;

/** Earlier boards had a released button, stationary mouse and, initially, no Timer 2. */
export class MacBoardVia extends MacVia {
  constructor(state?: MacViaSnapshot | EarlierVia) {
    if (state) {
      for (const fields of [["t2", "t2_low", "t2_armed", "t2_pending"], ["button_down", "x2", "y2"]]) {
        if (fields.some(key => key in state) && !fields.every(key => key in state)) {
          throw new TypeError(`Incomplete VIA state. Expected ${fields.join(", ")} together.`);
        }
      }
    }
    const defaults = { t2: 0, t2_low: 0, t2_pending: false, t2_armed: false, button_down: false, x2: false, y2: false };
    super(state === undefined ? undefined : { ...defaults, ...state });
  }
}
