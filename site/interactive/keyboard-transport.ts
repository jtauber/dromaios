import { checkMachineSnapshot } from "../../src/machines/snapshot.js";
import { checkUnsigned } from "../../src/components/validation.js";

const queueLimit = 1024;
export interface KeyboardTransportState<Key> {
  readonly input: readonly (readonly Key[])[];
  readonly pressed: boolean;
  readonly remainingClocks: number;
}

/** Give each chord and the gap after it a full phase of machine time, even between host draws. */
export function createKeyboardTransport<Key>(phaseClocks: number, matrix: {
  readonly current: ArrayLike<number>;
  holdClocks?(keys: readonly Key[]): number;
  readonly gapClocks?: number;
  readonly repeatGapClocks?: number;
  rows(keys: readonly Key[]): ArrayLike<number>;
  apply(keys: readonly Key[]): void;
}, state?: KeyboardTransportState<Key>) {
  if (!Number.isSafeInteger(phaseClocks) || phaseClocks < 1) throw new RangeError("Invalid keyboard phase length.");
  const gap = matrix.gapClocks ?? phaseClocks;
  const repeatGap = matrix.repeatGapClocks ?? gap;
  if (!Number.isSafeInteger(gap) || gap < 1 || !Number.isSafeInteger(repeatGap) || repeatGap < gap) {
    throw new RangeError("Invalid keyboard repeat gap.");
  }
  function hold(keys: readonly Key[]): number {
    const clocks = matrix.holdClocks?.(keys) ?? phaseClocks;
    if (!Number.isSafeInteger(clocks) || clocks < 1) throw new RangeError("Invalid key hold.");
    return clocks;
  }
  function checkChord(keys: readonly Key[]): void {
    if (!Array.isArray(keys) || keys.length < 1 || keys.length > 2 || new Set(keys).size !== keys.length) {
      throw new Error("A keyboard chord requires one or two distinct keys.");
    }
    matrix.rows(keys);
  }
  if (state !== undefined) {
    checkMachineSnapshot(state, ["input", "pressed", "remainingClocks"]);
    if (!Array.isArray(state.input) || state.input.length > queueLimit || typeof state.pressed !== "boolean"
      || state.pressed && !state.input.length) throw new Error("Invalid saved keyboard transport.");
    for (const chord of state.input) checkChord(chord);
    checkUnsigned("Remaining keyboard clocks", state.remainingClocks, state.pressed ? hold(state.input[0]!) : repeatGap);
  }
  const expected = matrix.rows(state?.pressed ? state.input[0]! : []);
  if (expected.length !== matrix.current.length || Array.from(expected).some((row, i) => row !== matrix.current[i])) {
    throw new Error("Saved keyboard switches do not match the host transport.");
  }
  let input = state?.input.map(keys => [...keys]) ?? [], pressed = state?.pressed ?? false, remainingClocks = state?.remainingClocks ?? 0;
  return {
    get held(): readonly Key[] { return pressed ? input[0]! : []; },
    get pending() { return input.length; },
    get settled() { return input.length === 0 && remainingClocks === 0; },
    send(keys: readonly (readonly Key[])[]): void {
      if (input.length + keys.length > queueLimit) throw new Error("Keyboard queue is full. Let the machine catch up.");
      for (const chord of keys) checkChord(chord);
      input.push(...keys.map(chord => [...chord]));
    },
    beforeStep(): void {
      if (remainingClocks !== 0) return;
      if (pressed) {
        const held = input.shift()!, next = input[0];
        matrix.apply([]); pressed = false;
        // A second tap can also arrive from the host during this gap.
        const mayRepeat = !next || next.length === held.length && held.every(key => next.includes(key));
        remainingClocks = mayRepeat ? repeatGap : gap;
      } else if (input.length) {
        matrix.apply(input[0]!);
        pressed = true; remainingClocks = hold(input[0]!);
      }
    },
    afterStep(clocks: number): void {
      checkUnsigned("Elapsed keyboard clocks", clocks, Number.MAX_SAFE_INTEGER);
      remainingClocks = Math.max(0, remainingClocks - clocks);
    },
    release(): void { matrix.apply([]); input = []; pressed = false; remainingClocks = 0; },
    snapshot(): KeyboardTransportState<Key> { return { input: input.map(keys => [...keys]), pressed, remainingClocks }; },
  };
}
