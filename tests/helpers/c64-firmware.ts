import { romImages } from "../../src/machines/generated/6510/commodore-64.js";
import { RomImage } from "../../src/machines/rom-image.js";

// Stand-ins with a distinct byte in each socket. The VICE comparison
// verifies actual SHA-256 digests before connecting the three ROMs.
function marker(socket: keyof typeof romImages, value: number) {
  const identity = romImages[socket];
  return RomImage.verify(new Uint8Array(identity.size).fill(value), identity, async () => identity.sha256);
}
export const firmware = {
  basic: await marker("basic", 0x94), kernal: await marker("kernal", 0x85),
  characters: await marker("characters", 0x3c),
};
