"""Published machine guides and the media records authored in them."""

import json
import re
from itertools import groupby
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ALTAIR = ROOT / "src/machines/8080/altair-basic.md"
ALTAIR_PANEL = ROOT / "src/machines/8080/altair-panel.md"
APPLE2 = ROOT / "src/machines/6502/apple2.md"
BBC = ROOT / "src/machines/6502/bbc-micro.md"
C64 = ROOT / "src/machines/6510/commodore-64.md"
C1541 = ROOT / "src/machines/6502/commodore-1541.md"
COCO = ROOT / "src/machines/6809/coco.md"
XT = ROOT / "src/machines/8088/pc-xt.md"
MAC128K = ROOT / "src/machines/68000/mac-128k.md"
SPECTRUM = ROOT / "src/machines/z80/spectrum-48k.md"
GAME_BOY = ROOT / "src/machines/sm83/game-boy.md"
GAME_BOY_COLOR = ROOT / "src/machines/sm83/game-boy-color.md"
MACHINES = {
    ALTAIR: "machines/altair-8800/",
    ALTAIR_PANEL: "machines/altair-8800/front-panel/",
    APPLE2: "machines/apple-ii-plus/",
    BBC: "machines/bbc-micro/",
    C64: "machines/commodore-64/",
    C1541: "machines/commodore-64/1541/",
    COCO: "machines/color-computer/",
    XT: "machines/ibm-pc-xt/",
    MAC128K: "machines/macintosh-128k/",
    SPECTRUM: "machines/zx-spectrum-48k/",
    GAME_BOY: "machines/game-boy/",
    GAME_BOY_COLOR: "machines/game-boy-color/",
}


def _chapter_table(source, header):
    if source.count(header) != 1:
        raise ValueError(f"The chapter needs one table headed {header}")
    rows = source.split(header)[1].split("\n\n", 1)[0].splitlines()
    if len(rows) < 3 or rows[:2] != ["", "| --- " * (header.count("|") - 1) + "|"]:
        raise ValueError(f"Expected a separator and at least one entry after {header}")
    return rows[2:]


def altair_stops(source):
    stops = []
    for row in _chapter_table(source, "| Stop | PC | Test | What to look for |"):
        match = re.fullmatch(r"\| ([^|]+) \| ([0-9A-F]{4}) \| ([AD])=([0-9A-F]{2}) \| ([^|]+) \|", row)
        if not match:
            raise ValueError(f"Invalid Altair laboratory stop: {row}")
        name, pc, register, value, note = match.groups()
        if any(stop["name"] == name for stop in stops):
            raise ValueError(f"Duplicate Altair laboratory stop: {name}")
        stops.append(dict(name=name, pc=int(pc, 16), register=register.lower(), value=int(value, 16), note=note))
    return stops


def c64_tone(source):
    text, = re.findall(r"## Play a tone in BASIC\n.*?```text\n([^`]+)\n```", source, re.S)
    if any(not 1 <= len(line) <= 80 for line in text.splitlines()):
        raise ValueError("Invalid BASIC line in the SID walkthrough")
    return dict(text=text, stops=c64_walkthrough(source, "sound"))


def _c64_sector(label, track, sector):
    track, sector = int(track), int(sector)
    count = 21 if track <= 17 else 19 if track <= 24 else 18 if track <= 30 else 17
    if not (1 <= track <= 35 and 0 <= sector < count):
        raise ValueError(f"Invalid drive position for {label}")
    return dict(track=track, sector=sector)


def _c64_record(label, track, sector, bits, note):
    if not 0 < int(bits) <= 2600:
        raise ValueError(f"Invalid recording length for {label}")
    return dict(label=label, kind="record", **_c64_sector(label, track, sector), bits=int(bits), note=note)


def _c64_track(label, track, sector, field, event, note):
    condition = _c64_sector(label, track, sector)
    if field == "Sector" and event in ("Decoded", "Written"):
        condition.update(kind=event.lower())
    elif field != "Sector" and event == "SYNC":
        condition.update(kind="sync", field=field.lower())
    elif field != "Sector" and re.fullmatch(r"\+[0-9A-F]{4}", event) and int(event, 16) < (10 if field == "Header" else 325):
        condition.update(kind="ready", field=field.lower(), offset=int(event, 16))
    else:
        raise ValueError(f"Invalid GCR event for {label}")
    return dict(label=label, kind="track", condition=condition, note=note)


def c64_disk(source):
    row, = _chapter_table(source, "| Drive stop | Track | Sector | Bits written | What to look for |")
    match = re.fullmatch(r"\| ([^|]+) \| (\d+) \| (\d+) \| (\d+) \| ([^|]+) \|", row)
    if not match:
        raise ValueError(f"Invalid drive stop: {row}")
    return dict(stops=c64_walkthrough(source, "disk"), write=dict(_c64_record(*match.groups()), returnPc="basic"))


def _c64_cpu(label, pc, test, address, byte, note):
    return dict(label=label, pc=int(pc, 16), kind=dict(R="read", W="write", X="execute")[test],
                address=int(address, 16), value=int(byte, 16), line=None, note=note)


