"""Build sources/bo/maths-specialite-terminale-2019/programme.json from the official PDF.

Usage (from the repo root, with a Python that has pypdf; -I because the PDF is untrusted input):
    python -I tools/programme-extract/build.py \
        sources/bo/maths-specialite-terminale-2019/programme.pdf \
        sources/bo/maths-specialite-terminale-2019/programme.json [--raw]

Structure (themes, chapters, labelled lists, bullets, pages) is parsed from the pypdf text
extraction. Formulas and italic variables, which the extraction mangles, come from
patches.py: substring replacements transcribed by eye from the rendered pages.
--raw skips the patches and writes the untouched extraction per node (used to write patches).
"""
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # -I drops the script directory

from pypdf import PdfReader  # noqa: E402

from patches import PARAGRAPH_STARTS, PATCHES  # noqa: E402

BULLET = " "    # dash bullet (Symbol font)
HEADING = " "   # round bullet in front of section headings

THEMES = {
    "Algèbre et géométrie": "AG",
    "Analyse": "AN",
    "Probabilités": "PR",
    "Algorithmique et programmation": "AL",
    "Vocabulaire ensembliste et logique": "VL",
}
TITLED_BLOCKS = {"Objectifs", "Histoire des mathématiques"}
LABELS = [
    (re.compile(r"^Contenus$"), "notion", "C"),
    (re.compile(r"^Capacités? attendues?$"), "expected-skill", "K"),
    (re.compile(r"^Démonstrations?$"), "demonstration", "D"),
    (re.compile(r"^Exemples? d’algorithme$"), "algorithm-example", "E"),
    (re.compile(r"^Approfondissements? possibles?$"), "extension", "A"),
]
# Bold sub-headings that are not preceded by the round bullet.
PLAIN_CHAPTERS = {"Notion de liste"}
# Themes whose dash bullets, outside any labelled list, are items in their own right.
UNLABELLED_BULLETS = {"VL": ("expected-skill", "K")}

HEAD = {
    "key": "maths-specialite-terminale-2019",
    "subject": "maths-specialite",
    "track": "generale",
    "level": "terminale",
    "title": None,
    "boReference": "BO spécial n° 8 du 25 juillet 2019",
    "nor": "MENE1921246A",
    "sourceUrl": "https://eduscol.education.fr/document/24568/download",
    "firstSchoolYear": 2020,
    "lastSchoolYear": 2026,
}


def page_lines(pdf_path):
    reader = PdfReader(pdf_path)
    for number, page in enumerate(reader.pages, start=1):
        for line in (page.extract_text() or "").split("\n"):
            yield number, line


def squeeze(text):
    return re.sub(r"\s+", " ", text.replace(" ", " ")).strip()


def join(lines):
    out = ""
    for line in lines:
        line = line.strip()
        if not out:
            out = line
        elif out.endswith("-"):      # compounds split at their own hyphen (Ibn al-/Haytham)
            out += line
        else:
            out += " " + line
    return out


