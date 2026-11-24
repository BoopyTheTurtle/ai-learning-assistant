import { readFileSync } from "node:fs";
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
  ["error", "bg", "an error message"],
  ["ok", "bg", "the state Solide"],
  ["warn", "bg", "the state Fragile"],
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

  test("the verdict's disc uses the declared colours", () => {
    const attempt = readFileSync(
      new URL("../src/app/practice/attempt.tsx", import.meta.url),
      "utf8",
    );
    expect(attempt).toContain(colourOf("ok"));
    expect(attempt).toContain(colourOf("error"));
  });
});
