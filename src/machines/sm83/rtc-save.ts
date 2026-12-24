import { Mbc3Rtc, type Mbc3RtcSnapshot } from "../../components/devices/generated/mbc3-rtc.ts";

// BGB and VBA append two sets of five little-endian words and a Unix timestamp.
// Only the host knows wall time. Without a timestamp, keep the saved time as is.
export const rtcSaveBytes = 48;
const unknownTime = 0x7fffffff7fffffffn;

export function writeRtcSave(data: DataView, clock: Mbc3RtcSnapshot, now?: number): void {
  [...clock.live, ...clock.capture].forEach((value, i) => data.setUint32(4 * i, value, true));
  data.setBigUint64(40, now === undefined ? unknownTime : BigInt(now), true);
}

export function readRtcSave(data: DataView, now?: number): Mbc3Rtc {
  const word = (offset: number) => data.getUint32(offset, true);
  const values = (at: number) => [word(at), word(at + 4), word(at + 8), word(at + 12), word(at + 16)] as const;
  const clock = new Mbc3Rtc({ live: values(0), capture: values(20), phase: 0, armed: false });
  const stamp = data.getBigUint64(40, true);
  if (now !== undefined && stamp < BigInt(now)) {
    const elapsed = now - Number(stamp);
    clock.advance(Math.floor(elapsed / 86400), Math.floor(elapsed / 3600) % 24, Math.floor(elapsed / 60) % 60, elapsed % 60);
  }
  return clock;
}
