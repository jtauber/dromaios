import { moveMac128kMouse, type Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import { checkUnsigned } from "../../src/components/validation.js";

export interface MacPoint { readonly x: number; readonly y: number }
interface ButtonEdge extends MacPoint { readonly down: boolean }
export interface MacPointerState {
  target: MacPoint | null;
  edges: ButtonEdge[];
  hold: number;
}

export function idlePointer(): MacPointerState { return { target: null, edges: [], hold: 0 }; }

export function checkPointer(state: MacPointerState): void {
  function checkPoint(point: MacPoint): void {
    checkUnsigned("Macintosh mouse column", point.x, 511);
    checkUnsigned("Macintosh mouse row", point.y, 341);
  }
  if (state.target !== null) checkPoint(state.target);
  if (!Array.isArray(state.edges)) throw new TypeError("Invalid Macintosh button queue.");
  for (const edge of state.edges) {
    checkPoint(edge);
    if (typeof edge.down !== "boolean") throw new TypeError("Invalid Macintosh button edge.");
  }
  checkUnsigned("Mouse debounce frames", state.hold, state.edges.length ? 4 : 0);
}

/** Coalesce motion, but keep the position and order of every switch transition. */
export function queueMacButton(state: MacPointerState, point: MacPoint, down: boolean): void {
  state.target = point;
  state.edges.push({ ...point, down });
}

const word = (board: Mac128k, address: number) => board.ram.read(address) * 256 + board.ram.read(address + 1);

/** Aim physical counts using the original ROM's Mouse, RawMouse and MTemp feedback. */
export function advanceMacPointer(board: Mac128k, state: MacPointerState, phase: number): void {
  const edge = state.edges[0], target = edge ?? state.target;
  if (!target) return;
  if (state.hold) {
    if (phase === 0 && --state.hold === 0) {
      const sampledDown = !(board.ram.read(0x172) & 0x80);
      if (sampledDown === edge!.down) state.edges.shift();
      else state.hold = 1;
    }
    return;
  }
  if (phase === 0) {
    if (edge && word(board, 0x832) === edge.x && word(board, 0x830) === edge.y) {
      board.via.setMouseButton(edge.down);
      state.hold = 4;
    }
    return;
  }
  // Leave time after VBL for the ROM to publish the previous frame's position,
  // and between optical counts for the SCC interrupt handler to consume each one.
  if (phase < 600 || phase % 200 !== 0) return;
  const rawX = word(board, 0x82e), rawY = word(board, 0x82c);
  const dx = target.x - rawX, dy = target.y - rawY;
  const gain = Math.abs(dx) + Math.abs(dy) >= 6 ? 2 : 1;
  const remainingX = rawX + Math.trunc(dx / gain) - word(board, 0x82a);
  const remainingY = rawY + Math.trunc(dy / gain) - word(board, 0x828);
  if (remainingX && Math.abs(remainingX) >= Math.abs(remainingY)) moveMac128kMouse(board, remainingX > 0 ? "right" : "left");
  else if (remainingY) moveMac128kMouse(board, remainingY > 0 ? "down" : "up");
}