def _c64_input(stop, action, title):
    if title == "Turn":
        choices = action.split(", ")
        allowed = {"@", "/", ":", ";", "Space", "A", "E", "T;", "JOIN Return", "Y"}
        if not stop["ram"] or stop["kind"] != "execute" or not set(choices) <= allowed:
            raise ValueError(f"Invalid turn prompt: {stop['label']}")
        stop["actions"] = [key.replace("Space", " ").replace(" Return", "\n") for key in choices]
        return
    if action == "Writable blank":
        stop["blank"] = True
    elif action == "Hold J":
        stop["input"] = "J"
    elif disk := re.fullmatch(r"(Mount|Writable) ([A-Z0-9][A-Z0-9 ]{0,15})", action):
        stop["disk"] = dict(first=disk[2], writable=disk[1] == "Writable")
    elif re.fullmatch(r"Read [A-Z0-9]{1,16}", action):
        stop["file"] = action[5:]
    elif action != "—":
        keys, _, duration = action.partition(" (")
        if duration:
            if stop["kind"] != "execute" or not re.fullmatch(r"[1-9][0-9]?s\)", duration):
                raise ValueError(f"Invalid wait for {stop['label']}")
            stop["seconds"] = int(duration[:-2])
        if not re.fullmatch(r"Space|[A-Z0-9@]{1,16}( Return)?", keys):
            raise ValueError(f"Unknown {title} input: {action}")
        stop["keys"] = " " if keys == "Space" else keys.replace(" Return", "\n")


def _c64_transfer(row):
    match = re.fullmatch(r"\| ([^|]+) \| (1541|IEC) \| (Read|Write|Receive|Send) ([A-Z0-9]{1,16}) \+([0-9A-F]{4}) "
                         r"\| (—|[1-8] bits|[0-9A-F]{2}) \| — \| ([^|]+) \|", row)
    if not match:
        return None
    label, unit, action, name, offset, expected, note = match.groups()
    condition = dict(direction=action.lower(), name=name, offset=int(offset, 16))
    if unit == "1541" and action in ("Read", "Write") and expected == "—":
        return dict(label=label, kind="file", condition=condition, note=note)
    if unit == "IEC" and action in ("Receive", "Send") and expected != "—":
        if expected.endswith(" bits"):
            condition.update(kind="bit", bits=int(expected[0]))
        else:
            condition.update(kind="byte", value=int(expected, 16))
        return dict(label=label, kind="iec", condition=condition, note=note)
    raise ValueError(f"Invalid C64 transfer: {row}")


def _c64_software(source, title):
    stops = []
    recording = []
    header = f"| {title} stop | PC or drive | Test | Byte or bits | Input | What to look for |"
    for row in _chapter_table(source, header):
        drive = re.fullmatch(r"\| ([^|]+) \| 1541 \| (\d+)/(\d+) \| (\d+) \| (—|Space) \| ([^|]+) \|", row)
        track = re.fullmatch(r"\| ([^|]+) \| GCR:(\d+)/(\d+) \| (Header|Data|Sector) \| ([^|]+) \| — \| ([^|]+) \|", row)
        transfer = _c64_transfer(row)
        unit = re.fullmatch(r"\| ([^|]+) \| 1541:([0-9A-F]{4}) \| ([RWX]) ([0-9A-F]{4}) "
                            r"\| ([0-9A-F]{2}) \| — \| ([^|]+) \|", row)
        accumulator = re.fullmatch(r"\| ([^|]+) \| RAM:([0-9A-F]{4}) \| A \| ([0-9A-F]{2}) \| — \| ([^|]+) \|", row)
        boot = re.fullmatch(r"\| ([^|]+) \| GCR:(\d+)/(\d+) \| Sector \| Decoded \| Boot disk \| ([^|]+) \|", row)
        sound = re.fullmatch(r"\| ([^|]+) \| SID \| Write \| — \| (—|[/@:;]) \| ([^|]+) \|", row)
        if title == "Destiny" and boot:
            label, t, s, note = boot.groups()
            stop = dict(_c64_track(label, t, s, "Sector", "Decoded", note), boot=True)
        elif title == "Destiny" and sound:
            label, key, note = sound.groups()
            stop = dict(label=label, kind="sid", note=note)
            if key != "—":
                stop["keys"] = key
        elif title in ("Loader", "Ordinary") and track:
            stop = _c64_track(*track.groups())
        elif title in ("Loader", "Ordinary") and unit:
            label, pc, test, address, byte, note = unit.groups()
            condition = dict(pc=int(pc, 16), kind=dict(R="read", W="write", X="execute")[test],
                             address=int(address, 16), value=int(byte, 16))
            stop = dict(label=label, kind="drive", condition=condition, note=note)
        elif title == "Loader" and accumulator:
            label, pc, byte, note = accumulator.groups()
            stop = dict(_c64_cpu(label, pc, "X", pc, byte, note), accumulator=True, ram=True)
        elif transfer:
            if title == "Turn" or recording:
                raise ValueError(f"Unexpected transfer: {row}")
            stop = transfer
        elif drive:
            if title == "Turn":
                raise ValueError("A turn prompt must be in RAM")
            label, t, s, bits, action, note = drive.groups()
            stop = _c64_record(label, t, s, bits, note)
            if title == "Destiny" and action == "Space":
                stop["keys"] = " "
            elif action != "—":
                raise ValueError(f"Unknown {title} recording input: {action}")
            else:
                recording.append(stop)
        else:
            match = re.fullmatch(r"\| ([^|]+) \| (RAM|KERNAL):([0-9A-F]{4}) \| (Poll|[RWX]) ([0-9A-F]{4}) "
                                 r"\| ([0-9A-F]{2}) \| ([^|]+) \| ([^|]+) \|", row)
            if not match:
                raise ValueError(f"Invalid {title} stop: {row}")
            label, bank, pc, test, address, byte, action, note = match.groups()
            stop = _c64_cpu(label, pc, "X" if test == "Poll" else test, address, byte, note)
            if test == "Poll":
                stop["poll"] = True
            stop["ram"] = bank == "RAM"
            if stop["pc"] < (2 if stop["ram"] else 0xE000):
                raise ValueError(f"Invalid {title} memory bank: {row}")
            _c64_input(stop, action, title)
            # If SAVE returns without reaching a sector, stop at the caller.
            if recording:
                if not stop["ram"] or test != "X":
                    raise ValueError("Drive writes must end at the return to RAM")
                for write in recording:
                    write["returnPc"] = stop["pc"]
                recording.clear()
        if any(s["label"] == stop["label"] for s in stops):
            raise ValueError(f"Duplicate {title} stop: {row}")
        stops.append(stop)
    if recording or not stops or (stops[0]["kind"] != "execute" and not stops[0].get("boot")):
        raise ValueError(f"Incomplete {title} walkthrough")
    return stops


