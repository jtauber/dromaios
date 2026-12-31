import copy
import json
import re
import unittest

from apple2_software import ELITE, MYSTERY_HOUSE, PRODOS, RANDOM_ACCESS, REPLACEMENT, ULTIMA_IV, ULTIMA_V, software_walkthroughs


class SoftwareWalkthroughTests(unittest.TestCase):
    def setUp(self):
        self.source = ULTIMA_IV.read_text()
        self.record = json.loads(re.search(r"^```json\n(.*?)^```$", self.source, re.M | re.S)[1])

    def test_prodos_uses_the_launcher_and_native_disk_driver(self):
        boot, save, load, build, binary, run = software_walkthroughs(PRODOS.read_text())
        self.assertEqual(boot["steps"][2]["key"], ["ArrowDown"] * 3 + ["\n"])
        self.assertEqual(boot["steps"][-1]["space"], "rom")
        self.assertEqual([(s["address"], s["space"], s["shifted"]) for s in save["steps"] if "shifted" in s],
                         [("D564", "lc-bank1", 100)])
        self.assertEqual([s["key"] for s in load["steps"] if "key" in s], ["LOAD ANSWER\n", "RUN\n"])

        self.assertEqual(build["steps"][-1]["key"], "3D0G\n")
        self.assertEqual(binary["steps"][0]["key"], "BSAVE THREE.BLOCKS,A$6000,L$401\n")
        mid = next(s for s in binary["steps"] if s.get("shifted"))
        self.assertEqual((mid["address"], mid["shifted"]), ("D564", 100))
        self.assertIn(dict(space="lc-bank1", label="Open file", address=0xd800), mid["inspect"])
        self.assertEqual(run["steps"][-2]["after"]["access"], dict(kind="read", address=0x6400, value=0xb2))

    def test_monitor_listing_is_typed_separately_from_execution(self):
        source = RANDOM_ACCESS.read_text()
        edit, sparse, reload, cache = software_walkthroughs(source)
        listing = edit["steps"][1]["key"]
        self.assertIn("4000:20 00 BF C0 30 42 90 01 60\n", listing)
        self.assertIn("6002<6000.63FDM\n", listing)
        self.assertEqual(edit["steps"][2]["key"], "4000G\n")
        self.assertEqual(edit["steps"][8]["shifted"], 100)
        self.assertEqual(sparse["steps"][0]["address"], "40CC")
        self.assertEqual(reload["steps"][-1]["key"], "BLOAD SIDE\n")
        self.assertEqual(cache["steps"][1]["key"], listing)
        self.assertEqual(cache["steps"][2]["key"], "4300G\n")
        self.assertEqual([s["address"] for s in cache["steps"][3:]], ["D024", "D02E", "4330", "4342", "4354", "435D"])
        for invalid in ("4000G", "6000:AA 55\nCALL -151", "6000:AA\n" * 550):
            with self.subTest(command=invalid[:12]), self.assertRaises(ValueError):
                software_walkthroughs(source.replace("6000:AA 55", invalid, 1))

    def test_prodos_replacement_stops_inside_the_directory_write(self):
        replace, reopen, survivors, count, short, probe, zero = software_walkthroughs(REPLACEMENT.read_text())
        self.assertIn("7002<7000.73FDM\n", replace["steps"][1]["key"])
        self.assertEqual(replace["steps"][2]["key"], "4400G\n")
        deletion = next(s for s in replace["steps"] if s.get("shifted"))
        self.assertEqual((deletion["address"], deletion["space"], deletion["shifted"]), ("D564", "lc-bank1", 100))
        self.assertEqual([s["key"] for s in reopen["steps"] if "key" in s],
                         ["BLOAD RANDOM.DATA\n", "BLOAD REUSE.DATA\n", "BLOAD SIDE\n"])
        self.assertEqual(survivors["steps"][-1]["key"], "BLOAD OLD.DATA,A$7000\n")
        self.assertEqual([s["address"] for s in count["steps"]], ["0806", "084C"])
        self.assertEqual([s["address"] for s in short["steps"]], ["0806", "084C"])
        self.assertEqual(probe["steps"][0]["key"], "BLOAD REUSE.DATA,A$7000\n")
        self.assertEqual(zero["steps"][0]["key"], probe["steps"][0]["key"])
        self.assertEqual([s["address"] for s in zero["steps"]], ["EEE8", "EDFF", "E00A"])
        self.assertTrue(all(s["space"] == "lc-upper" for s in zero["steps"]))

    def test_ultima_v_uses_real_keys_and_language_card_stops(self):
        boot, hut, save = software_walkthroughs(ULTIMA_V.read_text())
        self.assertIn("diskOffset", boot["requires"][0])
        self.assertEqual([(link["file"], link["address"]) for step in save["steps"] for link in step["inspect"]
                          if link["space"] == "prodos"], [("/BRITANNIA/PRTY.DATA", 3)] * 3 + [("/BRITANNIA/ROSTER", 0)])
        self.assertEqual([step["key"] for step in hut["steps"] if "key" in step], ["Escape", "Escape", "ArrowDown"])
        self.assertEqual([(step["address"], step["space"]) for tour in (hut, save)
                          for step in tour["steps"] if "space" in step],
                         [("F504", "lc-upper"), ("D87E", "lc-bank1")])

    def test_elite_boot_uses_disk_bytes_before_code_is_in_ram(self):
        boot, flight, save, reload = software_walkthroughs(ELITE.read_text())
        self.assertIn("diskOffset", boot["requires"][0])
        self.assertEqual(boot["steps"][0]["address"], "8012")
        self.assertEqual(flight["steps"][0]["key"], "N")
        self.assertEqual(save["steps"][12]["after"]["access"]["address"], 0x0972)
        self.assertEqual("".join(s.get("key", "") for s in reload["steps"]), "Y1VIC\n 0")

    def test_tours_resolve_the_acceptance_stops_and_publish_both_memory_spaces(self):
        party, combat, magic, companions, rooms, rules, levels = software_walkthroughs(self.source)
        self.assertEqual([t["id"] for t in (party, combat, magic, companions, rooms, rules, levels)],
                         ["ultima4-party", "ultima4-combat", "ultima4-magic", "ultima4-companions", "ultima4-rooms", "ultima4-room-rules", "ultima4-levels"])
        self.assertEqual([s["address"] for s in party["steps"]], ["40C0", "590E", "5959", "4047", "408D", "40C0"])
        self.assertEqual([s["address"] for s in combat["steps"]], ["6FB0", "708B", "71D7", "7A7E", "71D7", "40C0"])
        self.assertEqual(party["steps"][0]["bytes"], self.record["stops"]["command"]["bytes"])
        self.assertEqual(combat["steps"][3]["bytes"], self.record["combat"]["stops"]["attack"]["bytes"])
        self.assertEqual(combat["steps"][2]["when"], [{"address": 11, "bytes": [128]}])
        links = combat["steps"][2]["inspect"]
        self.assertEqual([link["address"] for link in links], [0xef00, 0xef40, 0xef80, 0xec18])
        self.assertTrue(all(link["space"] == "lc-upper" for link in links))
        self.assertEqual([s["address"] for s in magic["steps"]],
                         ["8825", "8868", "8904", "48BE", "4C1F", "4C27", "4C42", "4C45", "40C0"])
        self.assertEqual(magic["steps"][2]["when"],
                         [{"address": 0x8800, "bytes": [0x4c, 0x17, 0x88]}, {"address": 0x8a09, "bytes": [7]}])
        self.assertEqual([link["address"] for link in magic["steps"][0]["inspect"]], [0xed38, 0xed47, 0xec16])
        self.assertEqual([s["address"] for s in companions["steps"]],
                         ["1813", "8882", "8AFF", "8C02", "40C0", "71D7", "71D7", "40C0", "48BE", "4C1F", "4C27", "4C45", "40C0"])
        self.assertEqual(companions["steps"][6]["when"][-1], {"address": 0xd4, "bytes": [2]})
        self.assertEqual([link["address"] for link in companions["steps"][9]["inspect"]], [0xec36, 0xec18, 0xed47, 0xd4])
        self.assertEqual([s["address"] for s in rooms["steps"]],
                         ["40C0", "40C0", "40C0", "6EB2", "6EB5", "6FAD", "71D7", "71D7", "71D7", "7670", "40C0", "40C0"])
        self.assertEqual(rooms["steps"][3]["when"][-1], {"address": 0xe0, "bytes": [4, 0, 1, 2]})
        self.assertEqual(rooms["steps"][8]["when"][-1], {"address": 0x7a7c, "bytes": [0, 255]})
        self.assertEqual([s["address"] for s in rules["steps"]],
                         ["71D7", "71D7", "797E", "79C1", "7A12", "797E", "79C1", "7670", "40C0", "6EB2", "6EB5", "6FAD", "71D7"])
        self.assertEqual(rules["steps"][4]["when"][-1], {"address": 6, "bytes": [11, 5]})
        self.assertEqual(rules["steps"][11]["when"][-1], {"address": 0x7a7c, "bytes": [0, 0]})
        self.assertEqual([s["address"] for s in levels["steps"]],
                         ["71D7", "7670", "40C0", "4F6A", "40C0", "563B", "40C0", "71D7", "7670", "40C0"])
        self.assertEqual(levels["steps"][3]["when"][-1], {"address": 0xc8, "bytes": [32]})
        self.assertEqual(levels["steps"][5]["when"][-1], {"address": 0xc8, "bytes": [16]})
        # Changing a shared acceptance stop changes the published tour, without another address to maintain.
        self.record["stops"]["command"]["address"] = 0x4000
        self.record["magic"]["stops"]["healed"]["address"] = 0x4c44
        self.record["rooms"]["stops"]["trigger"]["address"] = 0x7900
        changed = software_walkthroughs("```json\n" + json.dumps(self.record) + "\n```")
        self.assertEqual(changed[0]["steps"][0]["address"], "4000")
        self.assertEqual(changed[2]["steps"][7]["address"], "4C44")
        self.assertEqual([changed[5]["steps"][i]["address"] for i in (2, 5)], ["7900", "7900"])

    def test_mystery_house_stops_publish_disk_and_picture_transfers_and_the_selected_dot(self):
        source = MYSTERY_HOUSE.read_text()
        tours = {tour["id"]: tour for tour in software_walkthroughs(self.source, source)}
        door = tours["mystery-house-door"]
        self.assertEqual([(s["address"], s["after"]["pc"], s["after"]["access"]) for s in door["steps"]], [
            ("7907", 0x790A, {"kind": "write", "address": 0x0839, "value": 2}),
            ("7A43", 0x7A45, {"kind": "read", "address": 0x7D71, "value": 0x71}),
            ("6BC6", 0x6BC8, {"kind": "write", "address": 0x2047, "value": 8}),
        ])
        self.assertEqual(door["steps"][2]["pixel"], [220, 64])
        block = tours["mystery-house-block1"]
        self.assertEqual([(s["address"], s["after"]["access"]["address"]) for s in block["steps"]],
                         [("732D", 0x7347), ("BEEA", 0x7D71), ("727D", 0x08A1)])
        with self.assertRaises(ValueError):
            software_walkthroughs(source, source)

    def test_bad_references_unbounded_runs_and_device_inspections_are_rejected(self):
        changes = [
            lambda r: r["walkthroughs"][0]["steps"][0].update(key="AB"),
            lambda r: r["walkthroughs"][0]["steps"][0].update(key=["ArrowDown", "RUN\n"]),
            lambda r: r["walkthroughs"][0]["steps"][0].update(key="RUN\nNEW\n"),
            lambda r: r["walkthroughs"][0]["steps"][0].update(shifted=0),
            lambda r: r["walkthroughs"][0]["steps"][0].update(key="Arrow"),
            lambda r: r["stops"]["command"].update(space="lc-upper", address=0xd000),
            lambda r: r["stops"]["command"].update(space="lc-bank1", address=0xdfff, bytes=[1, 2]),
            lambda r: r["stops"]["command"].update(space="rom", address=0xe000),
            lambda r: r["walkthroughs"][0]["steps"][0].update(key=13),
            lambda r: r["walkthroughs"][0]["steps"][0].update(when=[{"diskOffset": 0, "bytes": [0]}]),
            lambda r: r["walkthroughs"][0]["steps"][0]["inspect"][0].update(space="prodos", file="ROSTER"),
            lambda r: r["walkthroughs"][0]["steps"][0]["inspect"][0].update(space="prodos", file="/DISK/FILE", address=-1),
            lambda r: r["walkthroughs"].append(copy.deepcopy(r["walkthroughs"][0])),
            lambda r: r["walkthroughs"][0].update(requires=[]),
            lambda r: r["walkthroughs"][0]["steps"][0].update(stop="stops.missing"),
            lambda r: r["walkthroughs"][0]["steps"][0].update(limit=0),
            lambda r: r["walkthroughs"][0]["steps"][0].update(limit=True),
            lambda r: r["walkthroughs"][0]["steps"][0].update(prepare=""),
            lambda r: r["walkthroughs"][0]["steps"][0].update(unrecognized="ignored?"),
            lambda r: r["walkthroughs"][0]["steps"][0]["inspect"][0].update(space="lc-bank1", address=0xe000),
            lambda r: r["walkthroughs"][0]["steps"][0]["inspect"][0].update(address=0xc010),
            lambda r: r["walkthroughs"][0]["steps"][0]["inspect"][0].update(space="rom"),
            lambda r: r["walkthroughs"][0]["steps"][0]["when"][0].update(address=0xc080),
            lambda r: r["walkthroughs"][0]["steps"][0].update(after={"pc": 0xC000}),
            lambda r: r["walkthroughs"][0]["steps"][0].update(after={"pc": 123, "access": {"kind": "read", "address": 0, "value": 256}}),
            lambda r: r["walkthroughs"][0]["steps"][0].update(pixel=[280, 0]),
            lambda r: r["stops"]["command"].update(bytes=[]),
            lambda r: r["stops"]["command"].update(bytes=[256]),
        ]
        for change in changes:
            with self.subTest(change=change):
                record = copy.deepcopy(self.record)
                change(record)
                with self.assertRaises(ValueError):
                    software_walkthroughs("```json\n" + json.dumps(record) + "\n```")
