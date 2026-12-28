"""The BIOS guide is validated without bundling its external ROM image."""

import copy
import json
from pathlib import Path
import re
import subprocess
import unittest

from xt_rom import xt_annotations, xt_software_walkthroughs


class XtRomTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = Path(__file__).resolve().parents[1]
        cls.catalogue = json.loads(subprocess.run(["node", "site/xt-instructions.ts"], cwd=root,
                                                 check=True, capture_output=True, text=True).stdout)
        cls.source = (root / "src/machines/8088/pc-xt.md").read_text()
        cls.record = json.loads(re.search(r"```json\n(.*?)\n```", cls.source, re.S)[1])
        cls.ultima = (root / "docs/machines/pc-xt-ultima-v.md").read_text()

    def test_fixed_disk_labels_extend_only_the_equipped_board(self):
        root = Path(__file__).resolve().parents[1]
        adapter = (root / "src/machines/8088/pc-xt-fixed.md").read_text()
        for profile, display in [("fixed", "font"), ("ega-fixed", "option")]:
            board = json.loads(subprocess.run(["node", "site/xt-instructions.ts", profile], cwd=root,
                                              check=True, capture_output=True, text=True).stdout)
            self.assertEqual(set(board["romImages"]), {"bios", "basic", display, "adapter"})
            starts = {region["component"]: region["start"] for region in board["storage"]}
            self.assertEqual(starts["adapter"], 0xC8000)
            if display == "option":
                self.assertEqual(starts["option"], 0xC0000)
            io = xt_annotations(self.source, board, adapter)["io"]
            self.assertEqual(io["irqs"][5], "Fixed disk")
            self.assertEqual(next(p for p in io["ports"] if p["address"] == "0321")["input"], "Fixed disk · status")
        with self.assertRaises(ValueError):
            xt_annotations(self.source, self.catalogue, adapter)
        with self.assertRaises(ValueError):
            xt_annotations(self.source, board, adapter.replace('"0321"', '"0320"'))

    def test_windows_write_follows_the_same_byte_across_save_and_reopen(self):
        source = (Path(__file__).resolve().parents[1] / "src/machines/8088/pc-xt-ega-fixed.md").read_text()
        tour, = xt_software_walkthroughs(source)
        self.assertEqual(tour["adapter"], "ega-fixed")
        transfers = [step["event"]["disk"] for step in tour["steps"] if "event" in step]
        self.assertEqual(transfers, [{"offset": 0x39048D, "direction": direction, "value": ord("s")}
                                     for direction in ("memory-to-disk", "disk-to-memory")])
        for invalid in [source.replace('"ega-fixed"', '"ega"'), source.replace('"channel": 3', '"channel": 2'),
                        source.replace('3736717', '10653696'), source.replace('"memory-to-disk"', '"out"')]:
            with self.assertRaises(ValueError):
                xt_software_walkthroughs(invalid)

    def test_ultima_iv_tracks_the_party_in_ram_and_on_drive_c(self):
        source = (Path(__file__).resolve().parents[1] / "docs/software/ultima-iv-xt.md").read_text()
        tour, = xt_software_walkthroughs(source)
        self.assertEqual(tour["adapter"], "ega-fixed")
        steps = tour["steps"]
        self.assertEqual(steps[2]["memory"], steps[6]["memory"])
        self.assertEqual(steps[4]["memory"], "24E9C")
        self.assertEqual(steps[7]["event"], {"kind": "dma", "channel": 3,
                         "disk": {"offset": 0xa7400 + 255, "direction": "memory-to-disk", "value": 0}})
        with self.assertRaises(ValueError):
            xt_software_walkthroughs(source.replace('"memory": "24CC4"', '"memory": "A0000"'))

    def test_elite_switches_between_four_colour_flight_and_text_and_writes_drive_a(self):
        source = (Path(__file__).resolve().parents[1] / "docs/software/elite-xt.md").read_text()
        tour, = xt_software_walkthroughs(source)
        self.assertEqual(tour["adapter"], "ega")
        steps = tour["steps"]
        self.assertEqual(steps[1]["expect"]["egaPixel"]["mode"], "04h")
        self.assertEqual(steps[2]["address"], steps[6]["address"])
        self.assertNotEqual(steps[2]["expect"]["screen"], steps[6]["expect"]["screen"])
        self.assertEqual(steps[8]["event"]["disk"]["offset"], 0x27467)
        for invalid in [source.replace('"channel": 2', '"channel": 3'), source.replace('160871', '368640'),
                        source.replace('"index": 3', '"index": 4'), source.replace('"x": 216', '"x": 320')]:
            with self.assertRaises(ValueError):
                xt_software_walkthroughs(invalid)

    def test_grid_checkpoints_reach_the_last_dot_only_on_the_350_line_raster(self):
        source = (Path(__file__).resolve().parents[1] / "src/machines/8088/pc-xt-ega.md").read_text()
        grid, mouse = xt_software_walkthroughs(source)
        self.assertEqual(mouse["id"], "ega-mouse")
        self.assertEqual([s["address"] for s in mouse["steps"]], ["0D531", "0D42C", "0C847", "0C847", "0D42C"])
        self.assertEqual(grid["adapter"], "ega")
        self.assertEqual([s["address"] for s in grid["steps"]], ["0C703", "0C76F", "0C774"])
        for invalid in [source.replace('"x": 639', '"x": 640'), source.replace('"y": 349', '"y": 350'),
                        source.replace('"mode": "10h"', '"mode": "0Dh"'), source.replace('"mode": "10h"', '"mode": "13h"')]:
            with self.assertRaises(ValueError):
                xt_software_walkthroughs(invalid)

    def test_software_checkpoints_browse_ram_and_share_the_keyboard_poll(self):
        tours = {t["id"]: t for t in xt_software_walkthroughs(self.ultima)}
        driver = tours["ultima-v-ega-driver"]
        self.assertEqual(driver["adapter"], "ega")
        self.assertEqual([s["address"] for s in driver["steps"]], ["9D273", "9DAE6", "9EBED", "9EE8A"])
        hut = tours["ultima-v-ega-hut"]
        self.assertEqual(hut["adapter"], "ega")
        self.assertEqual([s["address"] for s in hut["steps"]], ["9EAC2", "150DA", "122B8", "12387", "11DFF", "9E93C"])
        self.assertEqual([s["title"] for s in hut["steps"][1:]], [
            "Update party Y", "Read the hut map cell", "Copy the tile into the view", "Select table tile", "Redraw the table tile"])
        self.assertEqual(hut["steps"][0]["fileRange"], {"offset": 0x2075, "length": 5})
        read, write, select, redraw = hut["steps"][2:]
        for step, direction, ip, address in [(read, "read", 0x5bc8, 0x22529), (write, "write", 0x5c97, 0x268b9)]:
            self.assertEqual(step["event"], {"kind": "access", "cs": 0x0c6f, "ip": ip, "direction": direction, "address": address, "value": 0x95})
            self.assertEqual(step["memory"], f"{address:05X}")
            self.assertEqual(step["expect"]["party"], [13, 15, 16])
        for step in [read, select]:
            self.assertEqual(step["file"], "DWELLING.DAT")
            self.assertEqual(step["fileRange"], {"offset": 0x31f1, "length": 1})
        self.assertEqual(redraw["expect"]["egaPixel"], {"x": 123, "y": 77, "index": 4, "pins": 4})
        steps = tours["ultima-v"]["steps"]
        self.assertEqual([s["address"] for s in steps], ["13939", "0E45C", "150DE", "13966", "0E45C", "0E45C", "13966"])
        self.assertNotEqual(steps[3]["expect"], steps[-1]["expect"])
        self.assertEqual(steps[-1]["fileRange"], {"offset": 0x2f0, "length": 2})
        self.assertTrue(all("routine" not in s for s in steps))
        for source in [self.ultima.replace("0C6F:7249", "C6F:7249"), self.ultima.replace('"partyRead": true', '"partyRead": false'),
                       self.ultima.replace('[13, 15, 15]', '[13, 15]'), self.ultima.replace('"offset": 752', '"offset": -1'),
                       self.ultima.replace('"memory": "215C6"', '"memory": "9FFFF"'),
                       self.ultima.replace('"boundaryLimit": 34000000', '"boundaryLimit": 0'),
                       self.ultima.replace('"address": "9DAE6"', '"address": "9DAE7"'),
                       self.ultima.replace('"address": "9E93C"', '"address": "9E93D"'),
                       self.ultima.replace('"memory": "914D9"', '"memory": "914DA"'),
                       self.ultima.replace('"memory": "268B9", "access"', '"memory": "A0000", "access"'),
                       self.ultima.replace('"direction": "read", "value": "95"', '"direction": "fetch", "value": "95"'),
                       self.ultima.replace('"direction": "write", "value": "95"', '"direction": "write", "value": "195"'),
                       self.ultima.replace('"value": "46"', '"value": "046"'),
                       self.ultima.replace('"relatedCheckpoint": "Prepare table tile"', '"relatedCheckpoint": "Missing tile"'),
                       self.ultima.replace('"adapter": "ega"', '"adapter": "other"'),
                       self.ultima.replace('"x": 152', '"x": 320'), self.ultima.replace('"pins": 0', '"pins": 64'),
                       self.ultima.replace('"plane": 0', '"plane": 4'), self.ultima.replace('"offset": "8013"', '"offset": "A8013"')]:
            with self.assertRaises(ValueError):
                xt_software_walkthroughs(source)

    def test_dos_services_validate_arguments_buffers_and_return_contracts(self):
        services = self.record["dos"]["services"]
        self.assertEqual([s["function"] for s in services], ["09", "3C", "3D", "3E", "3F", "40", "42", "45", "46", "4C", "4D", "56", "5A", "5B"])
        for mutate in [lambda r: r["dos"]["services"].append(copy.deepcopy(services[0])),
                       lambda r: r["dos"]["services"][0].update(function="100"),
                       lambda r: r["dos"]["services"][1]["arguments"][0].update(register="PC"),
                       lambda r: r["dos"]["services"][4].pop("buffer"),
                       lambda r: r["dos"]["services"][4]["buffer"].update(length="00"),
                       lambda r: r["dos"]["services"][0]["buffer"].update(direction="output"),
                       lambda r: r["dos"]["errors"].update(unknown="Error"),
                       lambda r: r["dos"]["services"][1]["handles"].update(action="duplicate"),
                       lambda r: r["dos"]["services"][7]["handles"].update(source="CX"),
                       lambda r: r["dos"]["services"][8]["handles"].update(target="DX"),
                       lambda r: r["dos"]["services"][0]["handles"].update(source=True),
                       lambda r: r["dos"]["services"][11]["handles"].update(destination="DS:DX"),
                       lambda r: r["dos"]["services"][11].pop("buffer"),
                       lambda r: r["dos"]["services"][12]["result"].update(kind="status"),
                       lambda r: r["dos"]["services"][13]["buffer"].update(length="CX"),
                       lambda r: r["dos"]["forgetHandles"]["functions"].append("4B"),
                       lambda r: r["dos"]["handleTable"].update(entry="-1"),
                       lambda r: r["dos"]["handleTable"].update(diskRead="FFFFF"),
                       lambda r: r["dos"]["handleTable"].pop("diskWrite"),
                       lambda r: r["dos"]["handleTable"].update(guards=[]),
                       lambda r: r["dos"]["handleTable"]["systemFiles"].update(entrySize="0000"),
                       lambda r: r["dos"]["handleTable"]["systemFiles"].update(position="0033"),
                       lambda r: r["dos"]["handleTable"]["systemFiles"].update(name="002B"),
                       lambda r: r["dos"]["handleTable"]["systemFiles"].update(directoryIndex="0035"),
                       lambda r: r["dos"]["services"][6]["arguments"].pop(),
                       lambda r: r["dos"]["services"][6]["result"].update(kind="status"),
                       lambda r: r["dos"]["services"][6].pop("handles"),
                       lambda r: r["dos"]["handleTable"]["guards"][0].update(bytes="00")]:
            record = copy.deepcopy(self.record)
            mutate(record)
            with self.assertRaises(ValueError):
                xt_annotations("```json\n" + json.dumps(record) + "\n```", self.catalogue)

    def test_chapter_owns_nine_exact_execution_stops_and_physical_annotations(self):
        self.assertEqual(xt_annotations(self.source, self.catalogue), self.record)
        steps = self.record["walkthroughs"][0]["steps"]
        self.assertEqual(len(steps), 9)
        self.assertEqual(steps[0]["execution"], "FFFF:0000")
        self.assertEqual(steps[-1]["address"], "FE0D7")

    def test_chapter_owns_port_labels_irq_sources_and_keyboard_stops(self):
        self.assertEqual(self.record["io"]["irqs"][1], "XT keyboard")
        self.assertEqual(self.record["io"]["ports"][0]["address"], "0004")
        steps = self.record["walkthroughs"][1]["steps"]
        self.assertEqual([s["execution"] for s in steps],
                         ["F000:E987", "F000:E994", "F000:E99D", "F000:EA5C", "F000:EA66"])
        for mutate in [lambda r: r["io"]["irqs"].pop(),
                       lambda r: r["io"]["ports"][0].update(address="10000"),
                       lambda r: r["io"]["ports"][1].update(address="0004"),
                       lambda r: r["io"]["ports"][0].update(input=""),
                       lambda r: r["io"].update(unknown=True)]:
            record = copy.deepcopy(self.record)
            mutate(record)
            with self.assertRaises(ValueError):
                xt_annotations("```json\n" + json.dumps(record) + "\n```", self.catalogue)

    def test_dma_walkthrough_conditions_and_ram_links(self):
        steps = self.record["walkthroughs"][2]["steps"]
        self.assertEqual([s["event"]["address"] for s in steps if s.get("event", {}).get("kind") == "dma"], [0x7cff, 0x7dff])
        for extra in [{"event": {"kind": "dma", "address": -1}}, {"event": {"kind": "dma", "address": True}},
                      {"event": {"kind": "output", "port": 0x3f5, "value": 256}}, {"memory": "FFFFF"}]:
            record = copy.deepcopy(self.record)
            record["walkthroughs"][2]["steps"][2].update(extra)
            with self.assertRaises(ValueError):
                xt_annotations("```json\n" + json.dumps(record) + "\n```", self.catalogue)

    def test_hello_checkpoints_validate_load_layout_guards_and_inspector_links(self):
        steps = self.record["walkthroughs"][3]["steps"]
        self.assertEqual(len(steps), 8)
        self.assertEqual(steps[0]["event"], {"kind": "dma", "address": 0xb5cf})
        self.assertEqual(steps[2]["execution"], "022F:62F4")
        self.assertEqual(steps[-1]["expect"]["screen"]["lastLine"], "A>")
        self.assertTrue(all(step["file"] == "HELLO.COM" for step in steps))
        for extra in [{"file": "OTHER.COM"}, {"expect": {}},
                      {"expect": {"bytes": {"address": "9FFFF", "value": "00 00"}}},
                      {"expect": {"bytes": {"address": "0C6B0", "value": "BA"}, "registers": {"ax": "10000"}}},
                      {"expect": {"bytes": {"address": "0C6B0", "value": "BA"}, "screen": {"contains": "Hello"}}},
                      {"execution": "022F:0000"}]:
            record = copy.deepcopy(self.record)
            record["walkthroughs"][3]["steps"][1].update(extra)
            with self.assertRaises(ValueError):
                xt_annotations("```json\n" + json.dumps(record) + "\n```", self.catalogue)

    def test_rejects_stale_identity_outside_addresses_bad_references_and_inconsistent_segments(self):
        mutations = [
            lambda r: r.update(sha256="0" * 64),
            lambda r: r["regions"][0].update(start="FDFFF"),
            lambda r: r["routines"][0].update(address="FFFF"),
            lambda r: r["notes"][0].update(address="FFFFF"),
            lambda r: r["labels"][0].update(scope="hardware"),
            lambda r: r["walkthroughs"][0]["steps"][0].update(execution="FFFF:0001"),
            lambda r: r["walkthroughs"][0]["steps"][0].update(execution="ffff:0000"),
            lambda r: r["walkthroughs"][0]["steps"][0].pop("execution"),
            lambda r: r["walkthroughs"][0]["steps"][0].update(routine="missing"),
        ]
        for index, mutate in enumerate(mutations):
            record = copy.deepcopy(self.record)
            mutate(record)
            with self.subTest(index=index), self.assertRaises(ValueError):
                xt_annotations("```json\n" + json.dumps(record) + "\n```", self.catalogue)
        for source in ["", self.source + "\n```json\n{}\n```\n"]:
            with self.assertRaises(ValueError):
                xt_annotations(source, self.catalogue)