def c64_walkthrough(source, group="print"):
    if group in ("loader", "ordinary", "save", "reload", "begin", "turn", "party", "journey", "destiny"):
        return _c64_software(source, group.title())
    stops = []
    flight = group == "flight"
    title = {"print": "Stop | KERNAL PC", "sound": "Sound stop | ROM PC",
             "disk": "Disk stop | KERNAL PC", "flight": "Flight stop | RAM PC"}[group]
    condition = "Input" if flight else "Line"
    for row in _chapter_table(source, f"| {title} | Test | Byte | {condition} | What to look for |"):
        match = re.fullmatch(r"\| ([^|]+) \| ([0-9A-F]{4}) \| ([RWX]) ([0-9A-F]{4}) \| ([0-9A-F]{2}) \| ([^|]+) \| ([^|]+) \|", row)
        if not match:
            raise ValueError(f"Invalid C64 stop: {row}")
        label, pc, test, address, byte, option, note = match.groups()
        stop = _c64_cpu(label, pc, test, address, byte, note)
        if any(s["label"] == label for s in stops):
            raise ValueError(f"Duplicate C64 stop: {row}")
        if flight:
            if option not in ("—", "Delete", "K", "Home", "F1", "Idle", "Left + Fire") or stop["pc"] < 2:
                raise ValueError(f"Invalid flight input or RAM PC: {row}")
            stop.update(ram=True, input=None if option == "—" else option)
        else:
            if pc[0] not in "ABEF" or option != "—" and (not option.isdecimal() or int(option) >= 312):
                raise ValueError(f"Invalid C64 ROM PC or raster line: {row}")
            stop["line"] = None if option == "—" else int(option)
        stops.append(stop)
    if flight and [s["kind"] for s in stops if s["input"] == "Idle"] != ["execute"]:
        raise ValueError("Expected one joystick poll in the flight walkthrough")
    if group == "disk" and [s["kind"] for s in stops] != ["execute", "write", "execute", "execute"]:
        raise ValueError("Expected directory, mid-load, RUN and SAVE stops in Drive 8")
    if len(stops) < 2 or group in ("print", "disk") and (stops[0]["kind"] != "execute" or any(s["pc"] < 0xE000 for s in stops)):
        raise ValueError("Invalid C64 walkthrough or missing KERNAL boot target")
    return stops


