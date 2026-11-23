"""Self-checks for programme.json.

Usage (repo root):
    python -I tools/programme-extract/check.py \
        sources/bo/maths-specialite-terminale-2019/programme.pdf \
        sources/bo/maths-specialite-terminale-2019/programme.json

Hard failures exit 1. "REVIEW" lines are lists for a human to read, not failures.
"""
import collections
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import build  # noqa: E402

TYPES = {"theme", "chapter", "introduction", "notion", "expected-skill", "demonstration",
         "algorithm-example", "extension", "repere"}
LEAF_TYPES = TYPES - {"theme", "chapter", "introduction"}
KEYS = {"code", "type", "wording", "page", "transcribed", "children"}
# Characters that must only appear inside $...$ once the patches are applied.
MATH_CHARS = set("ƒ∞↦⩽⩾≤≥ℝℤℬ○×≠∈⊂⋂⋃∀∃±π←│αĀ𝒫𝓁𝚺\\{}[]=+<>")
PROSE_OK = re.compile(r"[A-Za-zÀ-ÖØ-öø-ÿŒœ0-9 \n.,;:!?()«»’'\"/…°–-]")


def walk(nodes, parent=None):
    for node in nodes:
        yield node, parent
        yield from walk(node.get("children", []), node)


def outside_math(wording):
    return "".join(re.split(r"\$[^$]*\$", wording))


def words(text):
    return re.findall(r"[A-Za-zÀ-ÖØ-öø-ÿŒœ]{4,}", text)


def main():
    pdf_path, json_path = sys.argv[1], sys.argv[2]
    sys.stdout.reconfigure(encoding="utf-8")
    errors, review = [], []
    with open(json_path, encoding="utf-8") as f:
        doc = json.load(f)
    nodes = list(walk(doc["nodes"]))

    codes = collections.Counter(n["code"] for n, _ in nodes)
    errors += [f"duplicate code {c}" for c, k in codes.items() if k > 1]
    for node, parent in nodes:
        code = node["code"]
        if set(node) - KEYS or not {"code", "type", "wording", "page", "transcribed"} <= set(node):
            errors.append(f"{code}: bad keys {sorted(node)}")
        if node["type"] not in TYPES:
            errors.append(f"{code}: bad type")
        if not isinstance(node["page"], int) or not 5 <= node["page"] <= 21:
            errors.append(f"{code}: bad page")
        if not isinstance(node["transcribed"], bool):
            errors.append(f"{code}: transcribed not boolean")
        if parent and not code.startswith(parent["code"] + "."):
            errors.append(f"{code}: not under {parent['code']}")
        if parent and node["page"] < parent["page"]:
            errors.append(f"{code}: page before parent")
        wording = node["wording"]
        if not wording.strip() or wording != wording.strip() or "  " in wording:
            errors.append(f"{code}: empty or badly spaced wording")
        if wording.count("$") % 2 or "$$" in wording:
            errors.append(f"{code}: unbalanced or empty $")
        if "[[ILLISIBLE]]" in wording:
            review.append(f"{code}: ILLISIBLE")
        if node["transcribed"] != ("$" in wording):
            errors.append(f"{code}: transcribed flag does not match presence of a formula")
        prose = outside_math(wording)
        bad = sorted({c for c in prose if c in MATH_CHARS or not PROSE_OK.match(c)})
        if bad:
            errors.append(f"{code}: characters outside formulas {[hex(ord(c)) for c in bad]}")
        for m in re.finditer(r"(?<![\w’'-])([A-Za-z])(?![\w’'])", prose):
            if m.group(1) not in "ay":       # French words "a", "y" are checked by eye below
                review.append(f"{code}: lone letter {m.group(1)!r} in "
                              f"...{prose[max(0, m.start() - 25):m.end() + 15]}...")
            else:
                review.append(f"{code}: word {m.group(1)!r} in "
                              f"...{prose[max(0, m.start() - 25):m.end() + 15]}...")
        for m in re.finditer(r"(?<![\w,])\d+(?![\w,])", prose):
            review.append(f"{code}: number {m.group(0)} in "
                          f"...{prose[max(0, m.start() - 25):m.end() + 15]}...")

    # Bullets per page in the extraction against leaf nodes per page.
    bullets, started = collections.Counter(), False
    for page, line in build.page_lines(pdf_path):
        if page >= 5 and line.strip() == "Programme":
            started = True
        elif started and line.strip().startswith(build.BULLET):
            bullets[page] += 1
    leaves = collections.Counter(n["page"] for n, _ in nodes if n["type"] in LEAF_TYPES)
    for page in sorted(set(bullets) | set(leaves)):
        if bullets[page] != leaves[page]:
            review.append(f"page {page}: {bullets[page]} bullets in the PDF text, "
                          f"{leaves[page]} leaf nodes")
    print(f"bullets in PDF text: {sum(bullets.values())}, leaf nodes: {sum(leaves.values())}")

    # Prose words must survive the patches unchanged.
    raw_builder = build.Builder()
    started = False
    for page, line in build.page_lines(pdf_path):
        if page >= 5 and line.strip() == "Programme":
            started = True
        elif started:
            raw_builder.feed(page, line)
    raw = {n["code"]: n for n, _ in walk([build.finish(n, True, set()) for n in raw_builder.nodes])}
    if set(raw) != set(codes):
        errors.append("codes differ from a raw rebuild")
    for node, _ in nodes:
        final = collections.Counter(words(outside_math(node["wording"])))
        source = collections.Counter(words(raw[node["code"]]["wording"]))
        added, lost = final - source, source - final
        if added:
            errors.append(f"{node['code']}: words not in the extraction {dict(added)}")
        if lost:
            review.append(f"{node['code']}: extraction words now inside formulas {dict(lost)}")

    by_type = collections.Counter(n["type"] for n, _ in nodes)
    print("nodes by type:", dict(by_type))
    print("transcribed:", sum(n["transcribed"] for n, _ in nodes), "of", len(nodes))
    for theme in doc["nodes"]:
        chapters = [c for c in theme.get("children", []) if c["type"] == "chapter"]
        print(f"  {theme['code']}: {len(chapters)} chapters")
    for line in review:
        print("REVIEW", line)
    for line in errors:
        print("ERROR", line)
    print("OK" if not errors else f"{len(errors)} errors")
    sys.exit(1 if errors else 0)


if __name__ == "__main__":
    main()
