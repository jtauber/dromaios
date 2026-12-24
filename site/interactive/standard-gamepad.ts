export interface JoystickGamepad {
  readonly index: number;
  readonly id: string;
  readonly connected: boolean;
  readonly mapping: string;
  readonly axes: readonly number[];
  readonly buttons: readonly { readonly pressed: boolean }[];
}

/** Standard D-pad overrides the left stick on each axis. The bottom face button fires. */
export function standardStick(pad: JoystickGamepad, deadZone: number) {
  const pressed = (index: number) => pad.buttons[index]?.pressed === true;
  function axis(index: number, negative: number, positive: number) {
    if (pressed(negative) || pressed(positive)) return Number(pressed(positive)) - Number(pressed(negative));
    const value = pad.axes[index] ?? 0;
    if (!Number.isFinite(value) || Math.abs(value) <= deadZone) return 0;
    return Math.sign(value) * (Math.min(1, Math.abs(value)) - deadZone) / (1 - deadZone);
  }
  return { x: axis(0, 14, 15), y: axis(1, 12, 13), pressed: pressed(0) };
}