def bbc_walkthrough(source):
    digest, = re.findall(r"dot array described below, with SHA-256\s+`([a-f0-9]{64})`", source)
    stops = []
    for row in _chapter_table(source, "| Walkthrough | Stop | PC | Access | Byte | What to look for |"):
        match = re.fullmatch(r"\| ([A-Z]+) \| ([^|]+) \| (?:(BASIC|DFS):)?([0-9A-F]{4}) "
                             r"\| ([RWX]) ([0-9A-F]{4})(?: after ([0-9]+))? "
                             r"\| ([0-9A-F]{2}) \| ([^|]+) \|", row)
        if not match:
            raise ValueError(f"Invalid BBC Micro stop: {row}")
        command, label, bank, pc, direction, address, earliest, value, note = match.groups()
        if direction == "X" and pc != address:
            raise ValueError(f"BBC execution stop must test the opcode at the PC: {row}")
        if bool(bank) != (0x8000 <= int(pc, 16) < 0xc000):
            raise ValueError(f"Expected a socket name only for paged BBC Micro code: {row}")
        if any(stop["label"] == label for stop in stops):
            raise ValueError(f"Duplicate BBC Micro stop: {label}")
        stops.append(dict(command=command, label=label, bank=bank, pc=int(pc, 16),
                          earliest=int(earliest or 0), address=int(address, 16),
                          kind={"R": "read", "W": "write", "X": "execute"}[direction], value=int(value, 16), note=note))
    commands = [stop["command"] for stop in stops]
    expected = ["PRINT", "SAVE", "LOAD", "RUN", "CAT", "BOOT", "FLIGHT", "TRADE", "PROTECT", "RELOAD", "HOBBIT"]
    if [command for command, _ in groupby(commands)] != expected:
        raise ValueError("Unexpected BBC walkthrough order.")
    if not any(stop["label"] == "Recording prompt" and stop["earliest"] and
               commands[i:i + 2] == ["SAVE", "SAVE"] for i, stop in enumerate(stops)):
        raise ValueError("Expected a timed Recording prompt before the next SAVE stop.")
    points = {stop["label"]: stop for stop in stops}
    for row in _chapter_table(source, "| From stop | Action | First stop | Key intervals |"):
        fields = row.strip("|").split("|")
        if len(fields) != 4:
            raise ValueError(f"Invalid BBC keyboard action: {row}")
        origin, action, target, intervals = (field.strip() for field in fields)
        point = points.get(origin)
        if not point or point["kind"] != "execute" or not action or target not in points:
            raise ValueError(f"Unknown BBC keyboard stop: {row}")
        strokes = []
        for interval in intervals.split(", "):
            match = re.fullmatch(r"([A-Z]|F[0-9]|K[0-9]|RETURN|AT|SPACE) ([0-9]+)–([0-9]+)", interval)
            if not match:
                raise ValueError(f"Invalid BBC key interval: {interval}")
            down, up = (int(match[i]) * 10_000 for i in (2, 3))
            if (not 0 < up - down <= 2_000_000 or
                    (down < strokes[-1]["up"] if strokes else down != point["earliest"])):
                raise ValueError(f"Invalid BBC key timing: {row}")
            strokes.append(dict(key=match[1], down=down, up=up))
        actions = point.setdefault("actions", [])
        if len(actions) >= 2 or any(a["target"] == target for a in actions):
            raise ValueError(f"Unexpected BBC keyboard action: {row}")
        actions.append(dict(label=action, target=target, strokes=strokes))
    return dict(font=digest, stops=stops)


def game_boy_walkthrough(source):
    """Use the chapter's VBlank counts and bus observations, never a ROM patch."""
    digest, = re.findall(r"by SHA-256\s+`([a-f0-9]{64})`", source)
    presses = []
    for row in _chapter_table(source, "| Button | Press after VBlank | Release after VBlank |"):
        match = re.fullmatch(r"\| (Start|Left) \| (\d+) \| (\d+) \|", row)
        if not match:
            raise ValueError(f"Invalid Game Boy button press: {row}")
        button, start, end = match.groups()
        if int(start) >= int(end) or presses and int(start) <= presses[-1]["end"]:
            raise ValueError(f"Invalid Game Boy input timing: {row}")
        presses.append(dict(button=button, start=int(start), end=int(end)))
    move = presses.pop()
    if not presses or move["button"] != "Left" or any(p["button"] != "Start" for p in presses):
        raise ValueError("Expected Start presses followed by Left.")
    stops = []
    for row in _chapter_table(source, "| Tetris stop | Frame | PC | Access | Value | What to look for |"):
        match = re.fullmatch(r"\| ([^|]+) \| (\d+) \| `\$([0-9A-F]{4})` \| (Read|Write)"
                             r" `\$([0-9A-F]{4})` \| `\$([0-9A-F]{2})` \| ([^|]+) \|", row)
        if not match:
            raise ValueError(f"Invalid Tetris stop: {row}")
        label, frame, pc, kind, address, value, note = match.groups()
        if (not move["start"] <= int(frame) < move["end"] or stops and int(frame) < stops[-1]["frame"]
                or any(s["label"] == label for s in stops)):
            raise ValueError(f"Invalid Tetris stop order: {row}")
        stops.append(dict(label=label, frame=int(frame), pc=int(pc, 16), kind=kind.lower(),
                          address=int(address, 16), value=int(value, 16), note=note))
    inputs, pauses = [], []
    for row in _chapter_table(source, "| P1 VBlank | Player 1 | Player 2 | Pause |"):
        match = re.fullmatch(r"\| (\d+) \| (Right|Start|Left|—) \| (Right|—) \| (—|Half a byte|Both pieces moved) \|", row)
        if not match:
            raise ValueError(f"Invalid linked Tetris input: {row}")
        frame, first, second, pause = match.groups()
        if inputs and int(frame) <= inputs[-1]["frame"]:
            raise ValueError(f"Unordered linked Tetris input: {row}")
        if pause != "—":
            if first != "—" or second != "—":
                raise ValueError(f"Release both joypads before pausing: {row}")
            pauses.append((pause, int(frame)))
        inputs.append(dict(frame=int(frame), first=None if first == "—" else first, second=None if second == "—" else second))
    if [name for name, _ in pauses] != ["Half a byte", "Both pieces moved"] or pauses[-1][1] != inputs[-1]["frame"]:
        raise ValueError("Expected both linked Tetris pauses.")
    link = dict(inputs=inputs, pause=pauses[0][1], end=pauses[1][1])
    return dict(digest=digest, prepare=presses, move=move, stops=stops, link=link,
                trade=game_boy_trade(source))


