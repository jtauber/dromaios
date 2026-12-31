"""Publish Apple II software tours, resolving stops from each program’s acceptance record."""

import json
from pathlib import Path
import re

SOFTWARE = Path(__file__).resolve().parent.parent / "docs/software"
ULTIMA_IV = SOFTWARE / "ultima-iv.md"
MYSTERY_HOUSE = SOFTWARE / "mystery-house.md"
ELITE = SOFTWARE / "elite-apple2.md"
ULTIMA_V = SOFTWARE / "ultima-v-apple2.md"
PRODOS = SOFTWARE / "prodos-apple2.md"
RANDOM_ACCESS = SOFTWARE / "prodos-random-access.md"
REPLACEMENT = SOFTWARE / "prodos-replacement.md"
APPLE2_GUIDES = {
    PRODOS: "Boot BASIC.SYSTEM, save ANSWER and trace a 1,025-byte binary through BSAVE, BLOAD and BRUN.",
    RANDOM_ACCESS: "Call ProDOS from the 6502, keep two files open and follow a four-byte edit across two disk blocks.",
    REPLACEMENT: "Replace RANDOM.DATA and follow its old blocks through deletion and reuse by another file.",
    MYSTERY_HOUSE: "Boot Mystery House and follow its first commands from the yard into the hall.",
    ELITE: "Launch from Lave, trace the speaker and save a commander on a writable Disk II image.",
    ULTIMA_V: "Walk south in Iolo’s hut, hear the footstep and catch a Britannia sector halfway through a save.",
}
CODE_SPACES = {"rom": (0xd000, 0x10000), "lc-bank1": (0xd000, 0xe000), "lc-bank2": (0xd000, 0xe000), "lc-upper": (0xe000, 0x10000)}


def software_walkthroughs(*sources):
    tours = [tour for source in sources for tour in _guide_walkthroughs(source)]
    if len({tour["id"] for tour in tours}) != len(tours):
        raise ValueError("Software walkthrough IDs must be unique across guides.")
    return tours


def _monitor_input(source):
    """Type the listing through the Monitor. Starting the program remains a separate step."""
    listings = re.findall(r"^```monitor\n(.*?)^```$", source, re.M | re.S)
    if len(listings) != 1:
        raise ValueError("A Monitor step needs exactly one Monitor listing.")
    commands = []
    for line in listings[0].splitlines():
        command = line.partition(";")[0].strip()
        if not command:
            continue
        if not re.fullmatch(r"[0-9A-F]{4}(?::[0-9A-F]{2}(?: [0-9A-F]{2}){0,10}|<[0-9A-F]{4}\.[0-9A-F]{4}M)", command):
            raise ValueError(f"Expected a Monitor deposit or move: {command}")
        commands.append(command + "\n")
    if not commands or sum(map(len, commands)) > 4096:
        raise ValueError("The Monitor listing must fit in the keyboard queue.")
    return commands


