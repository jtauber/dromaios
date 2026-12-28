#!/usr/bin/env python3
"""Build processor guides and interactive lessons for microcomputer.world."""

import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import subprocess
import sys

from jinja2 import select_autoescape
from markdown import Markdown
from markupsafe import Markup
from pygments.formatters import HtmlFormatter
from ryland import Ryland

from check import check_site
from diagrams import state_diagram
from lessons import BASIC_LESSONS, LESSON_GROUPS
from lesson_rendering import basic_lesson_catalogue, lesson_markdown
from machines import ALTAIR, ALTAIR_PANEL, APPLE2, BBC, C64, C1541, COCO, XT, MAC128K, SPECTRUM, GAME_BOY, GAME_BOY_COLOR, MACHINES, altair_stops, bbc_walkthrough, c64_disk, c64_tone, c64_walkthrough, game_boy_walkthrough, mac_file_traps, mac_lab_stops, mac_toolbox_traps, media_record, rom_container_record, spectrum_lab_stops
from apple2_rom import APPLE2_ROM, explorer_catalogue, dos_walkthroughs
from apple2_software import APPLE2_GUIDES, ULTIMA_IV, software_walkthroughs
from coco_rom import coco_annotations
from xt_rom import xt_annotations, xt_software_walkthroughs
from rendering import CHAPTERS, REPOSITORY, ChapterRendering, github_slug

SITE = Path(__file__).resolve().parent
ROOT = SITE.parent


def sauvignon_compiler():
    checkout = os.environ.get("SAUVIGNON_PATH")
    if checkout:
        sys.path.insert(0, str(Path(checkout).expanduser().resolve()))
    try:
        from sauvignon import compile_string
    except ModuleNotFoundError as error:
        raise SystemExit("Set SAUVIGNON_PATH to a Sauvignon checkout (see site/README.md).") from error
    return compile_string


def site_base(value):
    if not re.fullmatch(r"/(?:[A-Za-z0-9_-]+/)*", value):
        raise argparse.ArgumentTypeError("Use / or a path with leading and trailing slashes, such as /dromaios/.")
    return value


def chapter_catalogue():
    result = subprocess.run(["node", str(SITE / "chapters.ts")], cwd=ROOT, check=True, stdout=subprocess.PIPE, text=True)
    chapters = {chapter["slug"]: chapter for chapter in json.loads(result.stdout)}
    # The coverage document already owns introduction years and their ordering.
    rows = re.findall(r"^\| \[([^]]+)\]\(#([a-z0-9]+)\) \| (\d{4}) \|", (ROOT / "docs/cpus/coverage.md").read_text(), re.M)
    if len(rows) != len(chapters) or {slug for _, slug, _ in rows} != chapters.keys():
        raise ValueError("The coverage table and discovered CPU chapters must agree.")
    return [{**chapters[slug], "title": title, "year": year, "url": f"cpus/{slug}/"} for title, slug, year in rows]