def game_boy_trade(source):
    digest, = re.findall(r"Pokémon Red with SHA-256\s+`([a-f0-9]{64})`", source)
    inputs, stops = [], []
    for row in _chapter_table(source, "| Press at P1 VBlank | P1 | P2 | Frames held |"):
        match = re.fullmatch(r"\| (\d+(?:, \d+)*) \| (Start|A|Up|Right|—) \| (Start|A|Up|Left|Right|—) \| ([1-9]\d*) \|", row)
        if not match:
            raise ValueError(f"Invalid trade input: {row}")
        times, first, second, duration = match.groups()
        for frame in map(int, times.split(", ")):
            if (inputs and frame <= inputs[-1]["frame"]) or first == second == "—":
                raise ValueError(f"Invalid trade input order: {row}")
            inputs.append(dict(frame=frame, first=None if first == "—" else first, second=None if second == "—" else second))
            inputs.append(dict(frame=frame + int(duration), first=None, second=None))
    for row in _chapter_table(source, "| Trade step | Stop at P1 VBlank | What to inspect |"):
        label, frame, note = row[2:-2].split(" | ")
        frame = int(frame)
        if (not label or not note or frame <= (stops[-1]["frame"] if stops else 0)
                or any(start["frame"] < frame < end["frame"] for start, end in zip(inputs[::2], inputs[1::2]))):
            raise ValueError(f"Invalid trade stop: {row}")
        stops.append(dict(frame=frame, label=label, note=note))
    if stops[-1]["frame"] <= inputs[-1]["frame"]:
        raise ValueError("The trade must finish after the final button release.")
    layout, = _chapter_table(source, "| Party in RAM | Save offset | Bytes | First species | First level | First trainer ID |")
    match = re.fullmatch(r"\| `\$([A-F0-9]{4})` \| `\$([A-F0-9]{4})` \| (\d+) \|"
                         r" `\+\$([A-F0-9]{2})` \| `\+\$([A-F0-9]{2})` \| `\+\$([A-F0-9]{2})` \|", layout)
    if not match:
        raise ValueError(f"Invalid party layout: {layout}")
    ram, save, size, species, level, trainer = [int(n, 10 if i == 2 else 16) for i, n in enumerate(match.groups())]
    if not (0xC000 <= ram < ram + size <= 0xE000 and save + size <= 0x8000 and max(species, level, trainer + 1) < size):
        raise ValueError(f"Party layout out of range: {layout}")
    party = dict(ram=ram, save=save, size=size, species=species, level=level, trainer=trainer)
    return dict(digest=digest, inputs=inputs, stops=stops, party=party)


def spectrum_lab_stops(source, command):
    """The ROM and software running in RAM share the same Z80 stop conditions."""
    game = command in ("Elite save", "Elite reload")
    columns = "PC | Test | Value | Input" if game else "ROM PC | Test | Value"
    stops, labels = [], set()
    for row in _chapter_table(source, f"| {command} stop | {columns} | What to look for |"):
        match = re.fullmatch(r"\| ([^|]+) \| `\$([0-9A-F]{4})` \| (RAM|A|DE|IN|Read|Write|Return to|After frame)"
                             r"(?: `\$([0-9A-F]{4})`)? \| `\$([0-9A-F]+)` \| (?:([^|]+) \| )?([^|]+) \|", row)
        if not match:
            raise ValueError(f"Invalid Spectrum stop: {row}")
        label, pc, test, address, value, action, note = match.groups()
        word = test in ("DE", "Return to")
        needs_address = test in ("RAM", "Read", "Write", "IN", "After frame")
        if (label in labels or bool(action) != game
                or not game and (int(pc, 16) >= 0x4000 or test in ("Return to", "After frame"))
                or needs_address != bool(address)
                or len(value) != (4 if word else 2)
                or test == "IN" and int(address, 16) % 2
                or test in ("Write", "RAM", "After frame") and int(address, 16) < 0x4000):
            raise ValueError(f"Invalid Spectrum stop: {row}")
        labels.add(label)
        kind = {"Return to": "return", "After frame": "frame"}.get(test, test.lower())
        stop = dict(label=label, pc=int(pc, 16), kind=kind, value=int(value, 16), note=note)
        if address:
            stop["address"] = int(address, 16)
        if action and action != "—":
            if action == "Play":
                stop["tape"] = "play"
            else:
                key = re.fullmatch(r"(Hold |Record \+ )?([A-Z0-9]|Space|Enter|Symbol Shift)", action)
                if not key:
                    raise ValueError(f"Invalid Spectrum input: {row}")
                stop["key"] = key[2]
                if key[1] == "Hold ":
                    stop["hold"] = True
                if key[1] == "Record + ":
                    stop["tape"] = "record"
        stops.append(stop)
    return stops


