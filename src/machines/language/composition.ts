import type { MachineSyntax, Token } from "./syntax.ts";
import { cpuModels } from "../../components/cpus/models.ts";
import type { CpuModel } from "../../components/cpus/models.ts";
import { deviceModels, isDeviceKind } from "../../components/devices/models.ts";
import type { DeviceKind } from "../../components/devices/models.ts";
import { readMemoryWindow } from "./memory-window.ts";
import type { MemoryWindowDefinition } from "./memory-window.ts";

export type ComponentDefinition = { readonly name: string } & (
  | { readonly kind: "ram" | "rom"; readonly size: number }
  | { readonly kind: DeviceKind }
);
export interface ImageDefinition {
  readonly component: string;
  readonly address: number;
  readonly bytes: readonly number[];
}
export type ExternalImageDefinition = { readonly component: string } & (
  | { readonly sha256: string }
  | { readonly offset: number; readonly match: readonly number[]; readonly sha256?: never }
);
export interface PortBinding {
  readonly direction: "in" | "out";
  readonly port: number;
  readonly mask?: number;
  readonly component: string;
  readonly address: number | "high";
}

/** Two decoders overlap unless a line they both test must have opposite levels. */
function portsOverlap(left: PortBinding, right: PortBinding): boolean {
  const shared = (left.mask ?? 0xffff) & (right.mask ?? 0xffff);
  return left.direction === right.direction && ((left.port ^ right.port) & shared) === 0;
}

export interface ComponentsDefinition {
  readonly components: readonly ComponentDefinition[];
  readonly images: readonly ImageDefinition[];
  readonly externalImages?: readonly ExternalImageDefinition[];
}
export type MappedRegionDefinition = { readonly start: number; readonly stride?: number } & (
  | { readonly component: string }
  | { readonly window: MemoryWindowDefinition }
);
export interface CompositionDefinition extends ComponentsDefinition {
  readonly connection: { readonly kind: "direct"; readonly component: string } | {
    readonly kind: "mapped"; readonly size: number;
    readonly unmapped?: number;
    readonly regions: readonly MappedRegionDefinition[];
  };
  readonly ports?: readonly PortBinding[];
  readonly unmappedPorts?: number;
  readonly switches?: { readonly component: string; readonly value: number };
  readonly reset?: readonly string[];
  readonly resetDevices?: readonly string[];
  readonly clock?: { readonly source: "cpu" | "board"; readonly hertz?: number; readonly devices?: readonly string[] };
}