def _guide_walkthroughs(source):
    fences = re.findall(r"^```json\n(.*?)^```$", source, re.M | re.S)
    if len(fences) != 1:
        raise ValueError("Each software guide needs one acceptance record.")
    record = json.loads(fences[0])

    def text(value):
        return isinstance(value, str) and bool(value.strip())

    def check_bytes(check, *, disk=False, code=False):
        if not isinstance(check, dict):
            raise ValueError("A software condition needs a location and bytes.")
        if disk and set(check) == {"diskOffset", "bytes"}:
            field, start, limit = "diskOffset", 0, 35 * 16 * 256
        elif code and set(check) == {"address", "bytes", "space"}:
            if not isinstance(check["space"], str) or check["space"] not in CODE_SPACES:
                raise ValueError("Unknown software code space.")
            field = "address"
            start, limit = CODE_SPACES[check["space"]]
        elif set(check) == {"address", "bytes"}:
            field, start, limit = "address", 0, 0xc000
        else:
            raise ValueError("A software condition needs a location and bytes.")
        address, values = check[field], check["bytes"]
        if (type(address) is not int or not isinstance(values, list) or not values
                or not start <= address < address + len(values) <= limit
                or any(type(byte) is not int or not 0 <= byte <= 255 for byte in values)):
            raise ValueError("Invalid software condition range or bytes.")
        return check

    def stop(name, *, allow_disk=False):
        if not isinstance(name, str) or not re.fullmatch(r"(?:[A-Za-z]+\.)+[A-Za-z]+", name):
            raise ValueError(f"Invalid software stop reference: {name!r}.")
        value = record
        for part in name.split("."):
            if not isinstance(value, dict) or part not in value:
                raise ValueError(f"Missing software stop: {name}.")
            value = value[part]
        return check_bytes(value, disk=allow_disk, code=not allow_disk)

    tours = record.get("walkthroughs")
    if not isinstance(tours, list) or not tours:
        raise ValueError("A software guide needs walkthroughs.")
    result = []
    for tour in tours:
        if not isinstance(tour, dict) or set(tour) != {"id", "title", "setup", "requires", "steps"}:
            raise ValueError("Invalid software walkthrough fields.")
        if not all(text(tour[key]) for key in ("id", "title", "setup")):
            raise ValueError("Walkthroughs need an ID, title, and setup.")
        if not isinstance(tour["requires"], list) or not tour["requires"] or not isinstance(tour["steps"], list) or not tour["steps"]:
            raise ValueError("Walkthroughs need loaded-code checks and checkpoints.")
        steps = []
        for step in tour["steps"]:
            required = {"title", "stop", "prepare", "observe", "when", "inspect", "limit"}
            if not isinstance(step, dict) or not required <= set(step) <= required | {"after", "pixel", "key", "shifted", "monitor"}:
                raise ValueError("Invalid software checkpoint fields.")
            if not all(text(step[key]) for key in ("title", "prepare", "observe")):
                raise ValueError("Software checkpoints need preparation and observations.")
            if type(step["limit"]) is not int or not 0 < step["limit"] <= 200_000_000:
                raise ValueError("Software checkpoints need a bounded instruction budget.")
            if not isinstance(step["when"], list) or not isinstance(step["inspect"], list) or not step["inspect"]:
                raise ValueError("Software checkpoints need conditions and inspection links.")
            for link in step["inspect"]:
                if isinstance(link, dict) and link.get("space") == "prodos":
                    if (set(link) != {"label", "address", "space", "file"} or not text(link["label"])
                            or not text(link["file"]) or not re.fullmatch(r"/[A-Z][A-Z0-9.]{0,14}(/[A-Z][A-Z0-9.]{0,14})+", link["file"])
                            or type(link["address"]) is not int or not 0 <= link["address"] < 0xffffff):
                        raise ValueError("Invalid ProDOS file link.")
                    continue
                if not isinstance(link, dict) or set(link) != {"label", "address", "space"} or not text(link["label"]):
                    raise ValueError("Invalid software inspection link.")
                address, space = link["address"], link["space"]
                if type(address) is not int or not ((space == "ram" and 0 <= address < 0xc000)
                                                   or (space == "lc-bank1" and 0xd000 <= address < 0xe000)
                                                   or (space == "lc-upper" and 0xe000 <= address <= 0xffff)):
                    raise ValueError("Software inspections must name main RAM, Language Card bank 1 or upper RAM.")
            if "monitor" in step:
                if step["monitor"] is not True or "key" in step:
                    raise ValueError("A Monitor step sends only the listing.")
                step["key"] = _monitor_input(source)
            elif "key" in step:
                keys = step["key"]
                if isinstance(keys, str):
                    keys = [keys]
                if (not isinstance(keys, list) or not 1 <= len(keys) <= 8 or any(
                        not isinstance(key, str) or not re.fullmatch(r"[ -~\n]|Escape|Arrow(?:Up|Down|Left|Right)", key)
                        and not (len(keys) == 1 and re.fullmatch(r"[ -~]{1,39}\n", key)) for key in keys)):
                    raise ValueError("Send one BASIC line or up to eight individual keys.")
            if "shifted" in step and (type(step["shifted"]) is not int or not 1 <= step["shifted"] <= 349):
                raise ValueError("Invalid Disk II write progress.")
            if "after" in step:
                after = step["after"]
                if (not isinstance(after, dict) or set(after) != {"pc", "access"}
                        or type(after["pc"]) is not int or not 0 <= after["pc"] < 0xc000):
                    raise ValueError("An observed software stop needs a continuation in main RAM.")
                access = after["access"]
                if (not isinstance(access, dict) or set(access) != {"kind", "address", "value"}
                        or access["kind"] not in ("read", "write")
                        or type(access["address"]) is not int or not 0 <= access["address"] < 0xc000
                        or type(access["value"]) is not int or not 0 <= access["value"] <= 255):
                    raise ValueError("An observed software stop needs a main RAM read or write and its byte.")
            if "pixel" in step:
                pixel = step["pixel"]
                if (not isinstance(pixel, list) or len(pixel) != 2 or any(type(n) is not int for n in pixel)
                        or not 0 <= pixel[0] < 280 or not 0 <= pixel[1] < 192):
                    raise ValueError("An Apple II raster dot must be inside the 280 × 192 display.")
            resolved = stop(step["stop"])
            if "space" in resolved and "after" in step:
                raise ValueError("Observed accesses require a main RAM instruction.")
            steps.append({key: value for key, value in step.items() if key != "stop"} | {
                **resolved, "address": f"{resolved['address']:04X}",
                "when": [check_bytes(check) for check in step["when"]],
            })
        result.append({**tour, "requires": [stop(name, allow_disk=True) for name in tour["requires"]], "steps": steps})
    return result