def mac_file_traps(source):
    """Resolve each routine's input and output fields against the shared A0 layout."""
    sizes = {"code pointer": 4, "result word": 2, "string pointer": 4, "signed word": 2, "file reference": 2,
             "buffer pointer": 4, "byte count": 4, "position mode": 2, "signed offset": 4}
    fields, occupied = {}, {}
    for row in _chapter_table(source, "| Parameter block field | Offset from A0 | Representation |"):
        match = re.fullmatch(r"\| `(io\w+)` \| \+(\d+) \| ([^|]+) \|", row)
        if not match or match[3] not in sizes:
            raise ValueError(f"Invalid parameter block field: {row}")
        name, offset, kind = match[1], int(match[2]), match[3]
        end = offset + sizes[kind]
        # A slot can have different interpretations in different parameter blocks.
        if name in fields or offset % 2 or end > 50 or any(
                occupied.get(i, (offset, end)) != (offset, end) for i in range(offset, end)):
            raise ValueError(f"Duplicate, misaligned or overlapping parameter block field: {row}")
        fields[name] = dict(name=name, offset=offset, size=sizes[kind], representation=kind)
        occupied.update({i: (offset, end) for i in range(offset, end)})

    def resolve(text):
        names = text.split(", ")
        if len(set(names)) != len(names) or any(name not in fields for name in names):
            raise ValueError(f"Unknown or repeated File Manager field: {text}")
        result = [fields[name] for name in names]
        if len({field["offset"] for field in result}) != len(result):
            raise ValueError(f"Conflicting File Manager fields: {text}")
        return result

    traps, names = {}, set()
    for row in _chapter_table(source, "| File Manager trap | Opcode | Extra async inputs | Inputs | Outputs |"):
        match = re.fullmatch(r"\| `(_[A-Za-z]\w*)` \| `\$(A0[0-9A-F]{2})` \| ([^|]+) \| ([^|]+) \| ([^|]+) \|", row)
        if not match:
            raise ValueError(f"Invalid File Manager trap: {row}")
        name, opcode = match[1], int(match[2], 16)
        inputs, outputs = resolve(match[4]), resolve(match[5])
        if opcode in traps or name in names or outputs[0]["representation"] != "result word":
            raise ValueError(f"Duplicate File Manager trap or missing result: {row}")
        names.add(name)
        traps[opcode] = dict(name=name, opcode=opcode, inputs=inputs, outputs=outputs)
        if match[3] != "—":
            word = opcode | 0x0400
            traps[word] = dict(name=f"{name} (async)", opcode=word,
                               inputs=resolve(f"{match[4]}, {match[3]}"), outputs=outputs)
    return list(traps.values())


