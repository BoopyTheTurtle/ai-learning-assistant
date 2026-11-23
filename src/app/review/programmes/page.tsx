import Link from "next/link";
import { redirect } from "next/navigation";
import type { LoadProgrammeResult } from "../../../server/app.ts";
import { getApp } from "../../../server/runtime.ts";
import { loadProgramme } from "../../actions.ts";
import { currentAccount, readSessionToken } from "../../session.ts";
import { statusLabels } from "./labels.ts";

type Refusal = Extract<LoadProgrammeResult, { ok: false }>["reason"];

const errors: Partial<Record<Refusal, string>> = {
  "already-signed-off":
    "Ce programme est déjà validé : son texte ne peut plus être remplacé.",
  "invalid-document": "Le fichier n'est pas un programme valide.",
};

export default async function Programmes({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; problems?: string }>;
}) {
  const listed = await getApp().listProgrammes(await readSessionToken());
  if (!listed.ok) redirect("/");
  const account = await currentAccount();
  const { error, problems } = await searchParams;
  const message = error ? errors[error as Refusal] : undefined;

  return (
    <>
      <h1>Programmes officiels</h1>
      {message && (
        <div className="error" role="alert">
          <p>{message}</p>
          {problems && (
            <ul>
              {problems.split("\n").map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {listed.programmes.length === 0 ? (
        <p>Aucun programme chargé.</p>
      ) : (
        <ul>
          {listed.programmes.map((programme) => (
            <li key={programme.id}>
              <Link href={`/review/programmes/${programme.id}`}>
                {programme.title}
              </Link>{" "}
              : {statusLabels[programme.status]}, {programme.nodeCount} nœuds
              dont {programme.transcribedCount} à formule transcrite
            </li>
          ))}
        </ul>
      )}

      {account?.role === "admin" && (
        <>
          <h2>Charger un programme</h2>
          <p className="muted">
            Fichier JSON produit à partir de l&apos;annexe du Bulletin officiel.
            Il remplace le brouillon du même programme.
          </p>
          <form action={loadProgramme}>
            <label htmlFor="document">Fichier du programme</label>
            <input
              id="document"
              name="document"
              type="file"
              accept="application/json,.json"
              required
            />
            <button type="submit">Charger en brouillon</button>
          </form>
        </>
      )}
      <p>
        <Link href="/">Retour</Link>
      </p>
    </>
  );
}