class Builder:
    def __init__(self):
        self.nodes = []
        self.theme = None
        self.chapter = None
        self.container = None      # theme or chapter receiving children
        self.label = None          # (type, letter) of the active labelled list
        self.open = None           # node whose text is being accumulated
        self.block = None          # titled introduction block being accumulated
        self.counters = {}

    def number(self, parent, letter):
        key = (parent["code"], letter)
        self.counters[key] = self.counters.get(key, 0) + 1
        return self.counters[key]

    def add(self, parent, type_, letter, page, first_line, prefix=""):
        node = {"code": f"{parent['code']}.{letter}{self.number(parent, letter)}",
                "type": type_, "page": page,
                "_lines": [first_line] if first_line else [], "_paras": [], "_prefix": prefix,
                "children": []}
        parent["children"].append(node)
        self.open = node
        return node

    def new_theme(self, title, page):
        self.theme = {"code": THEMES[title], "type": "theme", "page": page,
                      "_lines": [title], "_paras": [], "_prefix": "", "children": []}
        self.nodes.append(self.theme)
        self.chapter, self.container = None, self.theme
        self.label, self.open, self.block = None, None, None

    def new_chapter(self, title, page):
        self.chapter = {"code": f"{self.theme['code']}.{self.number(self.theme, '')}",
                        "type": "chapter", "page": page,
                        "_lines": [title], "_paras": [], "_prefix": "", "children": []}
        self.theme["children"].append(self.chapter)
        self.container = self.chapter
        self.label, self.open, self.block = None, None, None

    def feed(self, page, raw):
        line = raw.strip()
        if not line or line.startswith("© Ministère"):
            return
        if line in THEMES:
            return self.new_theme(line, page)
        if self.theme is None:
            return
        if line.startswith(HEADING):
            title = line[len(HEADING):].strip()
            if title in TITLED_BLOCKS:
                self.chapter, self.container, self.label = None, self.theme, None
                self.block = self.add(self.theme, "introduction", "I", page, None,
                                      prefix=title + " : ")
                self.block["_fresh"] = True
            else:
                self.new_chapter(title, page)
            return
        if line in PLAIN_CHAPTERS:
            return self.new_chapter(line, page)
        for pattern, type_, letter in LABELS:
            if pattern.match(squeeze(line)):
                self.label, self.open, self.block = (type_, letter), None, None
                return
        if line.startswith(BULLET):
            text = line[len(BULLET):]
            if self.label:
                self.add(self.container, self.label[0], self.label[1], page, text)
            elif self.theme["code"] in UNLABELLED_BULLETS and self.chapter is None:
                type_, letter = UNLABELLED_BULLETS[self.theme["code"]]
                self.block = None
                self.add(self.container, type_, letter, page, text)
            else:                      # run-in list inside a prose paragraph
                (self.block or self.open)["_lines"].append(text)
            return
        if self.open is not None and self.open["type"] != "introduction":
            self.open["_lines"].append(line)       # continuation of a bullet
            return
        # prose
        starts = any(p == page and line.startswith(s) for p, s in PARAGRAPH_STARTS)
        if self.block is not None:                 # titled block: one node, paragraphs kept
            if self.block.pop("_fresh", False):
                self.block["page"] = page
            elif starts:
                self.block["_paras"].append(self.block["_lines"])
                self.block["_lines"] = []
            self.block["_lines"].append(line)
        elif self.open is None or starts:
            self.add(self.container, "introduction", "I", page, line)
        else:
            self.open["_lines"].append(line)


def wrap_variables(wording, letters):
    """Put standalone letters (k, n-uplet...) between dollars, leaving $...$ spans alone."""
    parts = re.split(r"(\$[^$]*\$)", wording)
    for letter in letters:
        pattern = re.compile(rf"(?<![\w’'$\\]){re.escape(letter)}(?![\w’'$])")
        if not any(pattern.search(p) for p in parts[::2]):
            raise SystemExit(f"variable {letter!r} not found in {wording!r}")
        parts[::2] = [pattern.sub(lambda m: f"${letter}$", p) for p in parts[::2]]
    return "".join(parts)


def finish(node, raw, used):
    paras = node.pop("_paras") + [node.pop("_lines")]
    wording = node.pop("_prefix") + "\n".join(squeeze(join(p)) for p in paras if p)
    patched = False
    used.add(node["code"])
    if not raw:
        for old, new in PATCHES.get(node["code"], []):
            before = wording
            if old == "var:":            # italic single-letter variables, outside formulas
                wording = wrap_variables(wording, new.split())
            elif old.startswith("re:"):
                wording = re.sub(old[3:], lambda m: new, wording)
            else:
                wording = wording.replace(old, new)
            if wording == before:
                raise SystemExit(
                    f"patch for {node['code']} does not apply: {old!r}\n in {wording!r}")
            patched = True
    children = node.pop("children")
    ordered = {"code": node["code"], "type": node["type"], "wording": wording,
               "page": node["page"], "transcribed": patched}
    if children:
        ordered["children"] = [finish(c, raw, used) for c in children]
    return ordered


def main():
    pdf_path, out_path = sys.argv[1], sys.argv[2]
    raw = "--raw" in sys.argv
    builder = Builder()
    title_lines, in_programme = [], False
    lines = list(page_lines(pdf_path))
    for i, (page, line) in enumerate(lines):
        if page == 1 and not title_lines and line.strip().startswith("Programme de spécialité"):
            title_lines = [line, lines[i + 1][1]]
        if page >= 5 and line.strip() == "Programme":
            in_programme = True
            continue
        if in_programme:
            builder.feed(page, line)
    used = set()
    doc = dict(HEAD, title=squeeze(join(title_lines)))
    doc["nodes"] = [finish(n, raw, used) for n in builder.nodes]
    unknown = set(PATCHES) - used
    if unknown:
        raise SystemExit(f"patches for unknown codes: {sorted(unknown)}")
    with open(out_path, "w", encoding="utf-8", newline="\n") as f:
        json.dump(doc, f, ensure_ascii=False, indent=2)
        f.write("\n")


if __name__ == "__main__":
    main()