def mac_toolbox_traps(source):
    """Read the canonical inline words. Bit 10 selects the auto-pop form at execution."""
    def table(header):
        return _chapter_table(source, header)

    traps = {}
    opcodes = set()
    for row in table("| Toolbox trap | Inline opcode | Purpose |"):
        match = re.fullmatch(r"\| `(_[A-Za-z][A-Za-z0-9]*)` \| `\$(A[89AB][0-9A-F]{2})` \| ([^|]+) \|", row)
        if not match:
            raise ValueError(f"Invalid Toolbox trap or inline opcode: {row}")
        name, word = match[1], int(match[2], 16)
        if word in opcodes or name in traps:
            raise ValueError(f"Duplicate Toolbox trap: {row}")
        traps[name] = dict(opcode=word, name=name, arguments=[])
        opcodes.add(word)

    sizes = {"signed word in ticks": 2, "hex word": 2, "signed word": 2, "Boolean byte": 2,
             "Point": 4, "WindowPtr": 4, "address of Rect": 4, "address of EventRecord": 4,
             "address of WindowPtr": 4, "resource type": 4, "resource ID": 2,
             "address of Pattern": 4, "address of BitMap": 4, "source mode": 2, "region handle": 4,
             "text pointer": 4}
    for row in table("| Toolbox trap | Argument | Stack offset | Representation |"):
        match = re.fullmatch(r"\| `(_\w+)` \| `([a-zA-Z]\w*)` \| \+(\d+) \| ([^|]+) \|", row)
        if not match or match[1] not in traps or match[4] not in sizes:
            raise ValueError(f"Invalid Toolbox argument: {row}")
        trap, name, offset, representation = match.groups()
        offset = int(offset)
        args = traps[trap]["arguments"]
        if offset % 2 or any(arg["name"] == name or (
            offset < arg["offset"] + arg["size"] and arg["offset"] < offset + sizes[representation]
        ) for arg in args):
            raise ValueError(f"Duplicate, misaligned or overlapping Toolbox argument: {row}")
        args.append(dict(name=name, offset=offset, size=sizes[representation], representation=representation))

    def codes(header, name):
        labels = {}
        for row in table(header):
            match = re.fullmatch(rf"\| `({name})` \| (\d+) \| [^|]+ \|", row)
            if not match or int(match[2]) > 0xffff or int(match[2]) in labels or match[1] in labels.values():
                raise ValueError(f"Invalid or duplicate Toolbox code: {row}")
            labels[int(match[2])] = match[1]
        return labels

    parts = codes("| Window part | Code | Hit location |", r"in[A-Z]\w*")
    modes = codes("| Source mode | Code | Effect on the destination |", r"(?:src|notSrc)[A-Z]\w*")
    for trap in traps.values():
        for arg in trap["arguments"]:
            if arg["representation"] == "source mode":
                arg["modes"] = modes

    for row in table("| QuickDraw trap | Role | Rectangle | Bitmap | Pattern |"):
        match = re.fullmatch(r"\| `(_\w+)` \| (Paint|Fill|Source|Destination) \| `(\w+)` \| `(\w+)` \| (?:`(\w+)`|—) \|", row)
        if not match or match[1] not in traps:
            raise ValueError(f"Invalid QuickDraw binding: {row}")
        trap, role, rect, bitmap, pattern = match.groups()
        args = {arg["name"]: arg for arg in traps[trap]["arguments"]}
        types = {name: arg["representation"] for name, arg in args.items()}
        if types.get(rect) != "address of Rect" or "drawing" in args[rect]:
            raise ValueError(f"Invalid or duplicate QuickDraw rectangle: {row}")
        if role == "Paint":
            valid = bitmap == "portBits" and pattern == "pnPat"
        elif role == "Fill":
            valid = bitmap == "portBits" and types.get(pattern) == "address of Pattern"
        else:
            valid = types.get(bitmap) == "address of BitMap" and pattern is None
        if not valid:
            raise ValueError(f"Invalid QuickDraw bitmap or pattern: {row}")
        args[rect]["drawing"] = dict(role=role, bitmap=bitmap, pattern=pattern)

    def stack_bytes(args, row):
        offset = 0
        for arg in sorted(args, key=lambda arg: arg["offset"]):
            if arg["offset"] != offset:
                raise ValueError(f"Gap in Toolbox arguments: {row}")
            offset += arg["size"]
        return offset

    styles = codes("| Text style | Bit | Effect |", r"[a-z]+")
    if set(styles) != set(range(7)):
        raise ValueError("QuickDraw text styles need bits 0 through 6.")
    for row in table("| QuickDraw text trap | Pointer | First byte | Byte count |"):
        match = re.fullmatch(r"\| `(_\w+)` \| `(\w+)` \| (?:1 \| length byte|`(\w+)` \| `(\w+)`) \|", row)
        if not match or match[1] not in traps or "text" in traps[match[1]]:
            raise ValueError(f"Invalid or duplicate QuickDraw text trap: {row}")
        name, pointer, first, count = match.groups()
        trap = traps[name]
        args = {arg["name"]: arg for arg in trap["arguments"]}
        if args.get(pointer, {}).get("representation") != "text pointer":
            raise ValueError(f"Invalid QuickDraw text pointer: {row}")
        text = dict(pointer=args[pointer]["offset"], stackBytes=stack_bytes(trap["arguments"], row),
                    styles=[styles[i] for i in range(7)])
        if first:
            if first == count or any(args.get(key, {}).get("representation") != "signed word" for key in (first, count)):
                raise ValueError(f"Invalid QuickDraw text range: {row}")
            text["range"] = dict(firstByte=args[first]["offset"], byteCount=args[count]["offset"])
        trap["text"] = text

    for row in table("| Toolbox trap | Result at A7 | Output parameter |"):
        match = re.fullmatch(r"\| `(_\w+)` \| (Boolean byte|window part word|resource handle|signed width in pixels) \| (?:`(\w+)`|—) \|", row)
        if not match or match[1] not in traps or "result" in traps[match[1]]:
            raise ValueError(f"Invalid or duplicate Toolbox result: {row}")
        trap, representation, output = match.groups()
        args = traps[trap]["arguments"]
        if (representation == "signed width in pixels") != ("text" in traps[trap]):
            raise ValueError(f"A text measurement needs a text source and a signed width: {row}")
        if output and not any(arg["name"] == output and arg["representation"] in
                              ("address of EventRecord", "address of WindowPtr") for arg in args):
            raise ValueError(f"Expected a pointer argument for the Toolbox output: {row}")
        if representation == "resource handle":
            if sorted(arg["representation"] for arg in args) != ["resource ID", "resource type"]:
                raise ValueError(f"A resource lookup needs a type and ID: {row}")
        result = dict(representation=representation, offset=stack_bytes(args, row))
        if output:
            result["output"] = output
        if representation == "window part word":
            result["parts"] = parts
        traps[trap]["result"] = result
    return list(traps.values())


