const macRoman = new TextDecoder("macintosh");

interface MenuItem {
  readonly name: string;
  readonly shortcut: string | undefined;
  /** Position of the keyboard-equivalent byte within this MENU payload. */
  readonly keyOffset: number;
}

/** The menu definition procedure owns the item format. Procedure zero is the standard text menu. */
export function inspectMacMenu(payload: Uint8Array) {
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  if (payload.length < 15) throw new RangeError("Incomplete MENU header.");
  const id = view.getInt16(0), definition = view.getInt16(6);
  let at = 14; // Menu ID, dimensions, definition ID, reserved word and enable flags.
  function string(): string {
    const length = payload[at++];
    if (length === undefined || at + length > payload.length) throw new RangeError("Incomplete MENU string.");
    const text = macRoman.decode(payload.subarray(at, at + length));
    at += length;
    return text;
  }
  const title = string();
  const items: MenuItem[] = [];
  if (definition === 0) {
    while (at < payload.length && payload[at] !== 0) {
      const name = string();
      if (at + 4 > payload.length) throw new RangeError("Incomplete MENU item attributes.");
      const keyOffset = at + 1; // Icon, keyboard equivalent, mark, style.
      const key = payload[keyOffset]!;
      // Zero and control values can specify characteristics such as a submenu instead of a key.
      const shortcut = key > 0x20 && key !== 0x7f ? macRoman.decode(payload.subarray(keyOffset, keyOffset + 1)) : undefined;
      items.push({ name, shortcut, keyOffset });
      at += 4;
    }
    if (at === payload.length) throw new RangeError("Missing MENU end marker.");
  }
  return { id, title, definition, items };
}