def build(base):
    compile_diagram = sauvignon_compiler()
    chapters = chapter_catalogue()
    lesson_groups = [
        {**group, "lessons": [{**lesson, "url": f"learn/{lesson['slug']}/"} for lesson in group["lessons"]]}
        for group in LESSON_GROUPS
    ]
    lessons = [lesson for group in lesson_groups for lesson in group["lessons"]]
    basic_lessons = basic_lesson_catalogue()
    basic_group = next(group for group in lesson_groups if group["slug"] == "basic-on-the-altair")
    if basic_lessons.keys() != {lesson["slug"] for lesson in basic_group["lessons"]}:
        raise ValueError("The BASIC lesson catalogue and Markdown sources must agree.")
    site = Ryland(output_dir=SITE / "output", template_dir=SITE / "templates", url_root=base)
    site.jinja_env.autoescape = select_autoescape(["html"])
    site.clear_output()
    site.copy_to_output(SITE / "assets", "assets")
    # One versioned directory preserves relative imports and refreshes every dependency together.
    browser = ROOT / "dist/site"
    digest = sha256()
    for path in sorted(browser.rglob("*.js")):
        digest.update(path.relative_to(browser).as_posix().encode() + b"\0" + path.read_bytes())
    interactive = f"assets/interactive/{digest.hexdigest()[:16]}"
    site.copy_to_output(browser, interactive)
    site.set_global("lesson_script", f"{interactive}/site/interactive/lessons.js")
    site.set_global("altair_script", f"{interactive}/site/interactive/altair-basic.js")
    site.set_global("altair_lab_script", f"{interactive}/site/interactive/altair-laboratory.js")
    site.set_global("apple2_script", f"{interactive}/site/interactive/apple2-page.js")
    site.set_global("apple2_lab_script", f"{interactive}/site/interactive/apple2-laboratory.js")
    site.set_global("coco_lab_script", f"{interactive}/site/interactive/coco-laboratory.js")
    site.set_global("mac_lab_script", f"{interactive}/site/interactive/mac128k-laboratory.js")
    site.set_global("game_boy_lab_script", f"{interactive}/site/interactive/game-boy-laboratory.js")
    site.set_global("spectrum_lab_script", f"{interactive}/site/interactive/spectrum-laboratory.js")
    site.set_global("c64_lab_script", f"{interactive}/site/interactive/c64-laboratory.js")
    site.set_global("bbc_lab_script", f"{interactive}/site/interactive/bbc-laboratory.js")
    site.set_global("xt_lab_script", f"{interactive}/site/interactive/xt-laboratory.js")
    site.write_output("assets/highlight.css", HtmlFormatter(style="friendly").get_style_defs(".code-block"))
    site.add_hash("assets/style.css")
    site.add_hash("assets/laboratory.css")
    site.add_hash("assets/altair.css")
    site.add_hash("assets/workspace.css")
    site.add_hash("assets/coco.css")
    site.add_hash("assets/spectrum.css")
    site.add_hash("assets/bbc.css")
    site.add_hash("assets/c64.css")
    site.add_hash("assets/game-boy.css")
    site.add_hash("assets/xt.css")
    site.add_hash("assets/mac128k.css")
    site.set_global("chapters", chapters)
    site.set_global("lesson_groups", lesson_groups)
    site.set_global("lesson_count", len(lessons))
    site.set_global("repository", REPOSITORY)

    def diagram(source, filename):
        site.write_output(f"assets/diagrams/{filename}.svgn", source)
        site.write_output(f"assets/diagrams/{filename}.svg", compile_diagram(source))
        return site.calc_url(f"assets/diagrams/{filename}.svg")

    def render_guide(source):
        title, _, body = source.read_text().partition("\n")
        markdown = Markdown(extensions=[
            "tables", "fenced_code", "codehilite", "toc",
            ChapterRendering(source, base, diagram),
        ], extension_configs={
            "toc": {"slugify": github_slug, "toc_depth": "2-2"},
            "codehilite": {"css_class": "code-block", "guess_lang": False},
        })
        content = markdown.convert(body)
        return {"title": title.removeprefix("# "), "content": Markup(content), "toc": markdown.toc_tokens,
                "source_url": f"{REPOSITORY}/blob/main/{source.relative_to(ROOT)}"}

    for index, chapter in enumerate(chapters):
        slug = chapter["slug"]
        source = CHAPTERS / f"{slug}.md"
        guide = render_guide(source)
        if guide["title"] != chapter["title"]:
            raise ValueError(f"{source}: title differs from the coverage table")
        chapter["diagram"] = diagram(state_diagram(chapter["state"]), f"{slug}-state")
        site.render_template("chapter.html", f"{chapter['url']}index.html", {
            **chapter, **guide,
            "previous": chapters[index - 1] if index else None,
            "next": chapters[index + 1] if index + 1 < len(chapters) else None,
        })
    site.set_global("altair_media", media_record(ALTAIR.read_text()))
    site.set_global("altair_url", MACHINES[ALTAIR])
    site.set_global("altair_panel_url", MACHINES[ALTAIR_PANEL])
    altair_lab = f"{MACHINES[ALTAIR]}laboratory/"
    site.set_global("altair_lab_url", altair_lab)
    site.render_template("altair-basic.html", f"{MACHINES[ALTAIR]}index.html", render_guide(ALTAIR))
    catalogue = explorer_catalogue()
    apple2 = {
        **render_guide(APPLE2), "apple2_container": rom_container_record(APPLE2.read_text()),
        "rom_guide": render_guide(APPLE2_ROM), "rom_explorer": catalogue,
        "load_walkthroughs": dos_walkthroughs(APPLE2.read_text()),
        "software_walkthroughs": software_walkthroughs(ULTIMA_IV.read_text(), *(source.read_text() for source in APPLE2_GUIDES)),
        "apple2_url": MACHINES[APPLE2], "apple2_lab_url": f"{MACHINES[APPLE2]}laboratory/",
    }
    site.render_template("apple2.html", f"{apple2['apple2_url']}index.html", apple2)
    site.render_template("apple2-laboratory.html", f"{apple2['apple2_lab_url']}index.html", {**apple2, "title": "Apple II Plus laboratory"})
    for source, description in APPLE2_GUIDES.items():
        site.render_template("software-guide.html", f"software/{source.stem}/index.html", {
            **render_guide(source), "machine_url": apple2["apple2_url"], "lab_url": apple2["apple2_lab_url"],
            "machine_name": "Apple II Plus", "description": description,
        })

    def machine_guide(source, processor, short_name, description, *, laboratory=None):
        url = MACHINES[source]
        lab_url = f"{url}laboratory/" if laboratory is None else laboratory
        site.render_template("machine-guide.html", f"{url}index.html", {
            **render_guide(source), "processor": processor, "short_name": short_name,
            "lab_url": lab_url, "description": description,
        })
        return lab_url

    def z80_instructions(cpu):
        return json.loads(subprocess.run(["node", "site/z80-instructions.ts", cpu], cwd=ROOT, check=True,
                                         capture_output=True, text=True).stdout)

    machine_guide(ALTAIR_PANEL, "Intel 8080", "Altair 8800",
                  "Play Kill the Bit or enter your own program with the front panel.", laboratory=altair_lab)
    site.render_template("altair-laboratory.html", f"{altair_lab}index.html",
                         {"title": "Altair 8800 laboratory", "altair_instructions": z80_instructions("8080"),
                          "stops": altair_stops(ALTAIR_PANEL.read_text())})
    game_boy_lab = machine_guide(GAME_BOY, "Sharp SM83", "Game Boy",
                                 "Press Left and follow four Tetris blocks from the joypad to the LCD.")
    site.render_template("game-boy-laboratory.html", f"{game_boy_lab}index.html",
                         {"game_boy_url": MACHINES[GAME_BOY], "color_url": MACHINES[GAME_BOY_COLOR], "title": "Game Boy laboratory",
                          "sm83_instructions": z80_instructions("sm83"),
                          "walkthrough": game_boy_walkthrough(GAME_BOY.read_text())})
    machine_guide(GAME_BOY_COLOR, "Sharp SM83", "Game Boy Color",
                  "Follow a dot from two banks of video RAM to the colour LCD.", laboratory=game_boy_lab)
    bbc_lab = machine_guide(BBC, "MOS 6502", "BBC Micro",
                            "Follow a keystroke into BBC BASIC and a program out to cassette on the Model B.")
    site.render_template("bbc-laboratory.html", f"{bbc_lab}index.html",
                         {"bbc_url": MACHINES[BBC], "title": "BBC Micro Model B laboratory",
                          "instructions": catalogue["instructions"],
                          "guide": bbc_walkthrough(BBC.read_text())})
    c64_lab = machine_guide(C64, "MOS 6510", "Commodore 64",
                            "Trace PRINT 6*7 to the VIC-II display and play a SID tone in BASIC.")
    machine_guide(C1541, "MOS 6502", "Commodore 1541",
                  "Follow a disk byte through the drive’s 6502 and the serial bus into BASIC.", laboratory=c64_lab)
    c64_source = C64.read_text()
    site.render_template("c64-laboratory.html", f"{c64_lab}index.html",
                         {"c64_url": MACHINES[C64], "title": "Commodore 64 laboratory",
                          "instructions": catalogue["instructions"], "guide": c64_walkthrough(c64_source),
                          "elite": {key: c64_walkthrough(c64_source, key) for key in ("loader", "ordinary", "flight", "save", "reload")},
                          "ultima": {key: c64_walkthrough(c64_source, key) for key in ("begin", "turn", "party", "journey", "destiny")},
                          "tone": c64_tone(c64_source), "disk": c64_disk(c64_source)})
    spectrum_lab = machine_guide(SPECTRUM, "Zilog Z80", "Spectrum",
                                 "Explore the Spectrum keyboard and display, then run Sinclair BASIC in the laboratory.")
    spectrum_source = SPECTRUM.read_text()
    site.render_template("spectrum-laboratory.html", f"{spectrum_lab}index.html",
                         {"spectrum_url": MACHINES[SPECTRUM], "title": "ZX Spectrum 48K laboratory",
                          "spectrum_instructions": z80_instructions("z80"),
                          "spectrum_stops": {name: spectrum_lab_stops(spectrum_source, name)
                                             for name in ("PRINT", "POKE", "BEEP", "SAVE", "LOAD", "RUN",
                                                          "Elite save", "Elite reload")}})
    coco_lab = machine_guide(COCO, "Motorola 6809", "CoCo",
                             "Explore the TRS-80 Color Computer's executable specification and run Color BASIC in its laboratory.")
    coco_instructions = json.loads(subprocess.run(["node", "site/coco-instructions.ts"], cwd=ROOT,
                                                  check=True, capture_output=True, text=True).stdout)
    site.render_template("coco-laboratory.html", f"{coco_lab}index.html",
                         {"coco_url": MACHINES[COCO], "title": "Color Computer laboratory", "coco_instructions": coco_instructions,
                          "coco_rom_guides": coco_annotations(COCO.read_text(), coco_instructions["romImages"], coco_instructions)})
    mac_lab = machine_guide(MAC128K, "Motorola 68000", "Macintosh",
                            "Boot the original Macintosh 128K and open System Disk in Finder.")
    mac_source = MAC128K.read_text()
    site.render_template("mac128k-laboratory.html", f"{mac_lab}index.html",
                         {"mac_url": MACHINES[MAC128K], "title": "Macintosh 128K and 512K laboratory",
                          "mac_stops": mac_lab_stops(mac_source), "mac_toolbox": mac_toolbox_traps(mac_source),
                          "mac_files": mac_file_traps(mac_source),
                          "mac_opcodes": json.loads(subprocess.run(["node", "site/mac-instructions.ts"], cwd=ROOT,
                                                                   check=True, capture_output=True, text=True).stdout)})
    xt_lab = machine_guide(XT, "Intel 8088", "XT",
                           "Explore the IBM PC/XT’s executable specification and boot its laboratory into ROM BASIC or DOS.")
    software = xt_software_walkthroughs(XT.with_name("pc-xt-ega.md").read_text(),
                                        XT.with_name("pc-xt-ega-fixed.md").read_text(),
                                        (ROOT / "docs/software/elite-xt.md").read_text(),
                                        (ROOT / "docs/software/ultima-iv-xt.md").read_text(),
                                        (ROOT / "docs/machines/pc-xt-ultima-v.md").read_text())
    profiles = {("cga", False): "cga", ("ega", False): "ega",
                ("cga", True): "fixed", ("ega", True): "ega-fixed"}

    def xt_path(display, fixed):
        profile = profiles[display, fixed]
        return xt_lab if profile == "cga" else f"{xt_lab}{profile}/"

    for (display, fixed), profile in profiles.items():
        xt_catalogue = json.loads(subprocess.run(["node", "site/xt-instructions.ts", profile], cwd=ROOT,
                                                 check=True, capture_output=True, text=True).stdout)
        adapter = XT.with_name("pc-xt-fixed.md").read_text() if fixed else None
        label = display.upper() + (" + fixed disk" if fixed else "")
        site.render_template("xt-laboratory.html", f"{xt_path(display, fixed)}index.html",
                             {"xt_url": MACHINES[XT], "xt_profile": profile, "xt_label": label,
                              "ega": display == "ega", "fixed": fixed,
                              "cga_url": xt_path("cga", fixed), "ega_url": xt_path("ega", fixed),
                              "floppy_url": xt_path(display, False), "fixed_url": xt_path(display, True),
                              "title": f"IBM PC/XT laboratory · {label}", "xt_catalogue": xt_catalogue,
                              "xt_rom_guide": xt_annotations(XT.read_text(), xt_catalogue, adapter),
                              "software_walkthroughs": [t for t in software if t.get("adapter", profile) == profile]})
    loading_source = SITE / "content/basic-loading.md"
    loading = Markup(lesson_markdown(loading_source, base).convert(loading_source.read_text()))
    for index, lesson in enumerate(lessons):
        template, content = f"{lesson['slug']}.html", {}
        if lesson["slug"] in basic_lessons:
            chapter = basic_lessons[lesson["slug"]]
            source = BASIC_LESSONS / f"{lesson['slug']}.md"
            if chapter["title"] != lesson["title"]:
                raise ValueError(f"{source}: title differs from the lesson catalogue")
            markdown = lesson_markdown(source, base, chapter["sessions"])
            template = "basic-lesson.html"
            content = {
                "introduction": Markup(markdown.convert(chapter["introduction"])),
                "content": Markup(markdown.reset().convert(chapter["body"])),
                "loading": loading,
                "source_url": f"{REPOSITORY}/blob/main/{source.relative_to(ROOT)}",
            }
        site.render_template(template, f"{lesson['url']}index.html", {
            **content, "summary": lesson["summary"],
            "title": lesson["title"],
            "previous_lesson": lessons[index - 1] if index else None,
            "next_lesson": lessons[index + 1] if index + 1 < len(lessons) else None,
        })
    site.render_template("learn.html", "learn/index.html", {"title": "All lessons"})
    site.render_template("home.html", "index.html", {
        "title": "Computers, from the instruction up",
        "hero_diagram": diagram(state_diagram(chapters[0]["state"], width=400), "8008-state-compact"),
    })
    check_site(site.output_dir, base)
    print(f"Built home + lesson index + {len(lessons)} introductory lessons + {len(chapters)} CPU chapters + {len(MACHINES)} machine guides + Altair, Apple II, BBC Micro, CoCo, Commodore 64, XT, Macintosh, Spectrum and Game Boy laboratories in {site.output_dir} (base {base}).")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", type=site_base, default="/", help="URL path prefix, including both slashes")
    build(parser.parse_args().base)
