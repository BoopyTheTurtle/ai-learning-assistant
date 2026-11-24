import katex from "katex";

export type MathsPart = { kind: "text" | "formula"; value: string };

/**
 * Splits official wording or item text into plain text and LaTeX formulas.
 * A formula stands between two dollar signs that hug it; `\$` is a literal
 * dollar. A dollar beside a space, one that is never closed, or two with
 * nothing between them, stays text.
 */
const isSpace = (char: string) => /\s/.test(char);

export function splitMaths(source: string): MathsPart[] {
  const parts: MathsPart[] = [];
  let text = "";
  const flush = () => {
    if (text !== "") parts.push({ kind: "text", value: text });
    text = "";
  };

  let at = 0;
  while (at < source.length) {
    const char = source[at]!;
    if (char === "\\" && source[at + 1] === "$") {
      text += "$";
      at += 2;
      continue;
    }
    if (char !== "$") {
      text += char;
      at += 1;
      continue;
    }
    // As in Markdown, a dollar opens a formula only when no space follows
    // it, and closes one only when no space precedes it: "5 $ et 10 $" is a
    // price. Two dollars with nothing between them stay as typed.
    const next = source[at + 1];
    if (next === "$") {
      text += "$$";
      at += 2;
      continue;
    }
    let end = -1;
    if (next !== undefined && !isSpace(next)) {
      for (let seek = at + 1; seek < source.length; seek += 1) {
        if (source[seek] === "\\") seek += 1;
        else if (source[seek] === "$" && !isSpace(source[seek - 1]!)) {
          end = seek;
          break;
        }
      }
    }
    if (end < 0) {
      text += "$";
      at += 1;
    } else {
      flush();
      parts.push({ kind: "formula", value: source.slice(at + 1, end) });
      at = end + 1;
    }
  }
  flush();
  return parts;
}

/**
 * One formula as KaTeX markup: HTML to look at, MathML for screen readers.
 * KaTeX escapes what it does not understand and, untrusted, renders no link
 * and no raw HTML; LaTeX it cannot read comes back as its source.
 */
export function formulaHtml(latex: string): string {
  return katex.renderToString(latex, {
    throwOnError: false,
    trust: false,
    strict: "ignore",
    output: "htmlAndMathml",
  });
}
