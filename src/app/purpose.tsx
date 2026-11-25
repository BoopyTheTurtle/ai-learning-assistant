// What École Online is for, as students read it: at sign-up, on the home
// page, and on /confidentialite. The AI Act counts what a provider says its
// system is for (Article 3(12)), so every page says the same thing, in the
// terms of docs/ai-act/intended-purpose.md. `parentNotice` (profile.ts) says
// it to parents. AWAITING LEGAL REVIEW, like the notices.

export function Purpose() {
  return (
    <p>
      École Online est un outil gratuit pour réviser le bac, que tu utilises de ta
      propre initiative, en dehors du lycée. Tes résultats ne servent qu&apos;à tes
      révisions : ils ne comptent ni dans tes notes, ni pour le bac, ni dans ton
      dossier Parcoursup, et ni ton lycée ni tes profs ne les voient.
    </p>
  );
}
