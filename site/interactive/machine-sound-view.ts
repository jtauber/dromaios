import { createSpeakerPlayback } from "./speaker-samples.js";
import { createSpeakerAudioOutput } from "./speaker-audio-output.js";

interface SoundTransport {
  sync(audible: boolean): void;
  stop(): void;
}

/** Sound is an opt-in observer. Audio failures must never interrupt the guest CPU. */
function soundControl(root: HTMLElement, connect: (context: AudioContext) => SoundTransport) {
  const button = root.querySelector<HTMLButtonElement>("[data-machine-sound]")!;
  const status = root.querySelector<HTMLElement>("[data-sound-status]")!;
  let context: AudioContext | undefined, playback: SoundTransport | undefined;
  let enabled = false, generation = 0, error = "", running = false, normal = true, unavailable = false;
  function failed(cause: unknown): void {
    try { playback?.stop(); } catch { /* A failed audio backend must not reach the CPU. */ }
    enabled = false;
    error = `Sound unavailable: ${cause instanceof Error ? cause.message : String(cause)}`;
  }
  function refresh(): void {
    try {
      playback?.sync(audible());
    } catch (cause) { failed(cause); }
    button.disabled = unavailable;
    button.setAttribute("aria-pressed", String(enabled));
    status.textContent = error || (!enabled ? "Off" : !normal ? "Muted in Unlimited" : !running ? "Paused"
      : context?.state !== "running" ? "Suspended by browser" : "On");
  }
  button.addEventListener("click", () => {
    const token = ++generation;
    if (enabled) { enabled = false; refresh(); return; }
    error = "";
    try {
      if (!context || context.state === "closed") {
        context = new AudioContext();
        playback = connect(context);
        context.addEventListener("statechange", refresh);
      }
      enabled = true;
      // Called directly in a user gesture; browsers may reject or suspend audio.
      void context.resume().then(() => { if (generation === token) refresh(); }, cause => {
        if (generation === token) { failed(cause); refresh(); }
      });
    } catch (cause) { failed(cause); }
    refresh();
  });
  button.disabled = false;
  function audible(): boolean { return enabled && running && normal && !unavailable && context?.state === "running"; }
  return {
    audible, failed,
    refresh(state: { readonly running: boolean; readonly normal: boolean; readonly unavailable: boolean }): void {
      ({ running, normal, unavailable } = state); refresh();
    },
  };
}

export function createMachineSound(root: HTMLElement, machine: () => {
  readonly clock: { readonly ticks: number; readonly hertz: number | undefined };
  readonly level: number;
}) {
  let playback: ReturnType<typeof createSpeakerPlayback> | undefined;
  const control = soundControl(root, context => {
    const hertz = machine().clock.hertz;
    if (hertz === undefined) throw new Error("The machine has no declared clock frequency.");
    const speaker = playback = createSpeakerPlayback(createSpeakerAudioOutput(context), hertz);
    return {
      sync(audible) { const current = machine(); speaker.sync(current.clock, current.level, audible); },
      stop: speaker.stop,
    };
  });
  return {
    refresh: control.refresh,
    observeAt(ticks: number, level: number): void {
      if (!control.audible()) return;
      try { playback?.observe(ticks, level); } catch (cause) { control.failed(cause); }
    },
    observe(): void {
      if (!control.audible()) return;
      try { const current = machine(); playback?.observe(current.clock.ticks, current.level); }
      catch (cause) { control.failed(cause); }
    },
  };
}

/** Gated sources flush at the end of a sound. Continuous sources flush at each execution batch. */
export function createSampledMachineSound(root: HTMLElement, sampleRate: number) {
  const blockSeconds = 0.2, blockSize = Math.floor(sampleRate * blockSeconds);
  const samples: number[] = [];
  let output: ReturnType<typeof createSpeakerAudioOutput> | undefined;
  const control = soundControl(root, context => {
    output = createSpeakerAudioOutput(context, sampleRate, blockSeconds);
    let playing = false;
    function stop(): void { samples.length = 0; output!.silence(); playing = false; }
    return {
      sync(audible) { if (!audible && playing) stop(); playing = audible; },
      stop,
    };
  });
  function flush(): void {
    if (!samples.length) return;
    try { output!.play(Float32Array.from(samples)); } catch (cause) { control.failed(cause); }
    samples.length = 0;
  }
  function collect(sample: number, enabled = true): void {
    if (enabled) samples.push(sample);
    if (!enabled || samples.length === blockSize) flush();
  }
  return { refresh: control.refresh, flush, get observer() { return control.audible() ? collect : undefined; } };
}