def mac_lab_stops(source):
    """Walkthrough tables identify stops by their instruction and link to optional disk resources."""
    header = "| Laboratory stop | Code | Address | Instruction bytes | When | What to inspect |"
    stops = []
    for table in source.split(header)[1:]:
        extension, *rows = table.split("\n\n", 1)[0].splitlines()
        has_resource = extension == " Disk bytes |"
        columns = 7 if has_resource else 6
        if extension not in ("", " Disk bytes |") or len(rows) < 2 or rows[0] != "| --- " * columns + "|":
            raise ValueError("A Macintosh laboratory stop table needs headings and at least one stop.")
        for row in rows[1:]:
            stop = mac_lab_stop(row, has_resource)
            for other in stops:
                if other["label"] == stop["label"]:
                    raise ValueError(f"Macintosh laboratory stops need distinct names: {row}")
                # The same ROM instruction can serve different applications and disk offsets.
                if stop.get("application") and other.get("application") and stop["application"] != other["application"]:
                    continue
                if any(key in stop and key in other and stop[key]["address"] == other[key]["address"]
                       and stop[key]["value"] != other[key]["value"] for key in ("ramWord", "ramLong")):
                    continue
                if other["address"] == stop["address"] and all(a == b for a, b in zip(other["instruction"], stop["instruction"])):
                    raise ValueError(f"Macintosh laboratory stops need distinct instruction signatures: {row}")
            stops.append(stop)
    if not stops:
        raise ValueError("The Macintosh walkthrough needs a stop.")
    return stops


def mac_lab_stop(row, has_resource=False):
    fields = r"\| ([^|]+) \| (ROM|RAM) \| `\$([0-9A-F]{6})` \| `([0-9A-F ]+)` \| ([^|]+) \| ([^|]+) \|"
    match = re.fullmatch(fields + (r" ([^|]+) \|" if has_resource else ""), row)
    if not match:
        raise ValueError(f"Invalid Macintosh laboratory stop: {row}")
    label, code, pc, encoded, when, description, *resource = match.groups()
    address = int(pc, 16)
    if not re.fullmatch(r"[0-9A-F]{2}(?: [0-9A-F]{2}){1,9}", encoded):
        raise ValueError(f"A Macintosh stop needs complete instruction words: {row}")
    instruction = list(bytes.fromhex(encoded))
    first, end = (0x400000, 0x410000) if code == "ROM" else (0, 0x20000)
    if len(instruction) % 2:
        raise ValueError(f"A Macintosh instruction must contain whole words: {row}")
    if not first <= address <= end - len(instruction) or address % 2:
        raise ValueError(f"Macintosh stop outside aligned {code}: {row}")
    stop = dict(label=label, address=address, space=code.lower(), instruction=instruction,
                description=description.replace("`", ""))
    if resource:
        target = re.fullmatch(r"(.+?) / `([ -~]{4}) (-?\d+) \+\$([0-9A-F]{1,6})`(?: · glyph `\$([0-9A-F]{2})`)?", resource[0])
        if not target or not -32768 <= int(target[3]) <= 32767 or (target[5] and target[2] != "FONT"):
            raise ValueError(f"Invalid Macintosh disk resource: {resource[0]}")
        file, kind, resource_id, offset, glyph = target.groups()
        stop["resource"] = dict(file=file, type=kind, id=int(resource_id), offset=int(offset, 16))
        if glyph:
            stop["resource"]["glyph"] = int(glyph, 16)
    if when != "—":
        application, *guards = when.split(", ")
        if not re.fullmatch(r"[A-Za-z][A-Za-z0-9 ]{0,30}", application):
            raise ValueError(f"Invalid Macintosh stop condition: {when}")
        stop["application"] = application
        for guard in guards:
            pointer = re.fullmatch(r"`(A[0-7]) = \$([0-9A-F]{6})`", guard)
            data = re.fullmatch(r"`(D[0-7]) = \$([0-9A-F]{8})`", guard)
            word = re.fullmatch(r"`RAM word \$([0-9A-F]{6}) = \$([0-9A-F]{4})`", guard)
            longword = re.fullmatch(r"`RAM long \$([0-9A-F]{6}) = \$([0-9A-F]{8})`", guard)
            if pointer and "pointer" not in stop:
                stop["pointer"] = dict(register=pointer[1].lower(), address=int(pointer[2], 16))
            elif data and "dataRegister" not in stop:
                stop["dataRegister"] = dict(register=data[1].lower(), value=int(data[2], 16))
            elif word and "ramWord" not in stop and int(word[1], 16) in range(0, 0x20000, 2):
                stop["ramWord"] = dict(address=int(word[1], 16), value=int(word[2], 16))
            elif longword and "ramLong" not in stop and int(longword[1], 16) in range(0, 0x1FFFE, 2):
                stop["ramLong"] = dict(address=int(longword[1], 16), value=int(longword[2], 16))
            else:
                raise ValueError(f"Invalid Macintosh stop condition: {when}")
    return stop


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
