"""The ROM walkthrough owns its versioned symbols; the CPU chapter owns instruction metadata."""

import json
import re
import subprocess
from pathlib import Path

from rom_annotations import validate_rom_annotations

ROOT = Path(__file__).resolve().parent.parent
APPLE2_ROM = ROOT / "docs/software/apple2p-rom.md"


def rom_annotations(source, firmware):
    fences = re.findall(r"^```json\n(.*?)^```$", source, re.M | re.S)
    if len(fences) != 1:
        raise ValueError("The ROM guide must have exactly one annotation record.")
    return validate_rom_annotations(json.loads(fences[0]), firmware, rom_ranges=[(0xd000, 0xffff)],
                                    ram_end=0xc000, hardware_ranges=[(0xc000, 0xcfff)], instruction_bytes=3)


def explorer_catalogue():
    result = subprocess.run(["node", "site/apple2-instructions.ts"], cwd=ROOT, check=True, stdout=subprocess.PIPE, text=True)
    cpu = json.loads(result.stdout)
    guide = rom_annotations(APPLE2_ROM.read_text(), cpu["firmware"])
    for note in guide["notes"]:
        encoded = note["bytes"].split()
        instruction = cpu["instructions"].get(str(int(encoded[0], 16)))
        if instruction is None or instruction["length"] != len(encoded):
            raise ValueError(f"ROM note at ${note['address']} must describe one supported instruction.")
    return {**guide, "instructions": cpu["instructions"], "hardware": cpu["hardware"]}


def _dos_observation(text, pc):
    catalogue = re.fullmatch(r"read \$([0-9A-F]{4}) = \$([0-9A-F]{2}) for `([A-Z0-9 ][A-Z0-9 ]{0,29})`", text)
    if catalogue:
        return dict(address=int(catalogue[1], 16), value=int(catalogue[2], 16), catalogueName=catalogue[3])
    cell = re.fullmatch(r"page ([12]) text \((\d+),(\d+)\) \$([0-9A-F]{2}) → \$([0-9A-F]{2})", text)
    if cell and int(cell[2]) < 24 and int(cell[3]) < 40 and cell[4] != cell[5]:
        return dict(page=int(cell[1]), textCell=[int(cell[2]), int(cell[3])], before=int(cell[4], 16), after=int(cell[5], 16))
    pixel = re.fullmatch(r"page ([12]) lores \((\d+),(\d+)\) \$([0-9A-F]) → \$([0-9A-F])", text)
    if pixel and int(pixel[2]) < 40 and int(pixel[3]) < 48 and pixel[4] != pixel[5]:
        return dict(page=int(pixel[1]), loresPixel=[int(pixel[2]), int(pixel[3])], before=int(pixel[4], 16), after=int(pixel[5], 16))
    command = re.fullmatch(r"DOS command `([A-Z0-9 ,$]+)`", text)
    if command:
        return dict(dosCommand=command[1])
    store = re.fullmatch(r"write bank ([12]) \$(D[0-9A-F]{3}) = \$([0-9A-F]{2})", text)
    if store:
        return dict(bank=f"bank{store[1]}", address=int(store[2], 16), value=int(store[3], 16))
    upper = re.fullmatch(r"write upper RAM \$([EF][0-9A-F]{3}) = \$([0-9A-F]{2})", text)
    if upper:
        return dict(bank="upper", address=int(upper[1], 16), value=int(upper[2], 16))
    sector = re.fullmatch(r"(?:(?:JSR at \$(?P<caller>[0-9A-F]{4}) with )?request at \$(?P<io>[0-9A-F]{4}) for )?"
                          r"T(?P<track>\d+) S(?P<sector>\d+) → \$(?P<buffer>[0-9A-F]{4})", text)
    if sector and int(sector["track"]) < 35 and int(sector["sector"]) < 16 and int(sector["buffer"], 16) <= 0xbf00:
        read = dict(track=int(sector["track"]), sector=int(sector["sector"]), buffer=int(sector["buffer"], 16))
        if not sector["io"]:
            return read
        request = dict(requestAt=int(sector["io"], 16), read=read)
        if sector["caller"]:
            request["call"] = dict(source=int(sector["caller"], 16), target=int(pc[1:], 16))
        return request
    boot = re.fullmatch(r"T(\d+) S(\d+)(?:–(?:T(\d+) )?S(\d+))? in RAM at \$([0-9A-F]{4}) after \$([0-9A-F]{4})", text)
    if boot:
        t1, s1 = int(boot[1]), int(boot[2])
        t2, s2 = int(boot[3] or boot[1]), int(boot[4] or boot[2])
        first, last, start = 16 * t1 + s1, 16 * t2 + s2, int(boot[5], 16)
        count = last - first + 1
        if max(t1, t2) < 35 and max(s1, s2) < 16 and count > 0 and start + count * 256 <= 0xc000:
            return dict(firstSector=first, bootSectors=count, ramAt=start, afterInstruction=int(boot[6], 16))
    access = re.fullmatch(r"(read|write) \$([0-9A-F]{4})(?: = \$([0-9A-F]{2}))?", text)
    if access:
        expect = dict(kind=access[1], address=int(access[2], 16))
        if access[3] is not None:
            expect["value"] = int(access[3], 16)
        return expect
    jump = re.fullmatch(r"JMP \(\$([0-9A-F]{4})\) at \$([0-9A-F]{4})(?: for sector ID (\d+) into \$([0-9A-F]{4}))?", text)
    if jump:
        expect = dict(indirect=int(jump[1], 16), jumpFrom=int(jump[2], 16), target=int(pc[1:], 16))
        if jump[3] is None:
            return expect
        if int(jump[3]) < 16 and int(jump[4], 16) <= 0xbf00:
            return {**expect, "slotRead": dict(sectorId=int(jump[3]), buffer=int(jump[4], 16))}
    direct = re.fullmatch(r"JMP (\$[0-9A-F]{4}) at \$([0-9A-F]{4})", text)
    if direct and direct[1] == pc:
        return dict(jumpFrom=int(direct[2], 16), target=int(pc[1:], 16))
    raise ValueError(f"Invalid observation at {pc}: {text}.")


