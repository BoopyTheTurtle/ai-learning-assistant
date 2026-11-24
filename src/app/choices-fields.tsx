import { OPTIONS, SPECIALITIES } from "../server/catalogue.ts";

/** The spécialité and option fields shared by sign-up and settings. */
export function ChoicesFields({
  specialities = [],
  options = [],
  error,
}: {
  specialities?: string[];
  options?: string[];
  /** The refusal shown on the page, and the id of its message. */
  error?: { reason: string; id: string };
}) {
  const on = (reason: keyof typeof choiceErrors) =>
    error?.reason === reason ? error.id : undefined;
  return (
    <>
      {[0, 1].map((index) => (
        <div className="field" key={index}>
          <label htmlFor={`speciality-${index}`}>
            {index === 0 ? "Première spécialité" : "Deuxième spécialité"}
          </label>
          <select
            id={`speciality-${index}`}
            name="speciality"
            defaultValue={specialities[index] ?? ""}
            aria-describedby={on("invalid-specialities")}
            aria-invalid={on("invalid-specialities") ? true : undefined}
            required
          >
            <option value="" disabled>
              Choisir
            </option>
            {Object.entries(SPECIALITIES).map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>
        </div>
      ))}
      <fieldset aria-describedby={on("invalid-options")}>
        <legend>Options (facultatif)</legend>
        {Object.entries(OPTIONS).map(([code, label]) => (
          <label className="check" key={code}>
            <input
              type="checkbox"
              name="option"
              value={code}
              defaultChecked={options.includes(code)}
            />
            {label}
          </label>
        ))}
      </fieldset>
    </>
  );
}

export const choiceErrors = {
  "invalid-specialities": "Choisis deux spécialités différentes.",
  "invalid-options":
    "Ces options ne vont pas ensemble : les maths expertes demandent la spécialité maths, les maths complémentaires sont réservées à ceux qui l'ont arrêtée.",
} as const;
