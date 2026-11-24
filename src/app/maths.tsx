import { Fragment } from "react";
import { formulaHtml, splitMaths } from "./maths-parts.ts";

/**
 * Official wording or item text, with its LaTeX formulas rendered by KaTeX on
 * the server. The plain parts go through React as text. This is the only
 * place that sets HTML directly, and only with KaTeX's own output.
 */
export function Maths({ text }: { text: string }) {
  return (
    <>
      {splitMaths(text).map((part, index) =>
        part.kind === "text" ? (
          <Fragment key={index}>{part.value}</Fragment>
        ) : (
          <span
            key={index}
            className="maths"
            dangerouslySetInnerHTML={{ __html: formulaHtml(part.value) }}
          />
        ),
      )}
    </>
  );
}