def dos_walkthroughs(source):
    """Publish named stops from the machine chapter, retaining each tour's media and input requirements."""
    specs = {}
    for disk in ("Completed", "Interrupted"):
        specs[disk] = dict(id=f"answer-{disk.lower()}", title=f"LOAD ANSWER · {disk.lower()} disk",
                           file=dict(name="ANSWER", type="A"), setup=f"Boot the {disk.lower()} ANSWER export, run NEW and pause at the prompt. "
                           "Clear the DOS sector read trace in Disk to isolate this load.")
    specs["BEACON"] = dict(id="beacon", title="BLOAD and BRUN BEACON", file=dict(name="BEACON", type="B", address=0x6000, length=300),
                           setup="Boot the exported BEACON disk and pause at the Applesoft prompt. Clear the DOS sector read trace in Disk before starting BLOAD.")
    specs["System Master"] = dict(id="basic-switch", title="HELLO, INT and FP", fromPowerOn=True,
                                  file=dict(name="INTBASIC", type="B", address=0x1000, length=0x3000),
                                  setup="Insert the DOS 3.3 System Master read-only. Start at fresh power-on with the CPU paused.")
    specs["COLOR DEMO"] = dict(id="color-demo", title="RUN COLOR DEMO", file=dict(name="COLOR DEMO", type="I", entry=0x11e51, length=1921),
                               setup="Boot the DOS 3.3 System Master read-only. Pause at the first ] prompt with DOS VERSION still at the top left.")
    # Identify both boot stages, including the loader's RWTS call and its final jump.
    specs["Disk II"] = dict(id="disk-boot", title="Booting from slot 6", fromPowerOn=True,
                            bootBytes=[(0, [0x01, 0xa5, 0x27]), (0x36, [0x6c, 0x3e, 0]), (0x4a, [0x6c, 0xfd, 8]),
                                       (0xfd, [0, 0x36, 9, 0x8e, 0xe9, 0x37]), (0x199, [0x20, 0xb5, 0x37]),
                                       (0x141, [0x4c, 0xc8, 0x3f])],
                            setup="Load the Apple II Plus ROM container, insert the DOS 3.3 System Master read-only, and choose Fresh power-on. Leave the CPU paused.")
    # On disk both the load and the final jump still contain their low-RAM operands.
    specs["DOS relocation"] = dict(id="dos-relocation", title="Relocating DOS into high RAM", fromPowerOn=True,
                                   bootBytes=[*specs["Disk II"]["bootBytes"], (0x147, [0x4c, 0x03, 0x1b]),
                                              (0xada, [0x91, 0x40]), (0xc84, [0xad, 0xe9, 0x37]), (0xd54, [0x4c, 0x84, 0x1d])],
                                   setup="Continue from All 27 reads are complete in Booting from slot 6, or start at fresh power-on "
                                         "with the Apple II Plus ROM container and the read-only DOS 3.3 System Master.")
    specs["RWTS"] = dict(id="rwts-entry", title="Installing and calling RWTS", fromPowerOn=True,
                         bootBytes=[*specs["DOS relocation"]["bootBytes"], (0xd27, [0xbd, 0x51, 0x1e, 0x9d, 0xd0, 3]),
                                    (0xd5a, [0x4c, 0xb5, 0x37]), (0x1f90, [0x20, 0xb5, 0x37]), (0x12600, [0x20, 0x22, 0x3a, 0xab])],
                         setup="Use the Apple II Plus ROM container and the read-only DOS 3.3 System Master. Start at fresh power-on "
                               "or continue from Execute the relocated instruction. If DOS is already at the ] prompt, start at The caller enters at the fixed address.")
    hello_name = [ord(c) | 0x80 for c in "HELLO".ljust(30)]
    specs["HELLO"] = dict(id="hello-startup", title="How DOS starts HELLO", fromPowerOn=True,
                         bootBytes=[*specs["DOS relocation"]["bootBytes"], (0xd41, [0xa9, 6]), (0x1975, hello_name),
                                    (0x11001, [17, 15]), (0x11f0b, [19, 15, 0x82, *hello_name, 6, 0]),
                                    (0x13f0c, [19, 14, 19, 13, 19, 12, 19, 11, 19, 10]),
                                    (0x13e00, [0x71, 0x04, 0x19, 0x08, 10, 0, 0xb2])],
                         setup="Insert the read-only DOS 3.3 System Master. Start at fresh power-on or continue from "
                               "The public entry becomes executable in Installing and calling RWTS. Leave the keyboard untouched.")
    caller = re.search(r"^#### Sector-read caller\n\n```text\n([^`]+)\n```$", source, re.M)
    if not caller:
        raise ValueError("The RWTS walkthrough needs its Monitor listing in the machine chapter.")
    commands = {"Completed": {"LOAD ANSWER", "LIST"}, "Interrupted": {"LOAD ANSWER", "LIST"},
                "BEACON": {"BLOAD BEACON", "BRUN BEACON"}, "System Master": {"Boot", "INT", "FP"}, "COLOR DEMO": {"RUN COLOR DEMO", "3"},
                "Disk II": {"Boot"}, "DOS relocation": {"Boot"}, "RWTS": {"Boot", "300G"}, "HELLO": {"Boot"}}
    boot_inputs = {
        "INT": "Resume until HELLO finishes at the ] prompt. Pause, queue INT with Return, then run to this checkpoint.",
        "FP": "Resume to the > prompt and enter PRINT 6*7. After 42, pause and queue FP with Return.",
    }
    header = "| Disk | Command | Stop | PC | Last observation | Inspect RAM | What to look for |"
    for tour in specs.values():
        tour["steps"] = []
    previous = {}
    for table in source.split(header)[1:]:
        lines = table.strip().split("\n\n", 1)[0].splitlines()
        for line in lines[1:]:
            medium, command, title, pc, observed, inspect, note = (c.strip() for c in line.strip("|").split("|"))
            destinations = ("Completed", "Interrupted") if medium == "Both" else (medium,)
            match = re.fullmatch(r"\$([0-9A-F]{4})(?: in (ROM|LC upper|slot 6))?", pc)
            if not match or not re.fullmatch(r"\$[0-9A-F]{4}", inspect):
                raise ValueError(f"Invalid address in DOS checkpoint {title}.")
            address, mapping = match.groups()
            if mapping == "slot 6" and not address.startswith("C6"):
                raise ValueError(f"Address outside the slot 6 ROM in DOS checkpoint {title}.")
            for disk in destinations:
                if disk not in specs or command not in commands[disk] or not title or not note:
                    raise ValueError(f"Invalid disk, command or description for DOS checkpoint {title}.")
                if command == "Boot":
                    prepare = "Continue the cold boot without entering a command."
                elif disk == "System Master" and previous.get(disk) != command:
                    prepare = boot_inputs[command]
                elif command == "3":
                    prepare = ("Continue Kaleidoscope without entering another key." if previous.get(disk) == command else
                               "Resume to WHICH WOULD YOU LIKE?, pause, then type 3 and press Return on the screen with Inspect off.")
                elif previous.get(disk) == command:
                    prepare = f"Continue {command} without entering another command."
                elif command == "300G":
                    prepare = ("Run to the Applesoft ] prompt, then Pause. With screen Inspect off, paste each line separately "
                               "on the Apple II screen and press Return after each. The lines will echo when you choose Run to checkpoint.\n\n" + caller[1])
                else:
                    prepare = f"With the CPU paused, queue {command} and press Return on the screen."
                previous[disk] = command
                step = dict(title=title, address=address, inspect=int(inspect[1:], 16),
                            expect=_dos_observation(observed, "$" + address), observe=note, prepare=prepare)
                if mapping:
                    step["space"] = {"ROM": "rom", "LC upper": "lc-upper", "slot 6": "device"}[mapping]
                if disk == "System Master" and command == "Boot":
                    step["limit"] = 25_000_000  # Allow starting any INTBASIC store from power-on.
                elif disk == "HELLO":
                    step["limit"] = 16_000_000  # The first line's token is fetched after 15,249,533 instructions from power-on.
                elif command == "Boot" and (disk in {"DOS relocation", "RWTS"} or (disk == "Disk II" and address == "3741")):
                    step["limit"] = 12_000_000  # The late loader, relocation and page-three stops take up to 11.81 million from power-on.
                specs[disk]["steps"].append(step)
    if any(not tour["steps"] for tour in specs.values()):
        raise ValueError("Each DOS walkthrough needs checkpoints in the machine chapter.")
    return list(specs.values())
