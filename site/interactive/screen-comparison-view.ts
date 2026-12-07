import { pixelColour, type ScreenComparison } from "./screen-comparison.js";
import { rasterPixelAt } from "./raster-pixel.js";

type InspectTarget = { x: number; y: number; label: string };
type LocateTarget = (x: number, y: number) => InspectTarget | undefined;
const nativeDot: LocateTarget = (x, y) => ({ x, y, label: `(${x},${y})` });

export function changedDotAt({ after, changed }: ScreenComparison, rect: Pick<DOMRect, "left" | "top" | "width" | "height">,
  clientX: number, clientY: number): number {
  const { width, height } = after;
  const point = rasterPixelAt(rect, clientX, clientY, width, height);
  if (!point) return -1;
  const exact = changed.indexOf(point.y * width + point.x);
  if (exact >= 0 || (rect.width >= width && rect.height >= height)) return exact;

  // A click reports a CSS pixel. On a reduced map its footprint can cover several native dots.
  const right = Math.ceil((clientX + 1 - rect.left) * width / rect.width);
  const bottom = Math.ceil((clientY + 1 - rect.top) * height / rect.height);
  return changed.findIndex(dot => {
    const x = dot % width, y = Math.floor(dot / width);
    return x >= point.x && x < right && y >= point.y && y < bottom;
  });
}

export function createScreenComparisonView(panel: HTMLElement, inspectPixel: (x: number, y: number) => void) {
  const view = panel.querySelector<HTMLElement>("[data-screen-comparison]")!;
  const status = panel.querySelector<HTMLElement>("[data-screen-comparison-status]")!;
  const canvas = view.querySelector("canvas")!, context = canvas.getContext("2d")!;
  const marker = view.querySelector<HTMLElement>("[data-comparison-marker]")!;
  const inspect = view.querySelector<HTMLButtonElement>("[data-comparison-inspect]")!;
  const prev = view.querySelector<HTMLButtonElement>("[data-comparison-prev]")!;
  const next = view.querySelector<HTMLButtonElement>("[data-comparison-next]")!;
  const colours = view.querySelector("output")!;
  let capture: ScreenComparison | undefined, selected = 0;
  let locate: LocateTarget | false = nativeDot, target: InspectTarget | undefined;

  function select(index: number): void {
    if (!capture) return;
    const dot = capture.changed[index];
    if (dot === undefined) return;
    selected = index;
    const x = dot % canvas.width, y = Math.floor(dot / canvas.width);
    marker.style.left = `${(x + 0.5) / canvas.width * 100}%`;
    marker.style.top = `${(y + 0.5) / canvas.height * 100}%`;
    target = locate ? locate(x, y) : undefined;
    inspect.disabled = !target;
    inspect.textContent = target ? `Inspect ${target.label}` : `(${x},${y})`;
    const rgb = (frame: ScreenComparison["before"]) => "#" + pixelColour(frame, dot).toString(16).padStart(6, "0").toUpperCase();
    colours.textContent = `${rgb(capture.before)} → ${rgb(capture.after)}`;
    prev.disabled = index === 0; next.disabled = index === capture.changed.length - 1;
  }
  prev.onclick = () => select(selected - 1);
  next.onclick = () => select(selected + 1);
  const open = () => { if (target) inspectPixel(target.x, target.y); };
  inspect.onclick = open;
  canvas.onclick = event => {
    if (!capture) return;
    const index = changedDotAt(capture, canvas.getBoundingClientRect(), event.clientX, event.clientY);
    if (index >= 0) { select(index); open(); }
  };
  function clear(): void { capture = undefined; target = undefined; view.hidden = true; status.textContent = ""; }
  return {
    clear,
    show(label: string, compare: () => ScreenComparison, inspectable: boolean | LocateTarget = true): void {
      clear();
      try { capture = compare(); }
      catch (cause) { status.textContent = `Screen comparison unavailable. ${cause instanceof Error ? cause.message : cause}`; return; }
      const { before, after, changed } = capture;
      status.textContent = `Screen · ${changed.length.toLocaleString()} changed dot${changed.length === 1 ? "" : "s"} · ${label}`;
      if (!changed.length) return;
      canvas.width = after.width; canvas.height = after.height;
      locate = inspectable === true ? nativeDot : inspectable;
      const image = context.createImageData(canvas.width, canvas.height);
      for (let i = 0; i < after.width * after.height; i++) {
        const rgb = pixelColour(after, i);
        const shade = ((rgb >> 16) + 2 * ((rgb >> 8) & 255) + (rgb & 255)) >> 4;
        const different = pixelColour(before, i) !== rgb;
        image.data[4 * i] = different ? 255 : shade;
        image.data[4 * i + 1] = different ? 200 : shade;
        image.data[4 * i + 2] = different ? 80 : shade;
        image.data[4 * i + 3] = 255;
      }
      context.putImageData(image, 0, 0); select(0); view.hidden = false;
    },
  };
}
