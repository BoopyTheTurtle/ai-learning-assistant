"use client";

import { useRef, useState } from "react";
import { flushSync } from "react-dom";

/** What each key inserts: the tokens the maths checker reads. */
const KEYS: { token: string; name: string }[] = [
  { token: "x", name: "x" },
  { token: "n", name: "n" },
  { token: "^", name: "puissance" },
  { token: "sqrt(", name: "racine carrée" },
  { token: "/", name: "divisé par" },
  { token: "(", name: "parenthèse ouvrante" },
  { token: ")", name: "parenthèse fermante" },
  { token: "pi", name: "pi" },
  { token: "e", name: "e" },
  { token: "ln(", name: "logarithme népérien" },
  { token: "exp(", name: "exponentielle" },
  { token: "+inf", name: "plus l'infini" },
  { token: "-inf", name: "moins l'infini" },
];

/**
 * A maths expression as a student types it: a text field named `text`, a
 * keypad that inserts at the caret, and a reminder of the syntax. It lives
 * inside a form and keeps what was typed for as long as that form stays on
 * the page: a submission that is refused loses nothing.
 */
export function MathsField({
  id,
  label,
  disabled = false,
  errorId,
}: {
  id: string;
  label: string;
  disabled?: boolean;
  /** The id of the error message shown for this field, when there is one. */
  errorId?: string;
}) {
  const [value, setValue] = useState("");
  const input = useRef<HTMLInputElement>(null);
  // Where the next key inserts: the last selection seen in the field.
  const selection = useRef({ start: 0, end: 0 });
  // True while the focus is arriving by a click or a tap on the field.
  const byPointer = useRef(false);

  const remember = () => {
    const field = input.current;
    if (!field) return;
    selection.current = {
      start: field.selectionStart ?? field.value.length,
      end: field.selectionEnd ?? field.value.length,
    };
  };

  /**
   * Replaces a stretch of the field and leaves the caret behind the new
   * text. A tap or a click on a key also puts the focus in the field, so
   * that typing resumes there; a key pressed from the keyboard keeps the
   * focus, ready to be pressed again.
   */
  const replace = (start: number, end: number, text: string, focus: boolean) => {
    flushSync(() => setValue(value.slice(0, start) + text + value.slice(end)));
    const caret = start + text.length;
    selection.current = { start: caret, end: caret };
    if (focus) input.current?.focus({ preventScroll: true });
    input.current?.setSelectionRange(caret, caret);
  };
  const pressed = (event: React.MouseEvent, token: string | null) => {
    const start = Math.min(selection.current.start, value.length);
    const end = Math.min(selection.current.end, value.length);
    // `detail` counts clicks: 0 means the key was pressed from the keyboard.
    const focus = event.detail > 0;
    if (token !== null) replace(start, end, token, focus);
    else if (start !== end) replace(start, end, "", focus);
    else if (start > 0) replace(start - 1, start, "", focus);
  };
  // A tap on a key must not take the focus, and the phone keyboard with it,
  // away from the field. Keyboard users still reach the keys with Tab.
  const keepFocus = (event: React.MouseEvent) => event.preventDefault();

  // A click puts the caret where it lands. Reached from the keyboard, the
  // field takes the caret back where the last key or keystroke left it.
  const restore = () => {
    if (byPointer.current) return;
    const { start, end } = selection.current;
    input.current?.setSelectionRange(start, end);
  };

  const syntax = `${id}-syntax`;

  return (
    <>
      <div className="field">
        <label htmlFor={id}>{label}</label>
        <input
          ref={input}
          id={id}
          name="text"
          type="text"
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            remember();
          }}
          onSelect={remember}
          onKeyUp={remember}
          onPointerDown={() => {
            byPointer.current = true;
          }}
          onFocus={restore}
          onBlur={() => {
            byPointer.current = false;
            remember();
          }}
          maxLength={200}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-describedby={errorId ? `${errorId} ${syntax}` : syntax}
          aria-invalid={errorId ? true : undefined}
          disabled={disabled}
          required
        />
      </div>
      <div className="keypad" role="group" aria-label="Clavier de maths">
        {KEYS.map((key) => (
          <button
            key={key.token}
            type="button"
            aria-label={`Insérer ${key.token} (${key.name})`}
            onMouseDown={keepFocus}
            onClick={(event) => pressed(event, key.token)}
            disabled={disabled}
          >
            {key.token}
          </button>
        ))}
        <button
          type="button"
          aria-label="Effacer le caractère précédent"
          onMouseDown={keepFocus}
          onClick={(event) => pressed(event, null)}
          disabled={disabled}
        >
          ⌫
        </button>
      </div>
      <p className="hint" id={syntax}>
        Écris par exemple <code>3*2^n</code>, <code>sqrt(x)</code>,{" "}
        <code>(x+1)/2</code>, <code>ln(x)</code> ou <code>+inf</code>. Une
        virgule ou un point marque les décimales. Mets des parenthèses en cas
        de doute : <code>1/(2x)</code> ou <code>(1/2)*x</code>, pas{" "}
        <code>1/2x</code>.
      </p>
    </>
  );
}
