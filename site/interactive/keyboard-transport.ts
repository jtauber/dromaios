import { checkMachineSnapshot } from "../../src/machines/snapshot.js";
import { checkUnsigned } from "../../src/components/validation.js";

const queueLimit = 1024;
export interface KeyboardTransportState<Key> {
  readonly input: readonly (readonly Key[])[];
  readonly pressed: boolean;
  readonly remainingClocks: number;
  readonly timed?: true;
}

/** Give each chord and the gap after it a full phase of machine time, even between host draws. */
export function createKeyboardTransport<Key>(phaseClocks: number, matrix: {
  readonly current: ArrayLike<number>;
  holdClocks?(keys: readonly Key[]): number;
  readonly maximumTimedHold?: number;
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
    checkMachineSnapshot(state, ["input", "pressed", "remainingClocks", ...(state.timed ? ["timed"] : [])]);
    if (state.timed && (state.timed !== true || !state.pressed || !state.remainingClocks || !matrix.maximumTimedHold)) {
      throw new Error("Invalid timed key press.");
    }
    if (!Array.isArray(state.input) || state.input.length > queueLimit || typeof state.pressed !== "boolean"
      || state.pressed && !state.input.length) throw new Error("Invalid saved keyboard transport.");
    for (const chord of state.input) checkChord(chord);
    const maximum = state.timed ? matrix.maximumTimedHold! : state.pressed ? hold(state.input[0]!) : repeatGap;
    checkUnsigned("Remaining keyboard clocks", state.remainingClocks, maximum);
  }
  const expected = matrix.rows(state?.pressed ? state.input[0]! : []);
  if (expected.length !== matrix.current.length || Array.from(expected).some((row, i) => row !== matrix.current[i])) {
    throw new Error("Saved keyboard switches do not match the host transport.");
  }
  let input = state?.input.map(keys => [...keys]) ?? [], pressed = state?.pressed ?? false, remainingClocks = state?.remainingClocks ?? 0;
  let timed = state?.timed ?? false;
  const chord = () => pressed ? input[0]! : [];
  // Two host keys (or pointers) may hold the same physical switch.
  const sources = new Map<string | number, readonly Key[]>();
  let live: Key[] = [];
  function apply() { matrix.apply([...chord(), ...live]); }
  function updateHolds() {
    live = [...new Set([...sources.values()].flat())];
    apply();
  }
  const holds = {
    get keys(): readonly Key[] { return live; },
    down(source: string | number, keys: readonly Key[]) {
      checkChord(keys);
      sources.set(source, keys);
      updateHolds();
    },
    up(source: string | number) {
      if (sources.delete(source)) updateHolds();
    },
    clear() {
      if (sources.size) { sources.clear(); updateHolds(); }
    },
  };
  return {
    holds,
    get held(): readonly Key[] { return chord(); },
    get pending() { return input.length; },
    get settled() { return input.length === 0 && remainingClocks === 0; },
    send(keys: readonly (readonly Key[])[]): void {
      if (input.length + keys.length > queueLimit) throw new Error("Keyboard queue is full. Let the machine catch up.");
      for (const chord of keys) checkChord(chord);
      input.push(...keys.map(chord => [...chord]));
    },
    /** An explicit duration is measured from this boundary, without the typing gap. */
    holdFor(keys: readonly Key[], clocks: number) {
      checkChord(keys);
      checkUnsigned("Key duration", clocks, matrix.maximumTimedHold ?? 0);
      if (!clocks || input.length || remainingClocks) throw new Error("A timed press needs an idle keyboard and a duration.");
      input.push([...keys]);
      timed = pressed = true;
      remainingClocks = clocks;
      apply();
    },
    beforeStep(): void {
      if (remainingClocks !== 0) return;
      if (pressed) {
        const held = input.shift()!, next = input[0];
        pressed = false; apply();
        // A second tap can also arrive from the host during this gap.
        const mayRepeat = !next || next.length === held.length && held.every(key => next.includes(key));
        remainingClocks = mayRepeat ? repeatGap : gap;
      } else if (input.length) {
        pressed = true; remainingClocks = hold(input[0]!); apply();
      }
    },
    afterStep(clocks: number): void {
      checkUnsigned("Elapsed keyboard clocks", clocks, Number.MAX_SAFE_INTEGER);
      remainingClocks = Math.max(0, remainingClocks - clocks);
      if (timed && !remainingClocks) {
        input.shift();
        timed = pressed = false;
        apply();
      }
    },
    release(): void { input = []; timed = pressed = false; remainingClocks = 0; apply(); },
    snapshot(): KeyboardTransportState<Key> {
      return { input: input.map(keys => [...keys]), pressed, remainingClocks, ...(timed && { timed: true }) };
    },
  };
}
