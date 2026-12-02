"""Published machine guides and the media records authored in them."""

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ALTAIR = ROOT / "src/machines/8080/altair-basic.md"
APPLE2 = ROOT / "src/machines/6502/apple2.md"
COCO = ROOT / "src/machines/6809/coco.md"
XT = ROOT / "src/machines/8088/pc-xt.md"
MAC128K = ROOT / "src/machines/68000/mac-128k.md"
MACHINES = {
    ALTAIR: "machines/altair-8800/",
    APPLE2: "machines/apple-ii-plus/",
    COCO: "machines/color-computer/",
    XT: "machines/ibm-pc-xt/",
    MAC128K: "machines/macintosh-128k/",
}


def mac_rom_stops(source):
    """The visible walkthrough table supplies the names and observations for Run to stop."""
    header = "| Laboratory stop | ROM address | Opcode word | What to inspect |"
    if source.count(header) != 1:
        raise ValueError("The Macintosh chapter must have one laboratory stop table.")
    rows = source.split(header + "\n", 1)[1].split("\n\n", 1)[0].splitlines()[1:]
    stops = []
    for row in rows:
        match = re.fullmatch(r"\| ([^|]+) \| `\$(40[0-9A-F]{4})` \| `\$([0-9A-F]{4})` \| ([^|]+) \|", row)
        if not match:
            raise ValueError(f"Invalid Macintosh laboratory stop: {row}")
        label, address, opcode, description = match.groups()
        if int(address, 16) % 2 or any(stop["address"] == int(address, 16) or stop["label"] == label for stop in stops):
            raise ValueError(f"Macintosh laboratory stops need distinct names and aligned addresses: {row}")
        stops.append(dict(label=label, address=int(address, 16), opcode=int(opcode, 16), description=description.replace("`", "")))
    if not stops:
        raise ValueError("The Macintosh walkthrough needs a ROM stop.")
    return stops


def media_record(source):
    return read_media_record(source, {"bytes", "sha256"})


def rom_container_record(source):
    media = read_media_record(source, {"bytes", "sha256", "offset", "bootstrap", "disk"})
    if type(media["offset"]) is not int or not 0 <= media["offset"] < media["bytes"]:
        raise ValueError("ROM container offset must lie within the file.")
    bootstrap = media["bootstrap"]
    validate_identity(bootstrap, {"bytes", "sha256", "offset"})
    if (bootstrap["bytes"] != 256 or type(bootstrap["offset"]) is not int
            or not 0 <= bootstrap["offset"] <= media["bytes"] - bootstrap["bytes"]):
        raise ValueError("Disk II bootstrap must occupy 256 bytes within the container.")
    validate_identity(media["disk"], {"bytes", "sha256"})
    if media["disk"]["bytes"] != 143360:
        raise ValueError("DOS-order disks must contain 143,360 bytes.")
    return media


def read_media_record(source, fields):
    records = re.findall(r"^```json\n(.*?)^```$", source, re.M | re.S)
    if len(records) != 1:
        raise ValueError("The machine guide must have exactly one JSON media record.")
    media = json.loads(records[0])
    validate_identity(media, fields)
    return media


def validate_identity(media, fields):
    if (not isinstance(media, dict) or set(media) != fields or type(media["bytes"]) is not int
            or media["bytes"] <= 0 or not isinstance(media["sha256"], str)
            or not re.fullmatch(r"[a-f0-9]{64}", media["sha256"])):
        raise ValueError("Media requires a positive byte count and a lowercase SHA-256 digest.")
