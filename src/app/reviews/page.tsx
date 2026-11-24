import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { DueItem, Programme, ProgrammeNode } from "../../server/app.ts";
import { getApp } from "../../server/runtime.ts";
import { plainText } from "../maths-parts.ts";
import { Maths } from "../maths.tsx";
import { readSessionToken } from "../session.ts";

export const metadata: Metadata = { title: "Mes révisions" };

type Group = { code: string; wording: string; items: DueItem[] };

/**
 * For each node of a programme, the chapter it sits in: the node to practise
 * to review it. A node above every chapter stands for itself.
 */
function chaptersOf(programme: Programme): Map<string, ProgrammeNode> {
  const chapters = new Map<string, ProgrammeNode>();
  const walk = (nodes: ProgrammeNode[], chapter: ProgrammeNode | null) => {
    for (const node of nodes) {
      const inside = chapter ?? (node.type === "chapter" ? node : null);
      chapters.set(node.code, inside ?? node);
      walk(node.children, inside);
    }
  };
  walk(programme.nodes, null);
  return chapters;
}

/** The due items by chapter, in the order they fell due. */
function grouped(items: DueItem[], programmes: Programme[]): Group[] {
  const groups = new Map<string, Group>();
  const chapters = new Map(
    programmes.map((programme) => [programme.id, chaptersOf(programme)]),
  );
  for (const item of items) {
    const chapter = chapters.get(item.programmeId)?.get(item.nodes[0] ?? "");
    if (!chapter) continue;
    const key = `${item.programmeId} ${chapter.code}`;
    const group = groups.get(key) ?? {
      code: chapter.code,
      wording: chapter.wording,
      items: [],
    };
    group.items.push(item);
    groups.set(key, group);
  }
  return [...groups.values()];
}

const plural = (count: number, one: string, many: string) =>
  count === 1 ? `1 ${one}` : `${count} ${many}`;

export default async function Reviews() {
  const session = await readSessionToken();
  const [due, map] = await Promise.all([
    getApp().dueItems(session),
    getApp().programmeMap(session),
  ]);
  if (!due.ok || !map.ok) redirect("/");
  const groups = grouped(due.items, map.subjects);

  return (
    <>
      <h1>Mes révisions</h1>
      {groups.length === 0 ? (
        <p>Aucune révision à faire pour l&apos;instant. Reviens demain.</p>
      ) : (
        <>
          <p>
            {due.items.length === 1
              ? "1 révision t'attend."
              : `${due.items.length} révisions t'attendent.`}{" "}
            Les plus anciennes viennent en premier.
          </p>
          <ul className="reviews">
            {groups.map((group) => {
              // The first of a group is its oldest.
              const late = group.items[0]!.overdueDays;
              // A chain is redone on its own page; the questions are
              // reviewed together.
              const chains = group.items.filter((item) => item.type === "chain");
              const questions = group.items.length - chains.length;
              return (
                <li key={group.code}>
                  <strong>
                    <Maths text={group.wording} />
                  </strong>
                  <br />
                  {plural(group.items.length, "révision", "révisions")}
                  {late > 0 && `, en retard de ${plural(late, "jour", "jours")}`}
                  {questions > 0 && (
                    <>
                      <br />
                      <Link
                        href={`/practice/${encodeURIComponent(group.code)}`}
                        aria-label={`Réviser : ${plainText(group.wording)}`}
                        prefetch={false}
                      >
                        Réviser
                      </Link>
                    </>
                  )}
                  {chains.map((chain) => (
                    <span key={chain.itemId}>
                      <br />
                      <Link
                        href={`/chain/${encodeURIComponent(chain.itemId)}`}
                        aria-label={`Refaire l'exemple guidé : ${plainText(chain.title ?? "")}`}
                      >
                        Refaire l&apos;exemple guidé
                      </Link>{" "}
                      : <Maths text={chain.title ?? ""} />
                    </span>
                  ))}
                </li>
              );
            })}
          </ul>
        </>
      )}
      <p>
        <Link href="/programme">Retour au programme</Link>
      </p>
    </>
  );
}
