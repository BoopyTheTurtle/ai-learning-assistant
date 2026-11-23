# programme-extract

These scripts turn `sources/bo/maths-specialite-terminale-2019/programme.pdf` into
`programme.json` beside it. The JSON covers the part headed "Programme" (PDF pages 5 to
21) and omits the Préambule.

## Run

From the repo root, with a Python that has `pypdf` (`-I` because the PDF is untrusted
input, `-B` to keep `__pycache__` out of the repo):

    python -I -B tools/programme-extract/build.py sources/bo/maths-specialite-terminale-2019/programme.pdf sources/bo/maths-specialite-terminale-2019/programme.json
    python -I -B tools/programme-extract/check.py sources/bo/maths-specialite-terminale-2019/programme.pdf sources/bo/maths-specialite-terminale-2019/programme.json

`build.py` fails if a patch no longer applies. `check.py` exits 1 on an error and prints
`REVIEW` lines for a human to read.

## What the script does

`build.py` reads the pypdf text extraction and derives the tree from it: themes,
chapters, labelled lists, one node per bullet, and the page where each node starts. All
prose comes from the extraction. The script joins wrapped lines with one space, collapses
repeated spaces, and drops page footers and bullet glyphs.

## What a person transcribed

pypdf mangles every formula and loses italics, so `patches.py` holds two hand-made
tables, both read from page images rendered at 160 to 230 dpi.

- `PATCHES` replaces the damaged span of a wording with LaTeX between dollars: formulas,
  Greek letters, and single italic letters used as variables. A patched node carries
  `"transcribed": true`; 88 of 263 nodes do.
- `PARAGRAPH_STARTS` lists the lines that open a paragraph of running prose, since the
  extraction carries no paragraph marks.

Every other word is the extraction's. `check.py` proves it: outside `$...$`, a wording
contains only words found in the unpatched extraction of the same node.

## Choices

- "Objectifs" and "Histoire des mathématiques" each become one `introduction` node. Its
  wording starts with the heading and " : ", and `\n` separates its paragraphs.
- Untitled prose becomes one `introduction` node per paragraph.
- The two dash items in the "Objectifs" of "Algèbre et géométrie" finish a sentence, so
  they stay in that paragraph.
- "Algorithmique et programmation" has one bold sub-heading, "Notion de liste", which
  becomes its only chapter.
- "Vocabulaire ensembliste et logique" has no chapter. Its closing list hangs under the
  theme as `expected-skill` nodes, after an `introduction` node holding the lead-in
  "Les élèves apprennent en situation à :".
- Formulas keep what is printed, with one normalisation: a space the PDF leaves between
  a formula and the punctuation after it is removed.
- Typos in the source stay as printed.
