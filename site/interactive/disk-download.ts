/** Export the current drive contents under a new filename, including on repeated exports. */
export function downloadDiskImage(name: string, extension: ".dsk" | ".po" | ".img" | ".ssd" | ".d64", bytes: Uint8Array): string {
  const filename = name.replace(/(?:-saved)?\.(?:dsk|do|po|img|ima|ssd|d64)$/i, "") + "-saved" + extension;
  return downloadImage(filename, bytes);
}

export function downloadImage(filename: string, bytes: Uint8Array): string {
  const url = URL.createObjectURL(new Blob([Uint8Array.from(bytes)], { type: "application/octet-stream" }));
  const link = document.createElement("a");
  link.href = url; link.download = filename; link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}
