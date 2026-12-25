export interface MachineSource { readonly source: string; readonly filename: string }
export interface Token { readonly text: string; readonly offset: number; readonly origin: MachineSource }

function* tokens(sources: readonly MachineSource[]): Generator<Token> {
  for (const origin of sources) {
    // Keep atoms whole: malformed values such as FF, or 0x12oops cannot parse in part.
    for (const match of origin.source.matchAll(/\/\/[^\r\n]*|\s+|[{}=\[\]]|[^\s{}=\[\]/]+|\//g)) {
      if (!/^(?:\s|\/\/)/.test(match[0])) yield { text: match[0], offset: match.index, origin };
    }
  }
}

/** Token reading and source diagnostics shared by state and composition declarations. */
export function machineSyntax(input: string | readonly MachineSource[], filename: string) {
  const sources = typeof input === "string" ? [{ source: input, filename }] : input;
  const stream = tokens(sources);
  const last = sources.at(-1) ?? { source: "", filename };
  function nextToken(): Token {
    const next = stream.next();
    return next.done ? { text: "", offset: last.source.length, origin: last } : next.value;
  }
  let current = nextToken();

  function fail(token: Token, message: string): never {
    const { source, filename } = token.origin;
    const lines = source.slice(0, token.offset).split(/\r\n|\r|\n/);
    const prefix = lines.at(-1) ?? "";
    const line = prefix + source.slice(token.offset).split(/\r\n|\r|\n/, 1)[0];
    const caret = prefix.replace(/[^\t]/g, " ") + "^";
    throw new SyntaxError(`${filename}:${lines.length}:${prefix.length + 1}: ${message}\n${line}\n${caret}`);
  }
  function take(): Token {
    const token = current;
    current = nextToken();
    return token;
  }
  function expect(text: string): Token {
    if (current.text !== text) fail(current, `Expected ${JSON.stringify(text)}, found ${describe(current)}`);
    return take();
  }
  function describe(token: Token): string {
    return token.text === "" ? "end of file" : JSON.stringify(token.text);
  }
  function readNumber(token: Token, label: string, maximum: number): number {
    const match = /^(?:0[xX]([\da-fA-F]+)|\$([\da-fA-F]+)|([\d][\da-fA-F]*)[hH]|([\da-fA-F]+))$/.exec(token.text);
    const digits = match?.slice(1).find(value => value !== undefined);
    if (digits === undefined) fail(token, `Expected a hexadecimal value for ${label}, found ${describe(token)}`);
    const value = Number.parseInt(digits, 16);
    if (!Number.isSafeInteger(value) || value > maximum) {
      fail(token, `${label} must be in 0..${maximum.toString(16).toUpperCase()} (hexadecimal)`);
    }
    return value;
  }
  function readByte(token: Token): number {
    if (!/^[\da-fA-F]{2}$/.test(token.text)) fail(token, `Expected a two-digit hexadecimal byte, found ${describe(token)}`);
    return Number.parseInt(token.text, 16);
  }
  return { current: () => current, take, expect, fail, describe, readNumber, readByte };
}

export type MachineSyntax = ReturnType<typeof machineSyntax>;
