import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { formulaHtml, plainText, splitMaths } from "../src/app/maths-parts.ts";
import { Maths } from "../src/app/maths.tsx";

describe("a wording as plain text, for a label or a title", () => {
  test.each([
    ["Établir la convergence d’une suite.", "Établir la convergence d’une suite."],
    ["La suite $(u_n)$ tend vers $+\\infty$.", "La suite (u n) tend vers +∞."],
    ["Limite de $\\frac{n+1}{n}$", "Limite de (n+1)/(n)"],
    ["$u_{n+1} = 2u_n + 1$", "u n+1 = 2u n + 1"],
    ["$2 \\times 3 \\leq 7$", "2 × 3 ≤ 7"],
    ["Dérive $\\sqrt{x}$ et $x^{2}$", "Dérive racine de (x) et x^2"],
    ["$\\alpha \\to 0$", "alpha → 0"],
    ["Coûte 5 $ et 10 $", "Coûte 5 $ et 10 $"],
    ["$\\lim\\limits_{x \\to 0} f(x)$", "lim x → 0 f(x)"],
  ])("%j reads %j", (wording, plain) => {
    expect(plainText(wording)).toBe(plain);
  });
});

const text = (value: string) => ({ kind: "text", value });
const formula = (value: string) => ({ kind: "formula", value });

describe("splitting a text into plain parts and formulas", () => {
  test("a text without dollars is one plain part", () => {
    expect(splitMaths("Établir la convergence d’une suite.")).toEqual([
      text("Établir la convergence d’une suite."),
    ]);
  });

  test("an empty text has no parts", () => {
    expect(splitMaths("")).toEqual([]);
  });

  test("what stands between two dollars is a formula, without its dollars", () => {
    expect(splitMaths("La suite $(u_n)$ tend vers $+\\infty$.")).toEqual([
      text("La suite "),
      formula("(u_n)"),
      text(" tend vers "),
      formula("+\\infty"),
      text("."),
    ]);
  });

  test("a text may be one formula, or start and end with one", () => {
    expect(splitMaths("$2$")).toEqual([formula("2")]);
    expect(splitMaths("$a$ ou $b$")).toEqual([formula("a"), text(" ou "), formula("b")]);
  });

  test("a dollar that is never closed stays plain text", () => {
    expect(splitMaths("Un prix de 5 $ par mois")).toEqual([text("Un prix de 5 $ par mois")]);
    expect(splitMaths("$x$ coûte 3 $")).toEqual([formula("x"), text(" coûte 3 $")]);
  });

  test("an escaped dollar is a dollar sign, not the start of a formula", () => {
    expect(splitMaths("Il paie 5 \\$ puis 3 \\$.")).toEqual([text("Il paie 5 $ puis 3 $.")]);
    expect(splitMaths("\\$ et $x$")).toEqual([text("$ et "), formula("x")]);
  });

  test("an escaped dollar inside a formula does not close it", () => {
    expect(splitMaths("$5\\$ + x$ fin")).toEqual([formula("5\\$ + x"), text(" fin")]);
  });

  test("an empty formula is left as the two dollars it is", () => {
    expect(splitMaths("vide : $$ ici")).toEqual([text("vide : $$ ici")]);
    expect(splitMaths("$ $")).toEqual([text("$ $")]);
    expect(splitMaths("$$ puis $x$")).toEqual([text("$$ puis "), formula("x")]);
  });

  test("a dollar next to a space is a price, not a formula", () => {
    expect(splitMaths("5 $ et 10 $")).toEqual([text("5 $ et 10 $")]);
    expect(splitMaths("Entre 5 $ et 10 $ : $x$.")).toEqual([
      text("Entre 5 $ et 10 $ : "),
      formula("x"),
      text("."),
    ]);
  });

  test("a formula opens on a dollar followed by no space, and closes on one preceded by none", () => {
    expect(splitMaths("$ x$ et $x $")).toEqual([text("$ x$ et $x $")]);
    expect(splitMaths("$a + b$")).toEqual([formula("a + b")]);
    // The first candidate to close is preceded by a space: the next one closes.
    expect(splitMaths("$a $ b$ fin")).toEqual([formula("a $ b"), text(" fin")]);
    expect(splitMaths("coûte 3 $ pour $n$ objets")).toEqual([
      text("coûte 3 $ pour "),
      formula("n"),
      text(" objets"),
    ]);
  });

  test("every formula of the transcribed maths programme is recognised", () => {
    const programme = JSON.parse(
      readFileSync("sources/bo/maths-specialite-terminale-2019/programme.json", "utf8"),
    ) as { nodes: Node[] };
    type Node = { wording: string; children?: Node[] };
    const wordings: string[] = [];
    const walk = (nodes: Node[]) => {
      for (const node of nodes) {
        wordings.push(node.wording);
        walk(node.children ?? []);
      }
    };
    walk(programme.nodes);

    const dollars = wordings.join("").split("$").length - 1;
    const formulas = wordings
      .flatMap((wording) => splitMaths(wording))
      .filter((part) => part.kind === "formula");
    expect(dollars).toBeGreaterThan(100);
    expect(formulas).toHaveLength(dollars / 2);
    // No dollar is left over in the plain text either.
    for (const wording of wordings) {
      for (const part of splitMaths(wording)) {
        if (part.kind === "text") expect(part.value).not.toContain("$");
      }
    }
  });

  test("markup in the text stays text: it is never part of a formula or of the page's HTML", () => {
    expect(splitMaths("<script>alert(1)</script> et $x$")).toEqual([
      text("<script>alert(1)</script> et "),
      formula("x"),
    ]);
  });
});

