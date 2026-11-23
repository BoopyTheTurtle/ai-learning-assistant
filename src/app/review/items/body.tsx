import type { ItemBody, ItemType } from "../../../server/app.ts";
import { stageLabels } from "./labels.ts";

type Bodies = {
  recall: Extract<ItemBody, { answer: string }>;
  "short-answer": Extract<ItemBody, { accept: unknown }>;
  qcm: Extract<ItemBody, { choices: unknown }>;
  chain: Extract<ItemBody, { stages: unknown }>;
  "exam-task": Extract<ItemBody, { grid: unknown }>;
  summary: Extract<ItemBody, { text: string }>;
};

/** The body narrowed to the shape its type guarantees. */
export const bodyAs = <T extends ItemType>(_type: T, body: ItemBody) =>
  body as Bodies[T];

/**
 * An item as a reviewer reads it, answers included. Formulas are shown as
 * LaTeX source.
 */
export function Body({ type, body }: { type: ItemType; body: ItemBody }) {
  switch (type) {
    case "recall": {
      const recall = bodyAs(type, body);
      return (
        <dl className="content">
          <dt>Question</dt>
          <dd>{recall.prompt}</dd>
          <dt>Réponse</dt>
          <dd>{recall.answer}</dd>
        </dl>
      );
    }
    case "short-answer": {
      const short = bodyAs(type, body);
      return (
        <dl className="content">
          <dt>Question</dt>
          <dd>{short.prompt}</dd>
          <dt>Réponse</dt>
          <dd>{short.answer}</dd>
          <dt>
            {short.accept.kind === "maths"
              ? "Expression attendue (comparée par le vérificateur de maths)"
              : "Réponses acceptées"}
          </dt>
          <dd>
            {short.accept.kind === "maths"
              ? short.accept.expected
              : short.accept.answers.join(" ; ")}
          </dd>
          {short.explanation && (
            <>
              <dt>Explication</dt>
              <dd>{short.explanation}</dd>
            </>
          )}
        </dl>
      );
    }
    case "qcm": {
      const qcm = bodyAs(type, body);
      return (
        <dl className="content">
          <dt>Question</dt>
          <dd>{qcm.prompt}</dd>
          <dt>Choix</dt>
          <dd>
            <ol>
              {qcm.choices.map((choice, index) => (
                <li key={index}>
                  {choice}
                  {index === qcm.correct && <strong> (bonne réponse)</strong>}
                </li>
              ))}
            </ol>
          </dd>
          {qcm.explanation && (
            <>
              <dt>Explication</dt>
              <dd>{qcm.explanation}</dd>
            </>
          )}
        </dl>
      );
    }
    case "chain": {
      const chain = bodyAs(type, body);
      return (
        <div className="content">
          <p>
            <strong>{chain.title}</strong>
          </p>
          {chain.stages.map((stage) => (
            <div key={stage.kind}>
              <p>
                <strong>{stageLabels[stage.kind]}.</strong> {stage.statement}
              </p>
              <ol>
                {stage.steps.map((step, index) => (
                  <li key={index}>
                    {step.text}
                    {step.expected !== undefined && <> (attendu : {step.expected})</>}
                    {step.given && <> (étape donnée à l&apos;élève)</>}
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      );
    }
    case "exam-task": {
      const task = bodyAs(type, body);
      return (
        <dl className="content">
          <dt>Énoncé</dt>
          <dd>{task.statement}</dd>
          <dt>Durée</dt>
          <dd>{task.durationMinutes} minutes</dd>
          <dt>Barème</dt>
          <dd>
            <ul>
              {task.grid.map((line, index) => (
                <li key={index}>
                  {line.criterion} : {line.points} point{line.points > 1 ? "s" : ""}
                </li>
              ))}
            </ul>
          </dd>
        </dl>
      );
    }
    case "summary":
      return (
        <div className="content">
          <p>{bodyAs(type, body).text}</p>
        </div>
      );
  }
}
