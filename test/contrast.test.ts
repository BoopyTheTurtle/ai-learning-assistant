import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

// The colours of the site, read from the one block of globals.css that
// declares them, and held to WCAG 2.1 AA pair by pair. A new colour, or a
// new place where two meet, is added to the lists below.

const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
const root = css.match(/:root\s*\{([^}]*)\}/)![1]!;
const colours = Object.fromEntries(
  [...root.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6});/g)].map((match) => [match[1]!, match[2]!]),
);

/** The relative luminance of a colour, as WCAG 2.1 defines it. */
function luminance(hex: string): number {
  const [red, green, blue] = [1, 3, 5].map((at) => {
    const channel = parseInt(hex.slice(at, at + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
}

function contrast(first: string, second: string): number {
  const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (light! + 0.05) / (dark! + 0.05);
}

const colourOf = (name: string): string => {
  const value = colours[name];
  if (!value) throw new Error(`globals.css declares no --${name}`);
  return value;
};

/** Text and what it is written on. */
const TEXT: [string, string, string][] = [
  ["text", "bg", "body text"],
  ["text", "tint", "text in a boxed note"],
  ["text", "key", "a key of the maths keypad"],
  ["text", "note", "a formula transcribed by hand"],
  ["muted", "bg", "secondary text"],
  ["muted", "tint", "secondary text in a boxed note"],
  ["muted", "note", "secondary text on a transcribed formula"],
  ["accent", "bg", "a link, a secondary button"],
  ["accent", "tint", "a link in a boxed note"],
  ["on-accent", "accent", "a button, a primary link"],
  ["accent", "note", "a link, or the state À revoir, on a transcribed formula"],
  ["error", "bg", "an error message"],
  ["error", "tint", "an error message in a boxed note"],
  ["error", "note", "an error message on a transcribed formula"],
  ["ok", "bg", "the state Solide"],
  ["ok", "tint", "the state Solide in a boxed note"],
  ["ok", "note", "the state Solide on a transcribed formula"],
  ["warn", "bg", "the state Fragile"],
  ["warn", "tint", "the state Fragile in a boxed note"],
  ["warn", "note", "the state Fragile on a transcribed formula"],
  ["disabled-text", "disabled-bg", "a control that cannot be used yet"],
];

/** Borders of controls, focus outlines, and marks that carry meaning. */
const MARKS: [string, string, string][] = [
  ["border", "bg", "the border of a field"],
  ["border", "key", "the border of a key"],
  ["border", "disabled-bg", "the dashed border of a disabled control"],
  ["accent", "bg", "the focus outline, the border of a secondary button"],
  ["accent", "tint", "the focus outline in a boxed note"],
  ["accent", "note", "the focus outline on a transcribed formula"],
  ["note-border", "bg", "the outline of a transcribed formula"],
  ["note-border", "note", "the outline of a transcribed formula, from inside"],
  ["border", "tint", "the border of a field in a boxed note"],
  ["border", "note", "the border of a box on a transcribed formula"],
  ["ok", "bg", "the disc of a right answer"],
  ["error", "bg", "the disc of a wrong answer, the rule beside student flags"],
  ["on-accent", "ok", "the tick on its disc"],
  ["on-accent", "error", "the cross on its disc"],
  ["text", "bg", "the frame of the message for a student in distress"],
];

describe("the contrast formula", () => {
  test("gives the reference values of WCAG", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#ffffff", "#ffffff")).toBe(1);
    // The lightest grey that passes for text on white.
    expect(contrast("#767676", "#ffffff")).toBeCloseTo(4.54, 2);
    expect(contrast("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
  });
});

describe("the colours of globals.css", () => {
  test("are all declared in one block, and nowhere else", () => {
    const rest = css.replace(/:root\s*\{[^}]*\}/, "");
    expect(rest.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([]);
    expect(rest).not.toMatch(/\brgba?\(|\bhsla?\(/);
    // A dimmed control would escape every check below.
    expect(rest).not.toMatch(/\bopacity\s*:/);
  });

  test.each(TEXT)("--%s on --%s reaches 4.5:1 (%s)", (foreground, background) => {
    expect(contrast(colourOf(foreground), colourOf(background))).toBeGreaterThanOrEqual(4.5);
  });

  test.each(MARKS)("--%s against --%s reaches 3:1 (%s)", (foreground, background) => {
    expect(contrast(colourOf(foreground), colourOf(background))).toBeGreaterThanOrEqual(3);
  });

  test("no page or component names a colour of its own", () => {
    const sources = readdirSync(new URL("../src/app/", import.meta.url), {
      recursive: true,
      encoding: "utf8",
    }).filter((name) => /\.tsx?$/.test(name));
    expect(sources.length).toBeGreaterThan(50);
    // The theme colour of the layout and the manifest is the accent, and the
    // manifest's background the page's: a browser reads them before any CSS.
    const allowed = [colourOf("accent"), colourOf("bg")];
    for (const name of sources) {
      const source = readFileSync(new URL(`../src/app/${name}`, import.meta.url), "utf8");
      const named = (source.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).filter(
        (colour) => !allowed.includes(colour.toLowerCase()),
      );
      expect(named, name).toEqual([]);
    }
  });

  test("the verdict's disc and its mark take the declared colours", () => {
    expect(css).toMatch(/\.verdict-right\s*\{\s*fill: var\(--ok\);/);
    expect(css).toMatch(/\.verdict-wrong\s*\{\s*fill: var\(--error\);/);
    expect(css).toMatch(/\.verdict-mark\s*\{[^}]*stroke: var\(--on-accent\);/);
  });
});