describe("rendering a formula", () => {
  test("a formula becomes KaTeX markup, with MathML for screen readers", () => {
    const html = formulaHtml("\\frac{2n+1}{n}");

    expect(html).toContain('class="katex"');
    expect(html).toContain("<math");
    expect(html).toContain("mfrac");
  });

  test("the page gives a screen reader the formula as MathML, and hides the drawing from it", () => {
    const html = renderToStaticMarkup(
      createElement(Maths, { text: "La suite $u_n = \\frac{1}{n}$ tend vers $0$." }),
    );

    // The plain text stays text, around the two formulas.
    expect(html.startsWith("La suite <span")).toBe(true);
    expect(html.endsWith("</span>.")).toBe(true);
    // Each formula: MathML first, which a screen reader reads; then the
    // drawn HTML, hidden from it so that the formula is not read twice.
    const formulas = html.match(/<span class="maths">/g) ?? [];
    expect(formulas).toHaveLength(2);
    expect(html.match(/<span class="katex-mathml"><math xmlns="[^"]*MathML">/g)).toHaveLength(2);
    expect(html.match(/<span class="katex-html" aria-hidden="true">/g)).toHaveLength(2);
    expect(html.indexOf("katex-mathml")).toBeLessThan(html.indexOf("katex-html"));
    // The first one: u, index n, equals, the fraction 1 over n. The source
    // goes with it as an annotation.
    expect(html).toContain(
      "<msub><mi>u</mi><mi>n</mi></msub><mo>=</mo><mfrac><mn>1</mn><mi>n</mi></mfrac>",
    );
    expect(html).toContain(
      '<annotation encoding="application/x-tex">u_n = \\frac{1}{n}</annotation>',
    );
    // Nothing of the MathML is hidden from assistive technology.
    expect(html).not.toMatch(/<math[^>]*aria-hidden/);
    expect(html).not.toMatch(/katex-mathml[^>]*aria-hidden/);
  });

  test("markup inside a formula comes out inert", () => {
    const html = formulaHtml("<script>alert(1)</script><img src=x onerror=alert(1)>");

    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
  });

  test("a command that could carry a link or raw HTML is not trusted", () => {
    const html = formulaHtml("\\href{javascript:alert(1)}{x} \\htmlData{onclick=alert(1)}{y}");

    expect(html).not.toContain("<a ");
    expect(html).not.toContain("javascript:alert(1)\"");
    expect(html).not.toContain("data-onclick");
  });

  test("a formula cannot draw a box larger than 20em, however large it asks", () => {
    const html = formulaHtml("\\rule{9999em}{9999em}");
    // The source stays in the MathML annotation, for screen readers.
    const drawn = html.replace(/<annotation[\s\S]*?<\/annotation>/, "");

    expect(drawn).not.toContain("9999");
    // The rule's width and height are both cut to 20em.
    expect(html.match(/20em/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  });

  test("a macro that expands without end is shown as its source, not run", () => {
    const html = formulaHtml("\\def\\a{\\a\\a}\\a");

    expect(html).not.toContain('class="katex"');
  });

  test("LaTeX that KaTeX cannot read is shown as its source, not thrown", () => {
    const html = formulaHtml("\\frac{1}{");

    expect(html).toContain("\\frac{1}{");
    expect(html).not.toContain('class="katex"');
  });
});
