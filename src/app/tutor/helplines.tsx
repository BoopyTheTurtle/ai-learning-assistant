import { HELPLINES } from "../../server/distress-list.ts";

/**
 * The helplines, always in reach: static text from the one reviewed list,
 * shown on the tutor page in every state. Nothing here waits on the tutor,
 * on the budget, or on a model: a notice that the tutor is closed is never
 * the only thing a student sees.
 */
export function Helplines() {
  const calls = HELPLINES.filter((line) => !line.emergency);
  const emergency = HELPLINES.filter((line) => line.emergency);
  return (
    <aside aria-labelledby="helplines-title" className="helplines">
      <h2 id="helplines-title">Besoin de parler à quelqu&apos;un tout de suite ?</h2>
      <p>
        Parle à un adulte de confiance : un parent, un professeur, l&apos;infirmière ou
        l&apos;infirmier du lycée, le CPE. Tu peux aussi appeler :
      </p>
      <ul>
        {calls.map((line) => (
          <li key={line.number}>
            <strong>{line.number}</strong> : {line.what}
          </li>
        ))}
      </ul>
      <p>
        En cas d&apos;urgence :{" "}
        {emergency.map((line, index) => (
          <span key={line.number}>
            {index > 0 && " ou "}
            <strong>{line.number}</strong>
            {line.what !== "" && ` (${line.what})`}
          </span>
        ))}
        .
      </p>
    </aside>
  );
}
