"""Publication checks: source fidelity and navigation are part of the contract."""

from html.parser import HTMLParser
from pathlib import Path
import re
import json
import tempfile
import unittest
import xml.etree.ElementTree as ET

from markdown import Markdown

from check import check_site
from diagrams import state_diagram
from rendering import CHAPTERS, REPOSITORY, ChapterRendering, chapter_link, github_slug
from machines import ALTAIR, ALTAIR_PANEL, APPLE2, BBC, C64, COCO, MAC128K, SPECTRUM, GAME_BOY, MACHINES, altair_stops, bbc_walkthrough, c64_disk, c64_tone, c64_walkthrough, game_boy_walkthrough, mac_file_traps, mac_lab_stops, mac_toolbox_traps, media_record, rom_container_record, spectrum_lab_stops
from lessons import BASIC_LESSONS
from lesson_rendering import basic_lesson_catalogue, lesson_markdown
from apple2_rom import APPLE2_ROM, rom_annotations, explorer_catalogue, dos_walkthroughs


class CpuBlocks(HTMLParser):
    def __init__(self, source, language="cpu"):
        super().__init__()
        self.language = language
        self.blocks, self.current = [], None
        self.feed(source)

    def handle_starttag(self, tag, attrs):
        if tag == "code" and dict(attrs).get("class") == f"language-{self.language}":
            self.current = []

    def handle_data(self, data):
        if self.current is not None:
            self.current.append(data)

    def handle_endtag(self, tag):
        if tag == "code" and self.current is not None:
            self.blocks.append("".join(self.current))
            self.current = None


