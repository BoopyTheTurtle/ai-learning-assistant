import type { ItemBody, ItemType } from "../../../server/app.ts";
import { Maths } from "../../maths.tsx";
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
 * An item as a reviewer reads it, answers included, with its formulas
 * rendered as the student will see them.
 */
export function Body({ type, body }: { type: ItemType; body: ItemBody }) {
  switch (type) {
    case "recall": {
      const recall = bodyAs(type, body);
      return (
        <dl className="content">
          <dt>Question</dt>
          <dd>
            <Maths text={recall.prompt} />
          </dd>
          <dt>Réponse</dt>
          <dd>
            <Maths text={recall.answer} />
          </dd>
        </dl>
      );
    }
    case "short-answer": {
      const short = bodyAs(type, body);
      return (
        <dl className="content">
          <dt>Question</dt>
          <dd>
            <Maths text={short.prompt} />
          </dd>
          <dt>Réponse</dt>
          <dd>
            <Maths text={short.answer} />
          </dd>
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
              <dd>
            <Maths text={short.explanation} />
          </dd>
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
          <dd>
            <Maths text={qcm.prompt} />
          </dd>
          <dt>Choix</dt>
          <dd>
            <ol>
              {qcm.choices.map((choice, index) => (
                <li key={index}>
                  <Maths text={choice} />
                  {index === qcm.correct && <strong> (bonne réponse)</strong>}
                </li>
              ))}
            </ol>
          </dd>
          {qcm.explanation && (
            <>
              <dt>Explication</dt>
              <dd>
            <Maths text={qcm.explanation} />
          </dd>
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
            <strong>
              <Maths text={chain.title} />
            </strong>
          </p>
          {chain.stages.map((stage) => (
            <div key={stage.kind}>
              <p>
                <strong>{stageLabels[stage.kind]}.</strong>{" "}
                <Maths text={stage.statement} />
              </p>
              <ol>
                {stage.steps.map((step, index) => (
                  <li key={index}>
                    <Maths text={step.text} />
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
          <dd>
            <Maths text={task.statement} />
          </dd>
          <dt>Durée</dt>
          <dd>{task.durationMinutes} minutes</dd>
          <dt>Barème</dt>
          <dd>
            <ul>
              {task.grid.map((line, index) => (
                <li key={index}>
                  <Maths text={line.criterion} /> : {line.points} point{line.points > 1 ? "s" : ""}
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
          <p>
            <Maths text={bodyAs(type, body).text} />
          </p>
        </div>
      );
  }
}