/** Read wiring as data; resolve forward references after all declarations and the CPU are known. */
export function compositionSyntax(syntax: MachineSyntax) {
  const { current, take, expect, readNumber, readByte } = syntax;
  const fail: (token: Token, message: string) => never = syntax.fail;
  const declarations = new Map<string, Token>();
  const components = new Map<string, ComponentDefinition>();
  const images: (ImageDefinition & { token: Token; addressToken: Token; byteTokens: Token[] })[] = [];
  const externalImages: (ExternalImageDefinition & { token: Token })[] = [];
  const regions: (MappedRegionDefinition & { token: Token })[] = [];
  const windows: (() => void)[] = [];
  const ports: (PortBinding & { token: Token; portToken: Token; addressToken: Token })[] = [];
  const resets = new Map<string, Token[]>();
  let switches: { target: Token; value: number } | undefined;
  let direct: Token | undefined;
  let mapSize: number | undefined;
  let unmapped: number | undefined;
  let unmappedPorts: number | undefined;
  let hertz: number | undefined;
  let clockSource: "cpu" | "board" = "cpu";
  const clockDevices: Token[] = [];

  function name(): Token {
    const token = take();
    if (!/^[a-z][a-z0-9_]*$/.test(token.text)) fail(token, "Expected a lowercase component name");
    return token;
  }
  function block(label: string, entry: () => void): void {
    expect("{");
    while (current().text !== "}") {
      if (current().text === "") fail(current(), `Expected "}" to close ${label}`);
      entry();
    }
    take();
  }
  function component(token: Token): ComponentDefinition {
    const value = components.get(token.text);
    if (!value) return fail(token, `Unknown component ${JSON.stringify(token.text)}`);
    return value;
  }
  function size(value: ComponentDefinition): number {
    return "size" in value ? value.size : deviceModels[value.kind].size;
  }

  function finishComponents(): ComponentsDefinition {
    if (!declarations.has("components")) fail(current(), "Missing components declaration");
    if (!components.size) fail(declarations.get("components")!, "Declare at least one component");
    for (const image of externalImages) {
      const target = component(image.token);
      if (target.kind !== "rom") fail(image.token, "External images require ROM");
      if ("match" in image && image.offset + image.match.length > size(target)) {
        fail(image.token, "External image match exceeds ROM size");
      }
      if (images.some(embedded => embedded.component === image.component)) {
        fail(image.token, "External ROM cannot also contain embedded images");
      }
    }
    for (const image of images) {
      const target = component(image.token);
      if (target.kind !== "ram" && target.kind !== "rom") fail(image.token, "Images require RAM or ROM");
      const length = size(target);
      if (image.address >= length) fail(image.addressToken, `Image address exceeds component ${image.component}`);
      const remaining = length - image.address;
      if (image.bytes.length > remaining) fail(image.byteTokens[remaining]!, `Image extends beyond component ${image.component}`);
    }
    return {
      components: [...components.values()],
      images: images.map(({ component, address, bytes }) => ({ component, address, bytes })),
      ...(externalImages.length ? { externalImages: externalImages.map(({ token, ...image }) => image) } : {}),
    };
  }

  return {
    get present(): boolean { return declarations.size > 0; },
    read(declaration: Token): boolean {
      const extending = declaration.text === "extend";
      const target = extending ? take() : declaration;
      const keyword = target.text;
      if (extending) {
        if (!["components", "map", "ports", "reset"].includes(keyword)) fail(target, "Expected components, map, ports or reset after extend");
        if (!declarations.has(keyword)) fail(target, `Cannot extend ${keyword} before its declaration`);
      } else {
        if (!["components", "map", "image", "ports", "reset", "reset-devices", "memory", "clock", "switches"].includes(keyword)) return false;
        if (keyword !== "image" && declarations.has(keyword)) fail(declaration, `Duplicate ${keyword} declaration`);
        declarations.set(keyword, declaration);
      }
      switch (keyword) {
        case "switches": {
          const target = name();
          expect("=");
          switches = { target, value: readNumber(take(), "Equipment switches", 0xff) };
          break;
        }
        case "components":
          block("components", () => {
            const token = name();
            if (["cpu", "memory", "ports", "reset", "snapshot", "window", "discard", "unmapped", "clock", "step", "interrupt"].includes(token.text)) fail(token, `Reserved component name ${token.text}`);
            if (components.has(token.text)) fail(token, `Duplicate component ${token.text}`);
            expect("=");
            const kind = take();
            if (kind.text === "ram" || kind.text === "rom") {
              const amount = take();
              const length = readNumber(amount, "Component size", 0x1000000);
              if (!length) fail(amount, "Component size must be positive");
              components.set(token.text, { name: token.text, kind: kind.text, size: length });
            } else if (isDeviceKind(kind.text)) {
              components.set(token.text, { name: token.text, kind: kind.text });
            } else fail(kind, `Expected component kind ram, rom, or ${Object.keys(deviceModels).join(", ")}`);
          });
          break;
        case "clock":
          if (current().text !== "cpu" && current().text !== "board") fail(current(), 'Expected "cpu" or "board"');
          clockSource = take().text as "cpu" | "board";
          if (/^[\d.+$-]/.test(current().text)) {
            const amount = take();
            if (!/^\d+(?:\.\d+)?$/.test(amount.text)) fail(amount, "Expected a decimal clock frequency");
            const unit = take();
            const exponent = unit.text === "Hz" ? 0 : unit.text === "kHz" ? 3 : unit.text === "MHz" ? 6 : undefined;
            if (exponent === undefined) fail(unit, "Expected clock frequency unit Hz, kHz, or MHz");
            hertz = Number(`${amount.text}e${exponent}`);
            if (!Number.isFinite(hertz) || hertz <= 0 || hertz > Number.MAX_SAFE_INTEGER) {
              fail(amount, "Clock frequency must be positive and at most 9007199254740991 Hz");
            }
          }
          if (clockSource === "board" && hertz === undefined) fail(declaration, "A board clock requires a frequency");
          if (clockSource === "board" && current().text === "{") fail(current(), "A board clock advances devices through its runtime");
          if (current().text === "{") block("clock devices", () => {
            const target = name();
            if (clockDevices.some(previous => previous.text === target.text)) fail(target, `Duplicate clock device ${target.text}`);
            clockDevices.push(target);
          });
          break;
        case "memory":
          expect("=");
          direct = name();
          break;
        case "map":
          if (!extending) mapSize = readNumber(take(), "Address-space size", 0x1000000);
          block("map", () => {
            if (current().text === "unmapped") {
              const token = take();
              if (unmapped !== undefined) fail(token, "Duplicate unmapped bus value");
              expect("=");
              unmapped = readNumber(take(), "Unmapped bus value", 0xff);
              return;
            }
            const start = readNumber(take(), "Region start", 0xffffff);
            expect("=");
            const token = name();
            const window = token.text === "window" ? readMemoryWindow(syntax, component) : undefined;
            if (window) windows.push(window.validate);
            const target = window ? { window: window.definition } : { component: token.text };
            if (current().text === "stride") {
              take();
              const step = take(), stride = readNumber(step, "Register stride", 0xffffff);
              if (!stride) fail(step, "Register stride must be positive");
              regions.push({ start, ...target, stride, token });
            } else regions.push({ start, ...target, token });
          });
          break;
        case "image": {
          const token = name();
          const external = current().text === "external";
          if (external) {
            take();
            if (externalImages.some(image => image.component === token.text)) fail(token, "Duplicate external image");
            if (current().text !== "match") {
              expect("sha256");
              const digest = take();
              if (!/^[\da-fA-F]{64}$/.test(digest.text)) fail(digest, "Expected a 64-digit SHA-256 digest");
              externalImages.push({ component: token.text, sha256: digest.text.toLowerCase(), token });
              break;
            }
            take();
          }
          const addressToken = take();
          const address = readNumber(addressToken, "Image address", 0xffffff);
          const bytes: number[] = [], byteTokens: Token[] = [];
          block("image", () => {
            const byte = take();
            bytes.push(readByte(byte));
            byteTokens.push(byte);
          });
          if (external) {
            if (!bytes.length) fail(addressToken, "An external image match needs at least one byte");
            externalImages.push({ component: token.text, offset: address, match: bytes, token });
          } else images.push({ component: token.text, address, bytes, token, addressToken, byteTokens });
          break;
        }
        case "ports":
          block("ports", () => {
            const direction = take();
            if (direction.text === "unmapped") {
              if (unmappedPorts !== undefined) fail(direction, "Duplicate unmapped port value");
              expect("=");
              unmappedPorts = readNumber(take(), "Unmapped port value", 0xff);
              return;
            }
            if (direction.text !== "in" && direction.text !== "out") return fail(direction, 'Expected port direction "in" or "out"');
            const portToken = take();
            const port = readNumber(portToken, "Port", 0xffff);
            let mask: number | undefined;
            if (current().text === "mask") {
              take();
              mask = readNumber(take(), "Port mask", 0xffff);
              if (port & ~mask) fail(portToken, "Port sets bits outside its mask");
            }
            expect("=");
            const token = name(), addressToken = take();
            const binding: PortBinding = { direction: direction.text, port, ...(mask === undefined ? {} : { mask }),
              component: token.text, address: addressToken.text === "high" ? "high" : readNumber(addressToken, "Device address", 0xffffff) };
            const overlap = ports.find(other => portsOverlap(other, binding));
            if (overlap) {
              const issue = overlap.mask === mask ? "Duplicate" : "Overlapping";
              fail(portToken, `${issue} ${direction.text} port ${port.toString(16).toUpperCase()}`);
            }
            ports.push({ ...binding, token, portToken, addressToken });
          });
          break;
        case "reset":
        case "reset-devices": {
          const targets = resets.get(keyword) ?? [];
          block(keyword, () => {
            const token = name();
            if (targets.some(target => target.text === token.text)) fail(token, `Duplicate reset target ${token.text}`);
            targets.push(token);
          });
          resets.set(keyword, targets);
          break;
        }
      }
      return true;
    },
    finishComponents(): ComponentsDefinition {
      for (const [keyword, token] of declarations) {
        if (keyword !== "components" && keyword !== "image") fail(token, `${keyword} requires a cpu declaration`);
      }
      return finishComponents();
    },
    finish(cpu: CpuModel, requiredSize: number): CompositionDefinition {
      const definition = finishComponents();
      if (switches) {
        const { kind } = component(switches.target);
        if (!isDeviceKind(kind) || !("equipmentSwitches" in deviceModels[kind])) {
          fail(switches.target, "Target does not provide equipment switches");
        }
      }
      const timed = cpuModels[cpu].timedExecution;
      if (declarations.has("clock") && timed !== "vectors" && timed !== "entries") {
        fail(declarations.get("clock")!, `clock ${clockSource} requires timed instructions and interrupt entry`);
      }
      for (const target of clockDevices) {
        const value = component(target);
        if (!isDeviceKind(value.kind) || !("cpuClocks" in deviceModels[value.kind])) {
          fail(target, "Clock target must accept CPU clocks through advanceCpuClocks");
        }
      }
      if (direct && mapSize !== undefined) fail(declarations.get("map")!, "Choose memory = component or map, not both");
      let connection: CompositionDefinition["connection"];
      if (direct) {
        const target = component(direct);
        if (target.kind !== "ram" || target.size !== requiredSize) {
          fail(direct, `Direct CPU memory requires RAM of size ${requiredSize.toString(16).toUpperCase()}`);
        }
        connection = { kind: "direct", component: direct.text };
      } else if (mapSize !== undefined) {
        if (!["68000", "8080", "6502", "6510", "6809", "8088", "z80", "sm83"].includes(cpu)) fail(declarations.get("map")!, "Mapped memory currently requires CPU 6502, 6510, 6809, 8080, 8088, Z80, 68000, or SM83");
        if (cpu !== "68000" && unmapped === undefined) fail(declarations.get("map")!, `A ${cpu} map requires an explicit unmapped bus value`);
        if (mapSize !== requiredSize) fail(declarations.get("map")!, `Address-space size for ${cpu} must be ${requiredSize.toString(16).toUpperCase()}`);
        for (const validate of windows) validate();
        const sorted = regions.map(region => {
          const bytes = "window" in region ? region.window.size : size(component(region.token));
          return { ...region, end: region.start + (bytes - 1) * (region.stride ?? 1) + 1 };
        })
          .sort((left, right) => left.start - right.start);
        for (const [index, region] of sorted.entries()) {
          if (region.end > mapSize) fail(region.token, "Mapped component extends beyond the address space");
          if (index && region.start < sorted[index - 1]!.end) fail(region.token, "Memory regions overlap");
        }
        connection = { kind: "mapped", size: mapSize, ...(unmapped === undefined ? {} : { unmapped }),
          regions: regions.map(({ token, ...region }) => region) };
      } else return fail(current(), "Missing CPU memory connection: memory = component or map");

      if (declarations.has("ports") && cpu !== "8080" && cpu !== "8088" && cpu !== "z80") {
        fail(declarations.get("ports")!, "Port bindings currently require CPU 8080, 8088, or Z80");
      }
      for (const binding of ports) {
        if (cpu === "8080" && binding.port > 0xff) fail(binding.portToken, "Port must be in 00–FF for CPU 8080");
        if (cpu === "8080" && (binding.mask ?? 0) > 0xff) fail(binding.portToken, "Port mask must be in 00–FF for CPU 8080");
        const target = component(binding.token);
        const kind = target.kind;
        if (!isDeviceKind(kind)) return fail(binding.token, "Ports require a device component");
        const device = deviceModels[kind];
        const addresses: readonly number[] = binding.direction === "in" ? device.reads : device.writes;
        if (!addresses.length) fail(binding.token, `${binding.direction} ports require a ${binding.direction === "in" ? "readable" : "writable"} device`);
        if (binding.address === "high") {
          if (cpu === "8080") fail(binding.addressToken, "High byte requires a 16-bit port");
          if (addresses.length !== 256) fail(binding.addressToken, "High byte requires all 256 device registers in this direction");
        } else {
          if (binding.address >= size(target)) fail(binding.addressToken, `Device address exceeds component ${binding.component}`);
          if (!addresses.includes(binding.address)) fail(binding.addressToken, `Device register does not support ${binding.direction}`);
        }
      }
      if (resets.has("reset-devices") && cpu !== "68000") fail(declarations.get("reset-devices")!, "reset-devices currently requires CPU 68000");
      for (const [kind, targets] of resets) {
        if (kind === "reset" && targets[0]?.text !== "cpu") fail(declarations.get(kind)!, "Machine reset must begin with cpu");
        for (const target of kind === "reset" ? targets.slice(1) : targets) {
          const value = component(target);
          if (!isDeviceKind(value.kind)) fail(target, "Only devices can follow cpu in a reset list or appear in reset-devices");
        }
      }
      return {
        ...definition, connection,
        ...(switches && { switches: { component: switches.target.text, value: switches.value } }),
        ...(declarations.has("clock") ? { clock: { source: clockSource, ...(hertz === undefined ? {} : { hertz }),
          ...(clockDevices.length ? { devices: clockDevices.map(token => token.text) } : {}) } } : {}),
        ...(declarations.has("ports") ? { ports: ports.map(({ token, portToken, addressToken, ...binding }) => binding) } : {}),
        ...(unmappedPorts === undefined ? {} : { unmappedPorts }),
        ...(resets.has("reset") ? { reset: resets.get("reset")!.map(token => token.text) } : {}),
        ...(resets.has("reset-devices") ? { resetDevices: resets.get("reset-devices")!.map(token => token.text) } : {}),
      };
    },
  };
}
