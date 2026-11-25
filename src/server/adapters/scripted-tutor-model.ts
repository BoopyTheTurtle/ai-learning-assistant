import type { ModelEvent, ModelRequest, TutorModel } from "../ports.ts";

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const USAGE = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0 };

/** What the scripted model writes for one request, whole. */
function scriptFor(request: ModelRequest): string {
  const said = request.messages.at(-1)?.content ?? "";
  switch (request.purpose) {
    case "distress-check":
      return "RAS";
    case "exercise-match":
      return "AUCUN";
    case "attempt-check": {
      // A rough reading, enough to walk the ladder by hand in development.
      const attempt = /[0-9=]|je pense|j['’]ai|il faut/i.test(said);
      const solution =
        /\b(solution|corrig[ée]|r[ée]ponse)\b/i.test(said) && /\b(donne|montre|veux)/i.test(said);
      const help = /\b(aide|indice|bloque|encore|explique)/i.test(said);
      const asks = solution ? "SOLUTION" : help ? "AIDE" : null;
      if (attempt) return asks ? `ESSAI+${asks}` : "ESSAI";
      return asks ?? "AUTRE";
    }
    default: {
      // The first candidate the server listed, as a real model should cite.
      const code = /^- \[([^\]\s]+)\]/m.exec(request.context)?.[1];
      const level = /^NIVEAU D'AIDE : (\d)/m.exec(request.context)?.[1];
      return [
        code ? `NOTION: ${code}` : "HORS-PROGRAMME",
        level
          ? `Réponse d'essai du tuteur, aide de niveau ${level}.`
          : "Réponse d'essai du tuteur.",
        "Aucun modèle n'est appelé en mode développement.",
      ].join("\n");
    }
  }
}

/**
 * DEVELOPMENT ONLY, selected by `TUTOR_MODEL=fake`: a stand-in that calls no
 * provider, so that the site and the browser tests run without a key. It
 * streams a fixed reply in a few pieces. The runtime refuses it in production.
 */
export function scriptedTutorModel(): TutorModel {
  return {
    async *reply(request): AsyncGenerator<ModelEvent> {
      const text = scriptFor(request);
      // In pieces, a moment apart: the browser shows the reply as it comes.
      for (const piece of text.match(/[^\n]*\n?/g) ?? []) {
        if (piece === "") continue;
        await pause(20);
        yield { type: "text", text: piece };
      }
      yield { type: "end", model: "scripted", usage: USAGE };
    },
  };
}
