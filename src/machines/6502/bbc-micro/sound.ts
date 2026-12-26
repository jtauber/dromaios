import type { Sn76489 } from "../../../components/devices/generated/sn76489.ts";

export interface BbcAudio {
  readonly sample?: (value: number) => void;
  readonly write?: (tick: number, byte: number) => void;
}

export const bbcSampleRate = 48_000;

// Four equal channels, 2 dB per step, attenuation 15 always silent.
const levels = Array.from({ length: 32 }, (_, output) => {
  const attenuation = output & 15;
  if (attenuation === 15) return 0;
  return (output & 16 ? 0.25 : -0.25) * 10 ** (-attenuation / 10);
});

export function clockSound(sound: Sn76489, tick: number, audio: BbcAudio): void {
  if (audio.write && sound.pending()) audio.write(tick, sound.pins());
  sound.tick();
  if (tick % 8 === 0) sound.divide();
  // Three samples per 125 CPU clocks. Absolute phase survives a disconnected host.
  if (audio.sample && (tick * 3) % 125 < 3) {
    let output = 0;
    for (let channel = 0; channel < 4; channel++) output += levels[sound.output(channel)]!;
    audio.sample(output);
  }
}