class PublishingTests(unittest.TestCase):
    def test_file_manager_catalogue_resolves_parameter_blocks_and_async_words(self):
        source = MAC128K.read_text()
        traps = {trap["opcode"]: trap for trap in mac_file_traps(source)}
        self.assertEqual({word: trap["name"] for word, trap in traps.items()}, {
            0xA000: "_Open", 0xA001: "_Close", 0xA002: "_Read", 0xA402: "_Read (async)",
            0xA003: "_Write", 0xA403: "_Write (async)", 0xA008: "_Create", 0xA009: "_Delete",
            0xA00A: "_OpenRF", 0xA00B: "_Rename",
            0xA00F: "_MountVol", 0xA012: "_SetEOF", 0xA013: "_FlushVol", 0xA017: "_Eject",
        })
        for word in (0xA002, 0xA003):
            self.assertEqual(traps[word | 0x400]["inputs"], traps[word]["inputs"] + [
                dict(name="ioVRefNum", offset=22, size=2, representation="signed word"),
                dict(name="ioCompletion", offset=12, size=4, representation="code pointer"),
            ])
        self.assertEqual(traps[0xA003]["outputs"], traps[0xA403]["outputs"])
        self.assertEqual(traps[0xA00B]["inputs"], traps[0xA009]["inputs"] + [
            dict(name="ioNewName", offset=28, size=4, representation="string pointer")])
        for word, direction, expected in [
            (0xA000, "inputs", [(18, 4), (22, 2)]), (0xA000, "outputs", [(16, 2), (24, 2)]),
            (0xA002, "inputs", [(24, 2), (32, 4), (36, 4), (44, 2), (46, 4)]),
            (0xA002, "outputs", [(16, 2), (40, 4), (46, 4), (32, 4)]),
            (0xA012, "inputs", [(24, 2), (28, 4)]),
        ]:
            self.assertEqual([(field["offset"], field["size"]) for field in traps[word][direction]], expected)
        for field, invalid in [("$A003", "$A002"), ("$A002", "$A402"), ("$A002", "$A802"),
                               ("ioRefNum, ioMisc", "ioRefNum, ioMisc, ioNewName"),
                               ("+46 | signed offset", "+42 | signed offset"), ("+32 | buffer pointer", "+31 | buffer pointer"),
                               ("ioBuffer, ioReqCount", "ioBuffer, ioBuffer"), ("ioResult, ioActCount", "ioActCount"),
                               ("ioResult, ioActCount", "ioResult, typo")]:
            with self.subTest(field=field), self.assertRaises(ValueError):
                mac_file_traps(source.replace(field, invalid))

    def test_toolbox_catalogue_publishes_distinct_inline_words(self):
        source = MAC128K.read_text()
        traps = {trap["opcode"]: trap for trap in mac_toolbox_traps(source)}
        self.assertEqual(traps[0xA9C8], dict(name="_SysBeep", opcode=0xA9C8, arguments=[
            dict(name="duration", offset=0, size=2, representation="signed word in ticks")]))
        self.assertEqual(traps[0xA970], dict(name="_GetNextEvent", opcode=0xA970, arguments=[
            dict(name="eventMask", offset=4, size=2, representation="hex word"),
            dict(name="theEvent", offset=0, size=4, representation="address of EventRecord")],
            result=dict(representation="Boolean byte", offset=6, output="theEvent")))
        self.assertEqual(traps[0xA92C], dict(name="_FindWindow", opcode=0xA92C, arguments=[
            dict(name="thePoint", offset=4, size=4, representation="Point"),
            dict(name="theWindow", offset=0, size=4, representation="address of WindowPtr")],
            result=dict(representation="window part word", offset=8, output="theWindow",
                        parts={3: "inContent", 4: "inDrag", 6: "inGoAway"})))
        self.assertEqual(traps[0xA91E], dict(name="_TrackGoAway", opcode=0xA91E, arguments=[
            dict(name="theWindow", offset=4, size=4, representation="WindowPtr"),
            dict(name="thePoint", offset=0, size=4, representation="Point")],
            result=dict(representation="Boolean byte", offset=8)))
        self.assertEqual(traps[0xA92D]["arguments"], [
            dict(name="theWindow", offset=0, size=4, representation="WindowPtr")])
        self.assertEqual(traps[0xA925]["arguments"], [
            dict(name="theWindow", offset=8, size=4, representation="WindowPtr"),
            dict(name="startPt", offset=4, size=4, representation="Point"),
            dict(name="boundsRect", offset=0, size=4, representation="address of Rect")])
        self.assertEqual(traps[0xA91B]["arguments"], [
            dict(name="theWindow", offset=6, size=4, representation="WindowPtr"),
            dict(name="hGlobal", offset=4, size=2, representation="signed word"),
            dict(name="vGlobal", offset=2, size=2, representation="signed word"),
            dict(name="front", offset=0, size=2, representation="Boolean byte")])
        self.assertEqual(traps[0xA9A0], dict(name="_GetResource", opcode=0xA9A0, arguments=[
            dict(name="theType", offset=2, size=4, representation="resource type"),
            dict(name="theID", offset=0, size=2, representation="resource ID")],
            result=dict(representation="resource handle", offset=6)))
        for invalid in ("$AD70", "$A070", "$A9C8"):
            with self.subTest(word=invalid), self.assertRaises(ValueError):
                mac_toolbox_traps(source.replace("| `$A970` |", f"| `{invalid}` |"))
        for invalid in ("+1 | hex word", "+2 | hex word", "+4 | unknown"):
            with self.subTest(field=invalid), self.assertRaisesRegex(ValueError, "Toolbox argument"):
                mac_toolbox_traps(source.replace("+4 | hex word", invalid))
        for field, invalid in [("+4 | Point", "+6 | Point"), ("Boolean byte", "Boolean word"),
                               ("+2 | resource type", "+2 | Point"), ("+0 | resource ID", "+0 | hex word"),
                               ("resource handle | —", "resource handle | `theType`"),
                               ("| `theWindow` |\n", "| `thePoint` |\n"), ("| `theEvent` |\n", "| `missing` |\n"),
                               ("`inContent` | 3", "`inContent` | 6"), ("`inDrag`", "`inGoAway`")]:
            with self.subTest(field=field), self.assertRaises(ValueError):
                mac_toolbox_traps(source.replace(field, invalid))

    def test_quickdraw_text_sources_resolve_to_stack_slots(self):
        source = MAC128K.read_text()
        traps = {trap["opcode"]: trap for trap in mac_toolbox_traps(source)}
        styles = ["bold", "italic", "underline", "outline", "shadow", "condense", "extend"]
        self.assertEqual(traps[0xA884]["text"], dict(pointer=0, stackBytes=4, styles=styles))
        self.assertEqual(traps[0xA885]["text"], dict(pointer=4, stackBytes=8, styles=styles, range=dict(firstByte=2, byteCount=0)))
        for measure, draw, size in [(0xA88C, 0xA884, 4), (0xA886, 0xA885, 8)]:
            self.assertEqual(traps[measure]["arguments"], traps[draw]["arguments"])
            self.assertEqual(traps[measure]["text"], traps[draw]["text"])
            self.assertEqual(traps[measure]["result"], dict(representation="signed width in pixels", offset=size))
            self.assertNotIn("result", traps[draw])
        for invalid in ("Boolean byte", "window part word", "pixel count"):
            with self.assertRaises(ValueError):
                mac_toolbox_traps(source.replace("signed width in pixels", invalid))
        for field, invalid in [("`s` | 1 | length byte", "`missing` | 1 | length byte"),
                               ("`textBuf` | `firstByte`", "`byteCount` | `firstByte`"),
                               ("`firstByte` | `byteCount`", "`firstByte` | `firstByte`"),
                               ("`firstByte` | +2 | signed word", "`firstByte` | +2 | hex word"),
                               ("`textBuf` | +4", "`textBuf` | +6"),
                               ("`bold` | 0", "`bold` | 7"), ("`italic` | 1", "`italic` | 0")]:
            with self.subTest(field=field), self.assertRaises(ValueError):
                mac_toolbox_traps(source.replace(field, invalid))

    def test_quickdraw_rectangles_bind_to_their_own_bitmaps(self):
        source = MAC128K.read_text()
        traps = {trap["opcode"]: trap for trap in mac_toolbox_traps(source)}
        for opcode, role, pattern in [(0xA8A2, "Paint", "pnPat"), (0xA8A5, "Fill", "pat")]:
            self.assertEqual(traps[opcode]["arguments"][0]["drawing"],
                             dict(role=role, bitmap="portBits", pattern=pattern))
        copy = traps[0xA8EC]["arguments"]
        self.assertEqual([(arg["name"], arg["offset"], arg["size"]) for arg in copy], [
            ("srcBits", 18, 4), ("dstBits", 14, 4), ("srcRect", 10, 4), ("dstRect", 6, 4),
            ("mode", 4, 2), ("maskRgn", 0, 4)])
        self.assertEqual(copy[2]["drawing"], dict(role="Source", bitmap="srcBits", pattern=None))
        self.assertEqual(copy[3]["drawing"], dict(role="Destination", bitmap="dstBits", pattern=None))
        self.assertEqual([copy[4]["modes"][i] for i in range(8)],
                         ["srcCopy", "srcOr", "srcXor", "srcBic", "notSrcCopy", "notSrcOr", "notSrcXor", "notSrcBic"])
        for field, invalid in [("`srcXor` | 2", "`srcXor` | 1"), ("`srcRect` | `srcBits`", "`srcRect` | `mode`"),
                               ("Fill | `r`", "Fill | `pat`"), ("`portBits` | `pat`", "`portBits` | `missing`")]:
            with self.subTest(field=field), self.assertRaises(ValueError):
                mac_toolbox_traps(source.replace(field, invalid))

    def test_macintosh_walkthroughs_publish_application_and_row_conditions(self):
        chapter = MAC128K.read_text()
        stops = {stop["label"]: stop for stop in mac_lab_stops(chapter)}
        self.assertNotIn("application", stops["Post mouse event"])
        self.assertEqual(stops["Count the click"]["application"], "Finder")
        for label, space, pc, opcode, app in [
            ("Draw the welcome message", "rom", 0x400A24, [0xA8, 0x85], None),
            ("Paint the top of the desktop", "rom", 0x40BC76, [0xA8, 0xA2], "Finder"),
            ("Draw a menu title", "rom", 0x40C91C, [0xA8, 0x84], "Finder"),
            ("Draw an icon label", "rom", 0x40F7C8, [0xA8, 0x85], "Finder"),
            ("Read the external volume", "rom", 0x403A1E, [0x0C, 0x55, 0xD2, 0xD7], "Finder"),
            ("Receive the disk event", "ram", 0x006572, [0x2F, 0x2E, 0xFF, 0xFA], "Finder"),
            ("See both disks in Finder", "ram", 0x006576, [0x4E, 0xBA, 0x04, 0x4A], "Finder"),
            ("Ask Finder to eject", "ram", 0x00CF32, [0xA0, 0x17], "Finder"),
            ("Start the eject pulse", "rom", 0x4017B4, [0x4A, 0x28, 0x0E, 0x00], "Finder"),
            ("Release the disk", "rom", 0x4017C6, [0x4A, 0x28, 0x0C, 0x00], "Finder"),
            ("See the offline disk", "ram", 0x00656C, [0x4E, 0xBA, 0x77, 0x8E], "Finder"),
            ("Dim System Disk", "ram", 0x006562, [0x42, 0x67], "Finder"),
            ("Open the offline directory", "ram", 0x006564, [0x3F, 0x3C, 0xFF, 0xFF], "Finder"),
            ("Wait for System Disk", "ram", 0x001AAE, [0xA0, 0x31], "Finder"),
            ("Recognise System Disk", "ram", 0x001AC2, [0x0C, 0x40, 0xFF, 0x94], "Finder"),
            ("Wait for Write/Paint", "ram", 0x001AA8, [0x30, 0x3C, 0, 0x80], "Finder"),
            ("Resume Finder after the swap", "ram", 0x006568, [0x48, 0x6E, 0xFF, 0xF0], "Finder"),
            ("Read a memo fork", "ram", 0x005636, [0x66, 0x00, 0x00, 0x2E], "Finder"),
            ("Write a memo fork", "ram", 0x0056FE, [0xA0, 0x03], "Finder"),
            ("Finish the memo copy", "ram", 0x00539E, [0x42, 0x68, 0, 0x1C], "Finder"),
            ("Write the replacement memo", "rom", 0x40243C, [0x16, 0xB2, 0, 0], "Finder"),
            ("Halfway through writing block 221", "rom", 0x402440, [0x10, 0x19], "Finder"),
            ("Flush the memo volume", "ram", 0x00539C, [0xA0, 0x13], "Finder"),
            ("Halfway through writing the allocation map", "rom", 0x402440, [0x10, 0x19], "Finder"),
            ("Check the boot volume mount", "ram", 0x01016E, [0x66, 0, 1, 0xAA], None),
            ("Find the source memo", "ram", 0x00657C, [0x48, 0x6E, 0xFF, 0xF0], "Finder"),
            ("Hold both memo forks in RAM", "ram", 0x001AAC, [0x20, 0x4F], "Finder"),
            ("Flush System Disk on eject", "ram", 0x001BD8, [0x61, 0x72], "Finder"),
            ("See the memo after reboot", "ram", 0x00657A, [0x42, 0x67], "Finder"),
            ("Launch MacWrite", "ram", 0x00512C, [0xA9, 0xF2], "Finder"),
            ("MacWrite disk request", "ram", 0x001AA4, [0x9E, 0xFC, 0, 0x10], "MacWrite"),
            ("Check both memo forks", "rom", 0x40DEEA, [0xA0, 0x02], "MacWrite"),
            ("Read the copied memo", "ram", 0x00CACA, [0xA0, 0x02], "MacWrite"),
            ("Halfway through sector 450", "rom", 0x40224A, [0x10, 0xC2], "MacWrite"),
            ("Copy the memo header", "rom", 0x403454, [0x23, 0x20], "MacWrite"),
            ("Reuse sector 450", "rom", 0x404780, [0xA0, 0x2E], "MacWrite"),
            ("Write Note Pad page two", "ram", 0x0140E6, [0xA0, 0x03], "Finder"),
            ("Flush Note Pad", "ram", 0x0139CE, [0xA0, 0x13], "Finder"),
            ("Commit sector 430", "rom", 0x402504, [0x4A, 0x39, 0, 0xDF, 0xFD, 0xFF], "Finder"),
            ("Finish the Note Pad flush", "ram", 0x0139D0, [0x4E, 0x75], "Finder"),
            ("Commit the packed row", "rom", 0x402504, [0x4A, 0x39, 0, 0xDF, 0xFD, 0xFF], "MacPaint"),
            ("See the memo header", "ram", 0x00CACC, [0x1B, 0x5F, 0xFE, 0x28], "MacWrite"),
            ("Load PACK 7", "rom", 0x40DEEC, [0x60, 0x0A], "MacWrite"),
            ("MacWrite event loop", "ram", 0x00A12A, [0xA9, 0x70], "MacWrite"),
            ("Compare the menu bars", "ram", 0x00E2B0, [0x48, 0x6D, 0x01, 0x5A], "Finder"),
            ("Draw a window title", "ram", 0x0114B2, [0xA8, 0x84], "Finder"),
            ("Draw a window count", "ram", 0x009720, [0xA8, 0x84], "Finder"),
            ("Copy the icon bits", "ram", 0x00CD82, [0xA8, 0xEC], "Finder"),
            ("Read the close-box result", "ram", 0x0066EC, [0x10, 0x1F], "Finder"),
            ("Look up a startup resource", "ram", 0x01026E, [0xA9, 0xA0], None),
            ("Return from startup GetResource", "ram", 0x010270, [0x2E, 0x17], None),
            ("Look up Finder CODE 0", "rom", 0x404BB4, [0xA9, 0xA0], "Finder"),
            ("Return from Finder CODE lookup", "rom", 0x404BB6, [0x20, 0x5F], "Finder"),
            ("Push the Finder segment ID", "ram", 0x01A562, [0x3F, 0x3C, 0, 1], "Finder"),
            ("Jump into Finder CODE 1", "ram", 0x01A562, [0x4E, 0xF9, 0, 0, 0x4E, 0x48], "Finder"),
            ("Before moving the File menu", "rom", 0x403388, [0x08, 0x92, 0, 6], "Finder"),
            ("Redirect the File menu handle", "rom", 0x4033B4, [0x24, 0x89], "Finder"),
            ("Free the old File menu block", "rom", 0x4033BC, [0x70, 0], "Finder"),
            ("Inspect Finder's loaded segments", "ram", 0x00E2AE, [0xA9, 0x37], "Finder"),
            ("Before MacPaint purges its title", "ram", 0x00B09C, [0xA0, 0x2D], "MacPaint"),
        ]:
            stop = stops[label]
            self.assertEqual((stop["space"], stop["address"], stop["instruction"], stop.get("application")),
                             (space, pc, opcode, app))
        title = stops["Before MacPaint purges its title"]
        self.assertEqual(title["resource"], dict(file="MacPaint", type="STR ", id=2201, offset=0))
        self.assertEqual(title["ramLong"], dict(address=0x4DF4, value=0x6000C224))
        for label, resource_id, offset in [("Push the Finder segment ID", 0, 16), ("Jump into Finder CODE 1", 1, 4)]:
            self.assertEqual(stops[label]["resource"], dict(file="Finder", type="CODE", id=resource_id, offset=offset))
        for label, master in [("Before moving the File menu", 0x20005D24), ("Redirect the File menu handle", 0x20005D24),
                              ("Free the old File menu block", 0x20007A40)]:
            self.assertEqual(stops[label]["resource"], dict(file="Finder", type="MENU", id=2, offset=0))
            self.assertEqual(stops[label]["pointer"], dict(register="a2", address=0x4E10))
            self.assertEqual(stops[label]["ramLong"], dict(address=0x4E10, value=master))
        for label, pc, offset in [
            ("Read the F in File", 0x40633E, 0), ("Read the F metrics", 0x406372, 0xA54),
            ("Locate the F bitmap", 0x40637C, 0x89E), ("Read the first ink row", 0x406458, 0x1CC),
            ("Draw the F in File", 0x40645E, 0x1CC),
        ]:
            stop = stops[label]
            self.assertEqual((stop["address"], stop["application"]), (pc, "Finder"))
            self.assertEqual(stop["resource"], dict(file="System", type="FONT", id=12, offset=offset, glyph=0x46))
        geneva_s = dict(file="System", type="FONT", id=393, offset=0x759, glyph=0x53)
        chicago_s = dict(file="System", type="FONT", id=12, offset=0xA6F, glyph=0x53)
        geneva_2 = dict(file="System", type="FONT", id=393, offset=0x159, glyph=0x32)
        for label, pc, opcode, register, address, resource in [
            ("Measure the disk label", 0x40F6A2, [0xA8, 0x86], "a7", 0x0191D2, geneva_s),
            ("Centre the disk label", 0x40F664, [0x92, 0x40], "a7", 0x0191E8, geneva_s),
            ("Measure the window title", 0x40BD82, [0xA8, 0x8C], "a2", 0x019D92, chicago_s),
            ("Centre the window title", 0x011464, [0x96, 0x6B, 0, 0x8A], "a3", 0x019D08, chicago_s),
            ("Read the Geneva 2", 0x406478, [0x20, 0x14], "a4", 0x013156, geneva_2),
            ("Thicken the 2", 0x4064D2, [0x81, 0x98], "a0", 0x01966C, geneva_2),
            ("Draw the bold 2", 0x4075BA, [0x81, 0x55], "a5", 0x01B240, geneva_2),
        ]:
            stop = stops[label]
            self.assertEqual((stop["address"], stop["instruction"], stop["application"]), (pc, opcode, "Finder"))
            self.assertEqual(stop["pointer"], dict(register=register, address=address))
            self.assertEqual(stop["resource"], resource)
        with self.assertRaisesRegex(ValueError, "disk resource"):
            mac_lab_stops(chapter.replace("FONT 12 +$01CC", "CODE 12 +$01CC"))
        self.assertEqual(stops["Receive the close-box press"]["ramWord"], dict(address=0x19B66, value=1))
        self.assertEqual(stops["See the offline disk"]["ramWord"], dict(address=0x1BFBA, value=0x0071))
        self.assertEqual(stops["Wait for System Disk"]["pointer"], dict(register="a2", address=0x11BC))
        self.assertEqual(stops["Wait for Write/Paint"]["pointer"], dict(register="a2", address=0x1222))
        self.assertEqual(stops["Recognise System Disk"]["ramWord"], dict(address=0x1204, value=1))
        self.assertEqual(stops["Hold both memo forks in RAM"]["ramWord"], dict(address=0x151DE, value=719))
        self.assertEqual(stops["Flush System Disk on eject"]["ramWord"], dict(address=0x1204, value=1))
        self.assertEqual(stops["Check both memo forks"]["ramWord"], dict(address=0x10C6, value=8))
        self.assertEqual(stops["Reuse sector 450"]["ramWord"], dict(address=0x12F6, value=450))
        replacement = stops["Write the replacement memo"]
        self.assertEqual(replacement["ramLong"], dict(address=0x3D2, value=0x38400))
        self.assertEqual(replacement["ramWord"], dict(address=0x3BA, value=1))
        self.assertEqual(replacement["dataRegister"], dict(register="d4", value=0x102))
        tail = stops["Halfway through writing block 221"]
        self.assertEqual(tail["ramLong"], dict(address=0x3D2, value=454 * 512))
        self.assertEqual(tail["ramWord"], replacement["ramWord"])
        self.assertEqual(tail["dataRegister"], replacement["dataRegister"])
        flush = stops["Halfway through writing the allocation map"]
        self.assertEqual(flush["ramLong"], dict(address=0x3D2, value=2 * 512))
        self.assertEqual(flush["ramWord"], replacement["ramWord"])
        self.assertEqual(flush["dataRegister"], replacement["dataRegister"])
        self.assertEqual(stops["Commit sector 430"]["ramLong"], dict(address=0x3D2, value=0x35C00))
        self.assertEqual(stops["Commit sector 430"]["ramWord"], dict(address=0x122A, value=0x81AE))
        self.assertEqual(stops["Commit the packed row"]["ramLong"], dict(address=0x3D2, value=0x59C00))
        self.assertEqual(stops["Commit the packed row"]["ramWord"], dict(address=0x3CE, value=0x0200))
        with self.assertRaisesRegex(ValueError, "distinct"):
            mac_lab_stops(chapter.replace("RAM long $0003D2 = $00000400", "RAM long $0003D2 = $00038C00"))
        with self.assertRaisesRegex(ValueError, "distinct"):
            mac_lab_stops(chapter.replace("MacPaint, `RAM long $0003D2 = $00059C00", "Finder, `RAM long $0003D2 = $00035C00"))
        for label, pointer in [("Halfway through sector 450", 0x13F8), ("Copy the memo header", 0x130C)]:
            self.assertEqual(stops[label]["pointer"], dict(register="a0", address=pointer))
            self.assertEqual(stops[label]["ramLong"], dict(address=0x3D2, value=0x38400))
        for address in ("0003D1", "01FFFE", "020000"):
            with self.assertRaisesRegex(ValueError, "condition"):
                mac_lab_stops(chapter.replace("RAM long $0003D2", f"RAM long ${address}"))
        self.assertEqual(stops["Load PACK 7"]["ramWord"], dict(address=0x18844, value=0x9868))
        self.assertEqual(stops["Load PACK 7"]["resource"], dict(file="System", type="PACK", id=7, offset=0))
        self.assertEqual(stops["Halfway through the beep"]["dataRegister"], dict(register="d3", value=5))
        for address in ("019B67", "020000"):
            with self.assertRaisesRegex(ValueError, "condition"):
                mac_lab_stops(chapter.replace("RAM word $019B66", f"RAM word ${address}"))
        for ambiguous in ("3F 3C 00 01", "3F 3C"):
            with self.assertRaisesRegex(ValueError, "distinct"):
                mac_lab_stops(chapter.replace("| `4E F9 00 00 4E 48` |", f"| `{ambiguous}` |"))
        with self.assertRaisesRegex(ValueError, "disk resource"):
            mac_lab_stops(chapter.replace("Finder / `CODE 1 +$0004`", "Finder / `CODE 1 +oops`"))
        for label, space, pc, register, target in [
            ("Set the pencil bit", "rom", 0x406DAA, "a4", 0x01473E),
            ("Load the bitmap row", "ram", 0x00A9E0, "a0", 0x014736),
            ("Copy the row to the screen", "ram", 0x00A9E4, "a1", 0x01C30A),
            ("Pack row 184", "rom", 0x409D5C, "a1", 0x012F9A),
            ("Write the packed row", "ram", 0x00AD16, "a0", 0x011D46),
            ("Read the packed row", "ram", 0x005F4C, "a3", 0x00DC30),
            ("Unpack row 184", "rom", 0x409E14, "a0", 0x00DDA8),
        ]:
            stop = stops[label]
            self.assertEqual((stop["application"], stop["space"], stop["address"]), ("MacPaint", space, pc))
            self.assertEqual(stop["pointer"], {"register": register, "address": target})
        with self.assertRaisesRegex(ValueError, "condition"):
            mac_lab_stops(chapter.replace("MacPaint, `A4 =", "MacPaint, `A8 ="))
        with self.assertRaisesRegex(ValueError, "distinct"):
            mac_lab_stops(chapter.replace("| Set the pencil bit |", "| Count the click |"))

    def test_rom_walkthrough_owns_versioned_stops_and_uses_cpu_instruction_names(self):
        catalogue = explorer_catalogue()
        self.assertEqual(len(catalogue["instructions"]), 151 + 1)  # Documented forms and NMOS skip-byte.
        layouts = {opcode: {key: value for key, value in info.items() if key in ("name", "length", "controlFlow", "branchCondition")}
                   for opcode, info in catalogue["instructions"].items()}
        self.assertIn("D ← 0", catalogue["instructions"]["216"]["calculations"])
        self.assertEqual(catalogue["instructions"]["32"]["accesses"], ["fetch", "fetch", "write", "write", "fetch"])
        self.assertEqual(layouts["16"], {"name": "BPL relative", "length": 2, "controlFlow": "conditional",
                                                       "branchCondition": {"flag": "n", "set": False}})
        self.assertEqual(layouts["32"], {"name": "JSR absolute", "length": 3, "controlFlow": "unconditional"})
        self.assertEqual(layouts["0"], {"name": "BRK", "length": 2, "controlFlow": "unconditional"})
        brk = catalogue["instructions"]["0"]
        self.assertEqual(brk["accesses"], ["fetch", "fetch", "write", "write", "write", "read", "read"])
        self.assertIn("NMI edge at vector selection", "\n".join(brk["calculations"]))
        self.assertEqual(layouts["234"], {"name": "NOP", "length": 1, "controlFlow": "sequential"})
        source = APPLE2_ROM.read_text()
        self.assertEqual(chapter_link("../software/apple2p-rom.md#rom-walkthrough", APPLE2_ROM.parent.parent / "machines/apple2.md", "/demo/"),
                         "/demo/machines/apple-ii-plus/#rom-walkthrough")
        self.assertEqual(chapter_link("../../../docs/software/mystery-house.md#start-in-the-laboratory", APPLE2, "/demo/"),
                         "/demo/software/mystery-house/#start-in-the-laboratory")
        for broken in ["", source.replace(catalogue["sha256"], "0" * 64),
                       source.replace('"FC58"', '"FA62"'), source.replace('"FC58"', '"C058"'),
                       source.replace('"HOME"', '"RESET"')]:
            with self.assertRaises(ValueError):
                rom_annotations(broken, {"sha256": catalogue["sha256"]})

    def test_dos_walkthrough_stops_come_from_the_machine_chapter(self):
        source = APPLE2.read_text()
        complete, cut, binary, boot, demo, startup, relocation, rwts, hello = dos_walkthroughs(source)
        sector_reads = lambda tour: [(e["track"], e["sector"], e["buffer"]) for step in tour["steps"]
                                     if "track" in (e := step["expect"])]
        common = [(17, 12, 0xb4bb), (12, 6, 0x9700)]
        self.assertEqual(sector_reads(complete), [*common, (12, 5, 0x9600)])
        self.assertEqual(sector_reads(cut), common)
        for tour, pc, byte_address in [(complete, "D715", 0x0805), (cut, "D6DE", 0x0802)]:
            listing = tour["steps"][-1]
            self.assertEqual((listing["address"], listing["expect"]["address"]), (pc, byte_address))
            self.assertIn("queue LIST", listing["prepare"])
        handoff = binary["steps"][-1]
        self.assertEqual(binary["file"], dict(name="BEACON", type="B", address=0x6000, length=300))
        self.assertEqual(handoff["expect"], dict(jumpFrom=0xa394, indirect=0xaa72, target=0x6000))
        self.assertIn("queue BRUN BEACON", handoff["prepare"])
        request, store, last_bank, first_upper, last_upper, ram, integer, retry, rom, floating = boot["steps"]
        self.assertTrue(boot["fromPowerOn"])
        self.assertEqual(request["expect"], dict(dosCommand="BLOAD INTBASIC,A$D000"))
        self.assertEqual(store["expect"], dict(bank="bank2", address=0xd000, value=0xa9))
        self.assertEqual(last_bank["expect"], dict(bank="bank2", address=0xdfff, value=0xe0))
        self.assertEqual(first_upper["expect"], dict(bank="upper", address=0xe000, value=0x20))
        self.assertEqual(last_upper["expect"], dict(bank="upper", address=0xffff, value=0xfa))
        for step in (store, last_bank, first_upper, last_upper):
            self.assertEqual((step["address"], step["inspect"]), ("ACA5", step["expect"]["address"]))
        for step, pc, switch, value in [(ram, "A5BA", 0xc080, 0x20), (retry, "A5BA", 0xc080, 0x4c), (rom, "A5C2", 0xc081, 0x4c)]:
            self.assertEqual((step["address"], step["inspect"]), (pc, 0xe000))
            self.assertEqual(step["expect"], dict(kind="write", address=switch, value=value))
        self.assertIn("queue INT", ram["prepare"])
        self.assertIn("queue FP", retry["prepare"])
        for step in (integer, rom, floating):
            self.assertIn("without entering another command", step["prepare"])
        self.assertEqual(integer["expect"], floating["expect"])
        self.assertEqual((integer["space"], floating["space"]), ("lc-upper", "rom"))
        catalogue, token, screen, gr, first, mirror = demo["steps"]
        self.assertEqual(demo["file"], dict(name="COLOR DEMO", type="I", entry=0x11e51, length=1921))
        self.assertEqual(catalogue["expect"], dict(address=0xb50e, value=0x81, catalogueName="COLOR DEMO"))
        self.assertEqual(token["expect"], dict(kind="read", address=0x8e82, value=0x4e))
        self.assertEqual(screen["expect"], dict(page=1, textCell=[0, 0], before=0xc4, after=0xa0))
        self.assertEqual([s["address"] for s in demo["steps"]], ["ABB5", "E686", "FCA2", "E686", "F818", "F818"])
        self.assertEqual((token["space"], screen["space"]), ("lc-upper", "lc-upper"))
        self.assertIn("queue RUN COLOR DEMO", catalogue["prepare"])
        self.assertIn("without entering another command", token["prepare"])
        self.assertIn("WHICH WOULD YOU LIKE?", gr["prepare"])
        self.assertEqual(gr["expect"], dict(kind="read", address=0x92c4, value=0x4c))
        for step, point, address in [(first, [1, 3], 0x481), (mirror, [3, 1], 0x403)]:
            self.assertEqual(step["expect"], dict(page=1, loresPixel=point, before=0, after=1))
            self.assertEqual((step["inspect"], step["space"]), (address, "lc-upper"))
        self.assertTrue(startup["fromPowerOn"])
        self.assertEqual([(s["address"], s.get("space", "ram"), s["inspect"], s["expect"]) for s in startup["steps"]], [
            ("C600", "device", 0x0000, dict(jumpFrom=0xfad2, indirect=0, target=0xc600)),
            ("C6F8", "device", 0x0800, dict(firstSector=0, bootSectors=1, ramAt=0x0800, afterInstruction=0xc6f6)),
            ("0801", "ram", 0x0801, dict(jumpFrom=0xc6f8, target=0x0801)),
            ("C65C", "device", 0x0026, dict(jumpFrom=0x0836, indirect=0x003e, target=0xc65c,
                                           slotRead=dict(sectorId=12, buffer=0x3f00))),
            ("084A", "ram", 0x3600, dict(firstSector=0, bootSectors=10, ramAt=0x3600, afterInstruction=0x0848)),
            ("3700", "ram", 0x37e9, dict(jumpFrom=0x084a, indirect=0x08fd, target=0x3700)),
            ("37B5", "ram", 0x37e8, dict(requestAt=0x37e8, read=dict(track=2, sector=4, buffer=0x3500))),
            ("379C", "ram", 0x3500, dict(track=2, sector=4, buffer=0x3500)),
            ("3741", "ram", 0x1b00, dict(firstSector=10, bootSectors=27, ramAt=0x1b00, afterInstruction=0x373e)),
        ])
        self.assertTrue(relocation["fromPowerOn"])
        self.assertEqual([(s["address"], s["inspect"], s["expect"]) for s in relocation["steps"]], [
            ("1B03", 0x1d84, dict(jumpFrom=0x3747, target=0x1b03)),
            ("1BDC", 0x1d84, dict(kind="write", address=0x1d86, value=0xb7)),
            ("9D84", 0xb7e9, dict(jumpFrom=0x1e54, target=0x9d84)),
        ])
        self.assertTrue(all(s["limit"] >= 11_791_878 for s in relocation["steps"]))
        self.assertTrue(rwts["fromPowerOn"])
        self.assertEqual([(s["address"], s["inspect"], s["expect"]) for s in rwts["steps"]], [
            ("9E2A", 0x03d9, dict(kind="read", address=0x9e5c, value=0xb7)),
            ("9E2D", 0x03d9, dict(kind="write", address=0x03d9, value=0x4c)),
            ("B7B5", 0xb7e8, dict(call=dict(source=0xb090, target=0xb7b5), requestAt=0xb7e8, read=dict(track=17, sector=0, buffer=0xb3bb))),
            ("03D9", 0x0380, dict(call=dict(source=0x0304, target=0x03d9), requestAt=0x0380, read=dict(track=18, sector=6, buffer=0x2100))),
            ("B7B5", 0x03d9, dict(jumpFrom=0x03d9, target=0xb7b5)),
            ("0307", 0x2100, dict(track=18, sector=6, buffer=0x2100)),
        ])
        self.assertTrue(all(s["limit"] >= 11_805_069 for s in rwts["steps"][:3]))
        self.assertIn("CALL -151\n300:A9 03 A0 80 20 D9 03 60", rwts["steps"][3]["prepare"])
        self.assertIn("without entering another command", rwts["steps"][4]["prepare"])
        self.assertTrue(hello["fromPowerOn"])
        self.assertEqual([(s["address"], s["inspect"], s["expect"]) for s in hello["steps"]], [
            ("9E4D", 0xaa75, dict(kind="write", address=0xaa5f, value=6)),
            ("ABB5", 0xb4c6, dict(address=0xb4c8, value=0x82, catalogueName="HELLO")),
            ("00BA", 0x0801, dict(kind="read", address=0x0805, value=0xb2)),
        ])
        self.assertTrue(all(s["limit"] >= 15_249_533 for s in hello["steps"]))
        for old, new in [("write upper RAM $E000", "write upper RAM $DFFF"), ("write bank 2 $DFFF", "write bank 2 $E000"),
                         ("S0–S9 in RAM", "S0–S16 in RAM"), ("in RAM at $3600", "in RAM at $BF00"),
                         ("T0 S10–T2 S4", "T2 S10–T2 S4"), ("T0 S10–T2 S4", "T0 S10–T35 S4"),
                         ("ID 12 into", "ID 16 into")]:
            with self.assertRaisesRegex(ValueError, "Invalid observation"):
                dos_walkthroughs(source.replace(old, new))
        with self.assertRaisesRegex(ValueError, "outside the slot 6 ROM"):
            dos_walkthroughs(source.replace("$C600 in slot 6", "$C700 in slot 6"))
        with self.assertRaisesRegex(ValueError, "Invalid observation"):
            dos_walkthroughs(source.replace("JMP $0801 at", "JMP $0800 at"))
        with self.assertRaisesRegex(ValueError, "Invalid observation"):
            dos_walkthroughs(source.replace("T12 S5 →", "T12 S16 →"))

    def test_rom_details_notes_and_walkthroughs_have_checked_cross_references(self):
        record = json.loads(re.search(r"```json\n(.*?)\n```", APPLE2_ROM.read_text(), re.S)[1])
        firmware = {"sha256": record["sha256"]}
        self.assertEqual([tour["id"] for tour in rom_annotations(APPLE2_ROM.read_text(), firmware)["walkthroughs"]],
                         ["echo", "carriage-return", "scroll", "cursor-edit", "output-hook"])
        self.assertEqual(sum("details" in routine for routine in record["routines"]), 4)
        changes = [
            ("routines", lambda value: value[2]["details"].update(workspace=["KBD"])),
            ("routines", lambda value: value[2]["details"].update(related=["Missing"])),
            ("routines", lambda value: value[2]["details"].update(inputs="")),
            ("notes", lambda value: value.append(value[0])),
            ("notes", lambda value: value[0].update(address="C000")),
            ("notes", lambda value: value[0].update(bytes="6c 36 00")),
            ("notes", lambda value: value[0].update(bytes="6C 36 00 00")),
            ("notes", lambda value: value[0].update(text="")),
            ("walkthroughs", lambda value: value.append(value[0])),
            ("walkthroughs", lambda value: value[0].update(steps=[])),
            ("walkthroughs", lambda value: value[0]["steps"][0].update(address="C000")),
            ("walkthroughs", lambda value: value[0]["steps"][0].update(address="FA61")),
            ("walkthroughs", lambda value: value[0]["steps"][0].update(routine="Missing")),
            ("walkthroughs", lambda value: value[0]["steps"][0].update(prepare="")),
        ]
        for field, change in changes:
            broken = json.loads(json.dumps(record))
            change(broken[field])
            with self.subTest(field=field, value=broken[field]), self.assertRaises(ValueError):
                rom_annotations("```json\n" + json.dumps(broken) + "\n```", firmware)

    def test_basic_lessons_publish_the_same_inputs_as_the_checked_transcripts(self):
        for slug, chapter in basic_lesson_catalogue().items():
            with self.subTest(lesson=slug):
                source = BASIC_LESSONS / f"{slug}.md"
                output = lesson_markdown(source, "/demo/", chapter["sessions"]).convert(chapter["body"])
                inputs = [line for block in CpuBlocks(output, "basic").blocks for line in block.split("\n")]
                self.assertEqual(inputs, [turn["input"] for session in chapter["sessions"] for turn in session])
                self.assertNotIn("<!-- basic-session:", output)
        self.assertEqual(chapter_link("your-first-basic-program.md", BASIC_LESSONS / "a-program-that-asks-a-question.md", "/demo/"),
                         "/demo/learn/your-first-basic-program/")

    def test_rom_regions_bound_reference_lookup_without_inventing_routine_ranges(self):
        source = APPLE2_ROM.read_text()
        record = json.loads(re.search(r"```json\n(.*?)\n```", source, re.S)[1])
        firmware = {"sha256": record["sha256"]}
        self.assertEqual(rom_annotations(source, firmware)["regions"][-1],
                         {"start": "F800", "end": "FFFF", "name": "Monitor ROM"})
        for regions in [[], None, [{"start": "C000", "end": "FFFF", "name": "Devices"}],
                        [{"start": "FFFF", "end": "F800", "name": "Backwards"}],
                        [{"start": "D000", "end": "F800", "name": "First"}, {"start": "F800", "end": "FFFF", "name": "Overlap"}],
                        [{"start": "D000", "end": "F7FF", "name": "Entries outside region"}],
                        [{"start": "D000", "end": "FFFF", "name": ""}]]:
            with self.subTest(regions=regions), self.assertRaises(ValueError):
                rom_annotations("```json\n" + json.dumps({**record, "regions": regions}) + "\n```", firmware)

    def test_address_labels_keep_workspace_hardware_and_rom_scopes_distinct(self):
        record = json.loads(re.search(r"```json\n(.*?)\n```", APPLE2_ROM.read_text(), re.S)[1])
        firmware = {"sha256": record["sha256"]}
        labels = {label["name"]: label for label in record["labels"]}
        self.assertEqual(labels["KBD"]["address"], "C000")
        self.assertEqual(labels["INVFLG"]["address"], "0032")
        self.assertEqual(labels["FMT1"]["scope"], "rom")
        self.assertEqual(labels["BASL"]["bytes"], 2)
        invalid = [None, {}, [labels["KBD"], labels["KBD"]],
                   [{**labels["BASL"], "bytes": 3}],
                   [{**labels["BASL"], "bytes": True}],
                   [{**labels["BASL"], "bytes": 2.0}],
                   [{**labels["BASL"], "address": "BFFF"}],
                   [{**labels["KBD"], "bytes": 2}],
                   [{**labels["KBD"], "scope": "workspace"}],
                   [{**labels["INVFLG"], "scope": "rom"}],
                   [{**labels["FMT1"], "scope": "hardware"}],
                   [{**labels["KBD"], "scope": "device"}],
                   [{**labels["KBD"], "address": "c000"}],
                   [{**labels["KBD"], "name": "HOME"}],
                   [{**labels["KBD"], "description": ""}],
                   [{**labels["FMT1"], "address": "FC58"}]]
        for labels in invalid:
            with self.subTest(labels=labels), self.assertRaises(ValueError):
                rom_annotations("```json\n" + json.dumps({**record, "labels": labels}) + "\n```", firmware)

    def test_basic_replies_are_preserved_and_escaped_with_their_input(self):
        turns = [[{"input": 'PRINT "<script>&"', "output": "<script>&\n\nOK"}]]
        output = lesson_markdown(BASIC_LESSONS / "your-first-basic-program.md", "/", turns).convert("<!-- basic-session:0 -->")
        self.assertNotIn("<script>", output)
        self.assertEqual(CpuBlocks(output, "basic").blocks, ['PRINT "<script>&"'])
        self.assertIn("&lt;script&gt;&amp;\n\nOK</pre>", output)
        self.assertIn("Type, then Enter", output)
        self.assertIn("BASIC replies", output)

    def test_machine_guide_preserves_fences_and_owns_browser_media_identity(self):
        source = ALTAIR.read_text()
        markdown = Markdown(extensions=["fenced_code", ChapterRendering(ALTAIR, "/demo/", lambda *_: "")])
        output = markdown.convert(source)
        self.assertEqual(CpuBlocks(output, "machine").blocks, re.findall(r"^```machine\n(.*?)^```$", source, re.M | re.S))
        self.assertEqual(chapter_link("altair-basic.md#media-and-host-delivery", ALTAIR, "/demo/"),
                         f"/demo/{MACHINES[ALTAIR]}#media-and-host-delivery")
        self.assertEqual(media_record(source)["bytes"], 4352)
        for invalid in ("", source + '\n```json\n{}\n```', '```json\n{"bytes": -1, "sha256": "bad"}\n```'):
            with self.assertRaises(ValueError):
                media_record(invalid)

    def test_altair_front_panel_uses_the_chapter_stops_and_keeps_the_basic_guide(self):
        source = ALTAIR_PANEL.read_text()
        markdown = Markdown(extensions=["fenced_code", ChapterRendering(ALTAIR_PANEL, "/demo/", lambda *_: "")])
        output = markdown.convert(source)
        self.assertEqual(CpuBlocks(output, "machine").blocks, re.findall(r"^```machine\n(.*?)^```$", source, re.M | re.S))
        self.assertIn(f'href="/demo/{MACHINES[ALTAIR]}"', output)
        self.assertEqual([(stop["pc"], stop["register"], stop["value"]) for stop in altair_stops(source)],
                         [(8, "d", 0x80), (8, "d", 1), (10, "a", 1), (11, "a", 0)])
        with self.assertRaises(ValueError):
            altair_stops(source.replace("| D=80 |", "| D=100 |"))
        with self.assertRaises(ValueError):
            altair_stops(source.replace("Next light", "First output"))

    def test_apple2_guide_publishes_machine_fences_and_container_identity(self):
        source = APPLE2.read_text()
        markdown = Markdown(extensions=["fenced_code", ChapterRendering(APPLE2, "/demo/", lambda *_: "")])
        output = markdown.convert(source)
        self.assertIn('<span class="m">1.023</span> <span class="kt">MHz</span>', output)
        self.assertEqual(CpuBlocks(output, "machine").blocks, re.findall(r"^```machine\n(.*?)^```$", source, re.M | re.S))
        self.assertEqual(chapter_link("apple2.md#using-the-browser-machine", APPLE2, "/demo/"),
                         f"/demo/{MACHINES[APPLE2]}#using-the-browser-machine")
        self.assertEqual(rom_container_record(source)["offset"], 8192)
        for offset in (-1, 20480, True, 1.5):
            with self.assertRaises(ValueError):
                rom_container_record(source.replace('"offset": 8192', f'"offset": {json.dumps(offset)}'))
        self.assertEqual(rom_container_record(source)["bootstrap"]["offset"], 1536)
        self.assertEqual(rom_container_record(source)["disk"]["bytes"], 143360)
        for old, new in [('"offset": 1536', '"offset": 20400'), ('"bytes": 256', '"bytes": 255'),
                         ('"bytes": 143360', '"bytes": 8192')]:
            with self.assertRaises(ValueError):
                rom_container_record(source.replace(old, new))

    def test_coco_guide_preserves_machine_definitions_and_local_navigation(self):
        source = COCO.read_text()
        markdown = Markdown(extensions=["fenced_code", ChapterRendering(COCO, "/demo/", lambda *_: "")])
        output = markdown.convert(source)
        self.assertEqual(CpuBlocks(output, "machine").blocks, re.findall(r"^```machine\n(.*?)^```$", source, re.M | re.S))
        self.assertEqual(chapter_link("coco.md#using-the-laboratory", COCO, "/demo/"),
                         f"/demo/{MACHINES[COCO]}#using-the-laboratory")
        self.assertIn("5375b1caef9df815b781d9cd6df81ecdaddd2642b06a01adac521e40f1329751", output)

    def test_game_boy_walkthrough_uses_vblank_and_actual_bus_bytes(self):
        source = GAME_BOY.read_text()
        guide = game_boy_walkthrough(source)
        self.assertEqual(guide["digest"], "0d6535aef23969c7e5af2b077acaddb4a445b3d0df7bf34c8acef07b51b015c3")
        self.assertEqual([(p["start"], p["end"]) for p in guide["prepare"]], [(520, 523), (550, 553), (580, 583)])
        self.assertEqual(guide["move"], {"button": "Left", "start": 600, "end": 602})
        self.assertEqual((guide["link"]["pause"], guide["link"]["end"]), (640, 750))
        self.assertEqual(guide["link"]["inputs"][-3], {"frame": 740, "first": "Left", "second": "Right"})
        trade = guide["trade"]
        self.assertEqual(trade["digest"], "5ca7ba01642a3b27b0cc0b5349b52792795b62d3ed977e98a09390659af96b7b")
        self.assertEqual([stop["frame"] for stop in trade["stops"]], [1050, 1991, 2636, 4043, 5753])
        self.assertEqual(trade["party"], dict(ram=0xD163, save=0x2F2C, size=404, species=8, level=41, trainer=20))
        self.assertEqual(len(trade["inputs"]), 70)
        self.assertEqual(trade["inputs"][22:24], [
            {"frame": 1075, "first": "A", "second": None}, {"frame": 1082, "first": None, "second": None}])
        self.assertEqual([(stop["frame"], stop["pc"], stop["kind"], stop["address"], stop["value"])
                          for stop in guide["stops"]],
                         [(600, 0x29AA, "read", 0xFF00, 0xED), (600, 0x2B4B, "write", 0xC011, 0x28),
                          (601, 0xFFB8, "write", 0xFF46, 0xC0)])
        for old, new in [("`$2F2C` | 404", "`$7FFF` | 404"), ("Exchange parties | 1991", "Exchange parties | 1791"),
                         ("1100 | — | A", "1077 | — | A"), ("1741 | Right | Left", "1741 | — | —"),
                         ("640 | — | —", "640 | Start | —"), ("740 | Left", "600 | Left"),
                         ("Half a byte |", "— |"), ("Left | 600 | 602", "Left | 600 | 600"), ("Start | 550", "Start | 522"),
                         ("Update sprite X |", "Read Left |"), ("DMA | 601", "DMA | 602"),
                         ("Read `$FF00` | `$ED`", "Read `$FF00` | `$0ED`")]:
            with self.assertRaises(ValueError):
                game_boy_walkthrough(source.replace(old, new))
        self.assertEqual(chapter_link("game-boy.md#using-the-laboratory", GAME_BOY, "/demo/"),
                         f"/demo/{MACHINES[GAME_BOY]}#using-the-laboratory")

    def test_c64_walkthrough_distinguishes_rom_accesses_from_raster_waits(self):
        source = C64.read_text()
        drive = c64_disk(source)
        self.assertEqual((drive["write"]["label"], drive["write"]["track"], drive["write"]["sector"],
                          drive["write"]["bits"]), ("Writing ANSWER", 17, 0, 1320))
        disk = drive["stops"]
        self.assertEqual([(s["label"], s["pc"], s["kind"], s["address"], s["value"], s["line"]) for s in disk], [
            ("Directory listed", 0xE5CD, "execute", 0x00C6, 0, 300),
            ("Half of ANSWER", 0xF51C, "write", 0x0806, 0x20, None),
            ("ANSWER ran", 0xE5CD, "execute", 0x05E2, 0x32, 300),
            ("SAVE returned", 0xE5CD, "execute", 0x00C6, 0, 300),
        ])
        guide = c64_walkthrough(source)
        self.assertEqual([s["label"] for s in guide],
                         ["BASIC prompt", "Scan P", "Queue P", "Print 4", "Wait for input", "See 42"])
        self.assertEqual([(s["pc"], s["kind"], s["address"], s["value"], s["line"]) for s in guide], [
            (0xE5CD, "execute", 0x04C8, 0x12, 272), (0xEAAB, "read", 0xDC01, 0xFD, None),
            (0xEB3C, "write", 0x0277, 0x50, None), (0xEA1E, "write", 0x0519, 0x34, None),
            (0xE5CD, "execute", 0x051A, 0x32, None), (0xE5CD, "execute", 0x0519, 0x34, 300),
        ])
        for old, new in [("R DC01", "Q DC01"), ("| 300 |", "| 312 |"),
                         ("| Scan P |", "| Queue P |"), ("EA1E | W", "8A1E | W")]:
            with self.assertRaises(ValueError):
                c64_walkthrough(source.replace(old, new))

    def test_c64_fast_loader(self):
        source = C64.read_text()
        loader = c64_walkthrough(source, "loader")
        ordinary = c64_walkthrough(source, "ordinary")
        self.assertEqual([s["kind"] for s in ordinary], ["execute", "file", "drive", "iec", "write"])
        self.assertEqual(ordinary[0]["keys"], "N")
        self.assertEqual(ordinary[-1]["address"], loader[-1]["address"])
        self.assertEqual(ordinary[-1]["value"], loader[-1]["value"])
        self.assertEqual([s["keys"] for s in loader if "keys" in s], ["Y"])
        self.assertEqual([s["value"] for s in loader if s.get("accumulator")], [0x85, 0xF0, 0xFB])
        self.assertEqual([(point["pc"], point["address"], point["value"]) for point in
                          (s["condition"] for s in loader if s["kind"] == "drive")],
                         [(0x03B2, 0x03B2, 0x20), (0x030A, 0x1C01, 0xAE), (0x030D, 0x060B, 0xF5),
                          (0xF879, 0x52, 0xFB), (0xF915, 0x0607, 0xFB), (0xF5EC, 0x0607, 0xFB),
                          (0x034D, 0x0607, 0xFB), (0x0396, 0x1800, 15), (0x039C, 0x1800, 14),
                          (0x03A2, 0x1800, 11), (0x03A8, 0x1800, 6)])
        events = [s["condition"] for s in loader if s["kind"] == "track"]
        self.assertTrue(all((e["track"], e["sector"]) == (17, 5) for e in events))
        self.assertEqual([(e["kind"], e.get("field"), e.get("offset")) for e in events],
                         [("sync", "header", None), ("sync", "data", None), ("ready", "data", 10),
                          ("ready", "data", 11), ("decoded", None, None)])
        self.assertEqual((loader[-1]["pc"], loader[-1]["address"], loader[-1]["value"]), (0x057F, 0xC803, 0xFB))
        for old, new in [("1541:03B2", "1541:03B2F"), ("A | FB", "S | FB"), ("1541:0396", "1542:0396"),
                         ("GCR:17/5", "GCR:17/21"), ("Data | +000B", "Data | +0145"), ("Header | SYNC", "Header | Decoded")]:
            with self.assertRaises(ValueError):
                c64_walkthrough(source.replace(old, new), "loader")

    def test_c64_flight_walkthrough(self):
        source = C64.read_text()
        flight = c64_walkthrough(source, "flight")
        self.assertTrue(all(stop["ram"] for stop in flight))
        self.assertEqual([stop["input"] for stop in flight if stop["input"]],
                         ["Delete", "K", "Home", "F1", "Idle", "Left + Fire"])
        stops = {stop["label"]: stop for stop in flight}
        self.assertEqual(stops["Flight controls"]["pc"], 0x8D6A)
        self.assertEqual(stops["Draw laser"]["address"], 0x4E4C)
        self.assertEqual(stops["Laser pulse"]["value"], 0x41)
        self.assertEqual(stops["Move a star"]["pc"], 0x2972)
        for option in ("Left", "—"):
            with self.assertRaises(ValueError):
                c64_walkthrough(source.replace("| Idle |", f"| {option} |"), "flight")

    def test_c64_ultima_walkthrough(self):
        source = C64.read_text()
        begin = c64_walkthrough(source, "begin")
        turn = c64_walkthrough(source, "turn")
        party = c64_walkthrough(source, "party")
        journey = c64_walkthrough(source, "journey")
        self.assertEqual(begin[1]["disk"], dict(first="SAVE GAME EDITOR", writable=True))
        self.assertTrue(begin[1]["poll"])
        self.assertFalse(journey[1]["disk"]["writable"])
        self.assertEqual(journey[0]["keys"], "J")
        for scan in (begin[-1], journey[-1]):
            self.assertEqual((scan["keys"], scan["seconds"], scan["pc"]), (" ", 60, 0x408F))
        self.assertEqual([(s["address"], s["value"]) for s in turn if s["pc"] == 0x70EB],
                         [(0x45, 1), (0x45, 2)])
        self.assertEqual(next(s for s in turn if s["pc"] == 0x8A36)["actions"], ["JOIN\n"])
        self.assertEqual([(s["track"], s["sector"], s["bits"], s["returnPc"]) for s in party if s["kind"] == "record"],
                         [(19, 5, 1320, 0x408F), (19, 0, 1320, 0x408F)])
        for old, new in [("X 0045", "W 0045"), ("JOIN Return", "JOIN Enter"), ("RAM:70EB", "KERNAL:E000")]:
            with self.assertRaises(ValueError):
                c64_walkthrough(source.replace(old, new), "turn")

    def test_c64_ultima_v_hardware_stops(self):
        source = C64.read_text()
        directory, one, quick, south, idle, move, save = c64_walkthrough(source, "destiny")
        self.assertTrue(directory["boot"])
        self.assertEqual(directory["condition"], dict(track=18, sector=1, kind="decoded"))
        self.assertEqual((one["pc"], one["keys"]), (0x20C6, "1"))
        self.assertEqual((quick["pc"], quick["input"], quick["address"], quick["value"]), (0x2109, "J", 0xC5, 0x22))
        self.assertEqual((south["kind"], south["keys"], idle["kind"]), ("sid", "/", "sid"))
        self.assertNotIn("keys", idle)
        self.assertEqual((move["kind"], move["pc"], move["address"], move["value"]), ("write", 0x8558, 3, 16))
        self.assertEqual((save["kind"], save["track"], save["sector"], save["bits"], save["keys"]),
                         ("record", 17, 2, 1320, " "))
        for old, new in [("17/2 | 1320 | Space", "17/2 | 0 | Space"), ("SID | Write | — | /", "SID | Write | — | X"),
                         ("GCR:18/1 | Sector | Decoded | Boot disk", "GCR:18/19 | Sector | Decoded | Boot disk")]:
            with self.assertRaises(ValueError):
                c64_walkthrough(source.replace(old, new), "destiny")

    def test_c64_commander_walkthrough(self):
        source = C64.read_text()
        save = c64_walkthrough(source, "save")
        load = c64_walkthrough(source, "reload")
        self.assertEqual([s["keys"] for s in save if "keys" in s], ["1", "1\n", "X", "@", "3", "2", "VIC\n"])
        self.assertEqual([s["keys"] for s in load if "keys" in s], ["Y", "3", "1", "VIC\n", " ", "9"])
        self.assertEqual([(s["track"], s["sector"], s["bits"], s["returnPc"]) for s in save if s["kind"] == "record"],
                         [(18, 1, 1320, 0x8B86), (17, 0, 1320, 0x8B86), (18, 1, 1320, 0x8B86), (18, 0, 1320, 0x8B86)])
        stops = {s["label"]: s for s in save + load}
        self.assertTrue(stops["Blank disk ready"]["blank"])
        self.assertTrue(stops["Blank disk ready"]["poll"])
        self.assertEqual(stops["VIC disk ready"]["file"], "VIC")
        food = [s for s in load if s["kind"] in ("file", "iec")]
        self.assertEqual([s["condition"] for s in food], [
            dict(direction="read", name="VIC", offset=25),
            dict(direction="receive", name="VIC", offset=25, kind="bit", bits=4),
            dict(direction="receive", name="VIC", offset=25, kind="byte", value=1),
        ])
        self.assertEqual(stops["Copy the food"]["address"], 0x25CA)
        for old, new in [("4 bits", "9 bits"), ("Read VIC +0019", "Receive VIC +0019"),
                         ("Receive VIC +0019", "Receive VIC +00ZZ"), ("IEC | Receive", "IEC | Read")]:
            with self.assertRaises(ValueError):
                c64_walkthrough(source.replace(old, new), "reload")
        self.assertFalse(stops["Read the cargo"]["ram"])
        self.assertEqual(stops["Read the cargo"]["address"], 0xCF17)
        self.assertTrue(stops["Restore the hold"]["ram"])
        for old, new in [("1541 | 17/0", "1541 | 17/21"), ("RAM:8B86", "KERNAL:8B86"),
                         ("RAM:8B86 | X", "RAM:8B86 | W"), ("VIC Return", "VIC Enter"),
                         ("| Close the file |", "| Open the file |")]:
            with self.assertRaises(ValueError):
                c64_walkthrough(source.replace(old, new), "save")

    def test_c64_sound_walkthrough(self):
        tone = c64_tone(C64.read_text())
        self.assertEqual(tone["text"].splitlines(), ["POKE 54296,15:POKE 54287,32:POKE 54292,248:POKE 54290,33","PRINT PEEK(54299),PEEK(54300)","POKE 54290,32"])
        self.assertEqual([(stop["pc"], stop["kind"], stop["address"], stop["value"]) for stop in tone["stops"]], [
            (0xB82A, "write", 0xD412, 0x21), (0xB818, "read", 0xD41B, 0xCA), (0xB818, "read", 0xD41C, 255),
            (0xB82A, "write", 0xD412, 0x20), (0xE5CD, "execute", 0xD41C, 0),
        ])

    def test_bbc_walkthrough_follows_a_token_through_the_serial_port(self):
        source = BBC.read_text()
        guide = bbc_walkthrough(source)
        stops = {stop["label"]: stop for stop in guide["stops"]}
        self.assertEqual(len(guide["font"]), 64)
        self.assertEqual(stops["Recording prompt"]["earliest"], 14_080_000)
        self.assertEqual(stops["Read catalogue"]["bank"], "DFS")
        self.assertEqual(stops["Half a sector"]["address"], 0x0e7f)
        self.assertEqual(stops["Enter docked code"]["kind"], "execute")
        launch, trade = stops["Docked at Lave"]["actions"]
        self.assertEqual(launch["strokes"], [dict(key="F0", down=30_400_000, up=30_800_000)])
        self.assertEqual([s["key"] for s in trade["strokes"]], ["F1", "K1", "RETURN", "F8"])
        self.assertEqual(stops["Flight"]["actions"][0]["strokes"], [dict(key="A", down=46_800_000, up=47_400_000)])
        self.assertEqual(stops["After purchase"]["actions"][0]["target"], "Write catalogue")
        self.assertEqual(stops["Half written"]["pc"], 0x0d1a)
        self.assertEqual(stops["Read BEEB"]["address"], 0x0bff)
        self.assertEqual(stops["Check commander"]["pc"], 0x38cc)
        self.assertEqual(stops["Saved title"]["actions"][0]["strokes"][-1]["up"], 30_240_000)
        self.assertEqual(stops["Laser on screen"]["earliest"], 47_058_000)
        self.assertEqual(stops["Light the laser"]["address"], 0x7727)
        self.assertEqual(stops["Tokenise PRINT"]["bank"], "BASIC")
        self.assertEqual([(stop["pc"], stop["kind"], stop["address"], stop["value"])
                          for stop in guide["stops"] if stop["command"] == "HOBBIT"],
                         [(0x0737, "write", 0x35c8, 4), (0x0709, "write", 0x00c8, 4),
                          (0x0706, "write", 0x35c8, 4)])
        self.assertEqual([(stop["pc"], stop["kind"], stop["address"])
                          for stop in guide["stops"] if stop["value"] == 0xf1],
                         [(0xbd0a, "write", 0x1905), (0xf5a5, "write", 0xfe09),
                          (0xf5a9, "read", 0xfe09), (0xf5fe, "write", 0x1905)])
        for old, new in (("R FE4F", "X FE4F"), ("X 11E6", "X 11E7"), ("A 4680–4740", "A 4681–4740"),
                         ("N 2600–2640", "N 2600–2600"), ("E 3902", "E 3880"), ("| Buy food | Food aboard", "| Buy food | Missing"), ("BASIC:BD0A", "BD0A"), ("Send PRINT |", "Scan P |"),
                         (" after 14080000", ""), ("| LOAD | Read block", "| RUN | Read block")):
            with self.subTest(old=old), self.assertRaises(ValueError):
                bbc_walkthrough(source.replace(old, new))
        self.assertEqual(chapter_link("bbc-micro.md#using-the-laboratory", BBC, "/demo/"),
                         f"/demo/{MACHINES[BBC]}#using-the-laboratory")

    def test_spectrum_stops_distinguish_port_memory_and_register_values(self):
        source = SPECTRUM.read_text()
        stops = spectrum_lab_stops(source, "PRINT")
        self.assertEqual([(stop["pc"], stop["kind"], stop.get("address"), stop.get("value"))
                          for stop in stops if stop["kind"] in ("in", "a")],
                         [(0x0296, "in", 0xDFFE, 0xBE), (0x0296, "in", 0x7FFE, 0xAD), (0x09F4, "a", None, 0x34)])
        self.assertEqual([stop["address"] for stop in stops if stop["kind"] == "write"][-2:], [0x4100, 0x5800])
        for old, new in [("IN `$DFFE`", "IN `$DFFF`"), ("Write `$5800`", "Write `$3800`"),
                         ("Read `$5C08`", "Read"), ("| Scan P |", "| Decode PRINT |"), ("| A | `$34`", "| A | —")]:
            with self.assertRaises(ValueError):
                spectrum_lab_stops(source.replace(old, new), "PRINT")
        poke, = spectrum_lab_stops(source, "POKE")
        self.assertEqual((poke["pc"], poke["kind"], poke["address"], poke["value"]), (0x1E83, "write", 22956, 104))
        sound = spectrum_lab_stops(source, "BEEP")
        self.assertEqual([(stop["pc"], stop["value"]) for stop in sound if stop["kind"] == "de"],
                         [(0x03B5, 0x0105), (0x03E3, 0x0082), (0x1B76, 0)])
        for invalid in ("DE | `$82`", "DE `$4100` | `$0082`", "A | `$0082`"):
            with self.assertRaises(ValueError):
                spectrum_lab_stops(source.replace("DE | `$0082`", invalid), "BEEP")
        for command, pc, kind in [("SAVE", 0x0502, "read"), ("LOAD", 0x05AE, "write")]:
            stops = spectrum_lab_stops(source, command)
            self.assertEqual([(stop["pc"], stop["kind"], stop["value"])
                              for stop in stops if stop.get("address") == 0x5CD4], [(pc, kind, 6)])
        self.assertEqual(spectrum_lab_stops(source, "RUN")[0]["address"], 0x4101)

    def test_spectrum_commander_tape_stops(self):
        source = SPECTRUM.read_text()
        save = spectrum_lab_stops(source, "Elite save")
        load = spectrum_lab_stops(source, "Elite reload")
        self.assertEqual([s["key"] for s in save if "key" in s],
                         ["2", "1", "X", "Symbol Shift", "2", "V", "I", "C", "Enter", "Space"])
        self.assertEqual([s["key"] for s in load if "key" in s],
                         ["Y", "1", "V", "I", "C", "Enter", "3", "Space", "Enter"])
        self.assertEqual([s["key"] for s in load if s.get("hold")], ["Y", "Space"])
        self.assertEqual([(s["pc"], s["tape"]) for s in save + load if "tape" in s],
                         [(0x04C6, "record"), (0x05AE, "play")])
        self.assertEqual([(s["kind"], s["pc"], s["value"]) for s in save + load if s.get("address") == 0xD06B],
                         [("write", 0xE80F, 1), ("read", 0x0502, 1), ("write", 0x05AE, 1)])
        self.assertEqual((save[1]["kind"], save[1]["value"]), ("return", 0xE780))
        self.assertEqual((save[-3]["pc"], save[-3]["value"]), (0x0511, 0x33))
        self.assertEqual(load[-1]["kind"], "frame")
        for old, new in [("Record + Space", "Record + Unknown"), ("Return to | `$E780`", "Return to | `$E7`"),
                         ("After frame `$70E3`", "After frame `$2000`"), ("| Price of food |", "| Pay for food |")]:
            with self.subTest(old=old), self.assertRaises(ValueError):
                spectrum_lab_stops(source.replace(old, new), "Elite save")

    def test_spectrum_guide_preserves_board_and_ula_definitions(self):
        source = SPECTRUM.read_text()
        markdown = Markdown(extensions=["fenced_code", ChapterRendering(SPECTRUM, "/demo/", lambda *_: "")])
        output = markdown.convert(source)
        for language in ("machine", "device"):
            blocks = re.findall(rf"^```{language}\n(.*?)^```$", source, re.M | re.S)
            self.assertTrue(blocks)
            self.assertEqual(CpuBlocks(output, language).blocks, blocks)
        self.assertIn('<span class="k">mask</span>', output)
        self.assertIn('<span class="k">device</span>', output)
        self.assertEqual(chapter_link("spectrum-48k.md#the-first-screen", SPECTRUM, "/demo/"),
                         f"/demo/{MACHINES[SPECTRUM]}#the-first-screen")

    def test_every_cpu_block_survives_highlighting_verbatim(self):
        for path in CHAPTERS.glob("*.md"):
            with self.subTest(cpu=path.stem):
                source = path.read_text()
                expected = re.findall(r"^```cpu\n(.*?)^```$", source, re.M | re.S)
                markdown = Markdown(extensions=["fenced_code", ChapterRendering(path, "/", lambda *_: "/diagram.svg")])
                self.assertEqual(CpuBlocks(markdown.convert(source)).blocks, expected)

    def test_links_keep_chapters_local_and_repo_material_on_github(self):
        source = CHAPTERS / "8008.md"
        self.assertEqual(chapter_link("8080.md#stored-state", source, "/demo/"), "/demo/cpus/8080/#stored-state")
        self.assertEqual(chapter_link("#reset", source, "/"), "#reset")
        self.assertEqual(chapter_link("https://example.com/manual.pdf", source, "/"), "https://example.com/manual.pdf")
        self.assertEqual(chapter_link("../../../../docs/cpus/coverage.md#8008", source, "/"), f"{REPOSITORY}/blob/main/docs/cpus/coverage.md#8008")
        with self.assertRaises(ValueError):
            chapter_link("missing.md", source, "/")

    def test_references_are_rewritten_and_headings_keep_github_anchors(self):
        markdown = Markdown(extensions=["toc", ChapterRendering(CHAPTERS / "8008.md", "/demo/", lambda *_: "")], extension_configs={"toc": {"slugify": github_slug}})
        output = markdown.convert("## The programmer's machine\n\nSee [the other chip][chip].\n\n[chip]: 8080.md#stored-state")
        self.assertIn('id="the-programmers-machine"', output)
        self.assertIn('href="/demo/cpus/8080/#stored-state"', output)

    def test_cpu_source_cannot_become_markup(self):
        markdown = Markdown(extensions=[ChapterRendering(CHAPTERS / "8008.md", "/", lambda *_: "")])
        output = markdown.convert('```cpu\n// <script>alert("&")</script>\n```')
        self.assertNotIn("<script>", output)
        self.assertEqual(CpuBlocks(output).blocks, ['// <script>alert("&")</script>\n'])

    def test_storage_map_uses_the_given_schema_including_nested_fields(self):
        diagram = ET.fromstring(state_diagram({
            "accumulator": {"kind": "unsigned", "bits": 12},
            "saved": {"kind": "array", "length": 3, "element": {"bits": 20}},
            "alternate": {"kind": "group", "fields": {"carry": {"kind": "flag"}}},
            "mode": {"kind": "named-choice", "values": ["ready", "waiting"]},
            "stopped": {"kind": "boolean"},
        }))
        labels = [node.get("label") for node in diagram.iter()]
        self.assertIn("accumulator", labels)
        self.assertIn("saved · 3 × 20 bits", labels)
        self.assertIn("alternate", labels)
        self.assertIn("carry", labels)
        self.assertIn("mode · ready / waiting", labels)
        self.assertIn("stopped", labels)
        self.assertIn("12-bit registers", [node.text for node in diagram.iter("text")])

    def test_local_link_audit_catches_missing_fragments_and_assets(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory)
            page = output / "index.html"
            page.write_text('<h1 id="heading">Title</h1><a href="/demo/#heading">Jump</a>')
            check_site(output, "/demo/")
            for bad in ('<a href="#absent">Missing</a>', '<img src="gone.svg">', '<a href="/">Wrong prefix</a>', '<b id="same"></b><i id="same"></i>'):
                with self.subTest(html=bad), self.assertRaises(ValueError):
                    page.write_text(bad)
                    check_site(output, "/demo/")


if __name__ == "__main__":
    unittest.main()
