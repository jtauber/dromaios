import type { SpectrumKey } from "../../src/machines/z80/spectrum/keyboard.js";

export type SpectrumChord = readonly SpectrumKey[];

// BASIC keywords are entered through the matrix like any other keystroke.
const print = [["P"], ["6"], ["Symbol Shift", "B"], ["7"], ["Enter"]] as const;
const quote = ["Symbol Shift", "P"] as const;
// FOR n=1 TO 20: PRINT IN 255: NEXT n
export const spectrumInputLoop = [
  ["F"], ["N"], ["Symbol Shift", "L"], ["1"], ["Symbol Shift", "F"], ["2"], ["0"],
  ["Symbol Shift", "Z"], ["P"], ["Caps Shift", "Symbol Shift"], ["Symbol Shift", "I"], ["2"], ["5"], ["5"],
  ["Symbol Shift", "Z"], ["N"], ["N"], ["Enter"],
] as const satisfies readonly SpectrumChord[];

export const spectrumExamples = {
  PRINT: print,
  POKE: [["O"], ["2"], ["2"], ["9"], ["5"], ["6"], ["Symbol Shift", "N"], ["1"], ["0"], ["4"], ["Enter"]],
  BEEP: [["Caps Shift", "Symbol Shift"], ["Symbol Shift", "Z"], ["1"], ["Symbol Shift", "N"], ["0"], ["Enter"]],
  SAVE: [["1"], ["0"], ...print, ["S"], quote, ["A"], quote, ["Enter"], ["A"]],
  LOAD: [["J"], quote, quote, ["Enter"]],
  RUN: [["R"], ["Enter"]],
} as const satisfies Record<string, readonly SpectrumChord[]>;

// Keycaps in physical order. The ROM interprets a switch according to the current editor mode.
export const spectrumRows = [
  ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"],
  ["Q", "W", "E", "R", "T", "Y", "U", "I", "O", "P"],
  ["A", "S", "D", "F", "G", "H", "J", "K", "L", "Enter"],
  ["Caps Shift", "Z", "X", "C", "V", "B", "N", "M", "Symbol Shift", "Space"],
] as const satisfies readonly SpectrumChord[];

export const keywords: Partial<Record<SpectrumKey, string>> = {
  Q: "PLOT", W: "DRAW", E: "REM", R: "RUN", T: "RANDOMIZE", Y: "RETURN", U: "IF", I: "INPUT", O: "POKE", P: "PRINT",
  A: "NEW", S: "SAVE", D: "DIM", F: "FOR", G: "GO TO", H: "GO SUB", J: "LOAD", K: "LIST", L: "LET",
  Z: "COPY", X: "CLEAR", C: "CONTINUE", V: "CLS", B: "BORDER", N: "NEXT", M: "PAUSE",
};

export const symbols: Partial<Record<SpectrumKey, string>> = {
  1: "!", 2: "@", 3: "#", 4: "$", 5: "%", 6: "&", 7: "'", 8: "(", 9: ")", 0: "_",
  Q: "<=", W: "<>", E: ">=", R: "<", T: ">", Y: "AND", U: "OR", I: "AT", O: ";", P: '"',
  A: "STOP", S: "NOT", D: "STEP", F: "TO", G: "THEN", H: "^", J: "-", K: "+", L: "=",
  Z: ":", X: "£", C: "?", V: "/", B: "*", N: ",", M: ".",
};
const symbolKeys = new Map<string, SpectrumKey>();
for (const key of spectrumRows.flat()) {
  const symbol = symbols[key];
  if (symbol?.length === 1) symbolKeys.set(symbol, key);
}
const editing = new Map<string, SpectrumKey>([
  ["Backspace", "0"], ["Delete", "0"], ["Escape", "Space"],
  ["ArrowLeft", "5"], ["ArrowDown", "6"], ["ArrowUp", "7"], ["ArrowRight", "8"],
]);

/** Use the host's resulting punctuation, so Shift+8 and keypad multiply agree on US keyboards. */
export function spectrumScreenKey(event: {
  readonly key: string; readonly shiftKey: boolean; readonly altKey: boolean;
  readonly ctrlKey: boolean; readonly metaKey: boolean; readonly isComposing: boolean;
}): SpectrumChord | undefined {
  if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return undefined;
  const symbol = symbolKeys.get(event.key);
  if (symbol) return ["Symbol Shift", symbol];
  const edit = editing.get(event.key);
  if (edit) return ["Caps Shift", edit];
  if (event.key === "Enter") return ["Enter"];
  if (event.key === " ") return event.shiftKey ? ["Caps Shift", "Space"] : ["Space"];
  if (!/^[a-zA-Z0-9]$/.test(event.key)) return undefined;
  const key = event.key.toUpperCase() as SpectrumKey;
  return event.shiftKey ? ["Caps Shift", key] : [key];
}
