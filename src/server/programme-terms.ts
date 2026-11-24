/**
 * The maths terms the draft checks look for in an item, as data. A reviewer
 * owns this list: add a term when a draft slips through, remove one that
 * flags too much. DRAFT: no reviewer has read it yet, and the console says
 * so. It is read for the maths programmes only.
 *
 * - `programme`: a term that names a part of a Terminale programme. An item
 *   that uses it is flagged only when another chapter of the same programme
 *   carries it in its official wording and the item's own chapter does not.
 * - `beyond`: a term taught after the bac, or in another enseignement. An
 *   item that uses it is flagged unless its chapter's wording carries it.
 *
 * Only distinctive terms belong here. A word every chapter may use
 * ("fonction", "limite", "équation") would flag sound items.
 *
 * Each stem is one or more words without accents, in lower case. A stem
 * matches where each of its words begins a word of the text, in a row:
 * `variable aleatoire` matches "variables aléatoires".
 */
export type ProgrammeTerm = {
  /** As shown to the reviewer. */
  label: string;
  scope: "programme" | "beyond";
  stems: string[];
};

export const PROGRAMME_TERMS: readonly ProgrammeTerm[] = [
  { label: "récurrence", scope: "programme", stems: ["recurrence"] },
  { label: "suite géométrique", scope: "programme", stems: ["suite geometrique"] },
  { label: "suite arithmétique", scope: "programme", stems: ["suite arithmetique"] },
  { label: "logarithme", scope: "programme", stems: ["logarithm"] },
  { label: "primitive", scope: "programme", stems: ["primitive"] },
  { label: "intégrale", scope: "programme", stems: ["integrale"] },
  { label: "intégration par parties", scope: "programme", stems: ["integration par parties"] },
  { label: "équation différentielle", scope: "programme", stems: ["equation differentielle", "equations differentielles"] },
  { label: "convexité", scope: "programme", stems: ["convexe", "convexite"] },
  { label: "point d'inflexion", scope: "programme", stems: ["point d inflexion", "points d inflexion"] },
  { label: "dérivée seconde", scope: "programme", stems: ["derivee seconde"] },
  { label: "théorème des valeurs intermédiaires", scope: "programme", stems: ["valeurs intermediaires"] },
  { label: "continuité", scope: "programme", stems: ["continuite", "fonction continue", "fonctions continues"] },
  { label: "asymptote", scope: "programme", stems: ["asymptote"] },
  { label: "loi binomiale", scope: "programme", stems: ["binomial"] },
  { label: "schéma de Bernoulli", scope: "programme", stems: ["bernoulli"] },
  { label: "variable aléatoire", scope: "programme", stems: ["variable aleatoire"] },
  { label: "espérance", scope: "programme", stems: ["esperance"] },
  { label: "variance", scope: "programme", stems: ["variance"] },
  { label: "écart-type", scope: "programme", stems: ["ecart type"] },
  { label: "loi des grands nombres", scope: "programme", stems: ["grands nombres"] },
  { label: "inégalité de Bienaymé-Tchebychev", scope: "programme", stems: ["tchebychev"] },
  { label: "dénombrement", scope: "programme", stems: ["denombre"] },
  // The binomial law is written with them: the same term under two names.
  {
    label: "combinaison",
    scope: "programme",
    stems: ["combinaison", "coefficient binomial", "coefficients binomiaux"],
  },
  { label: "factorielle", scope: "programme", stems: ["factorielle"] },
  { label: "permutation", scope: "programme", stems: ["permutation"] },
  { label: "produit scalaire", scope: "programme", stems: ["produit scalaire"] },
  { label: "vecteur normal", scope: "programme", stems: ["vecteur normal", "vecteurs normaux"] },
  { label: "représentation paramétrique", scope: "programme", stems: ["representation parametrique"] },
  { label: "équation cartésienne", scope: "programme", stems: ["equation cartesienne"] },
  { label: "orthogonalité", scope: "programme", stems: ["orthogonal"] },
  { label: "coplanaire", scope: "programme", stems: ["coplanaire"] },

  { label: "développement limité", scope: "beyond", stems: ["developpement limite"] },
  // The whole phrase: a word problem may be set in a hospital.
  {
    label: "règle de L'Hôpital",
    scope: "beyond",
    stems: ["regle de l hopital", "regle de l hospital"],
  },
  { label: "théorème de Rolle", scope: "beyond", stems: ["rolle"] },
  { label: "accroissements finis", scope: "beyond", stems: ["accroissements finis"] },
  { label: "série entière", scope: "beyond", stems: ["serie entiere", "series entieres"] },
  { label: "série de Fourier", scope: "beyond", stems: ["fourier"] },
  { label: "transformée de Laplace", scope: "beyond", stems: ["laplace"] },
  { label: "espace vectoriel", scope: "beyond", stems: ["espace vectoriel"] },
  { label: "valeur propre", scope: "beyond", stems: ["valeur propre"] },
  { label: "diagonalisation", scope: "beyond", stems: ["diagonalis"] },
  { label: "dérivée partielle", scope: "beyond", stems: ["derivee partielle"] },
  { label: "intégrale impropre", scope: "beyond", stems: ["integrale impropre", "integrale generalisee"] },
  { label: "suite de Cauchy", scope: "beyond", stems: ["cauchy"] },
  { label: "borne supérieure", scope: "beyond", stems: ["borne superieure"] },
  { label: "fonction hyperbolique", scope: "beyond", stems: ["hyperbolique"] },
  { label: "arc tangente", scope: "beyond", stems: ["arctan", "arc tangente"] },
  { label: "nombre complexe", scope: "beyond", stems: ["nombre complexe"] },
  { label: "matrice", scope: "beyond", stems: ["matrice", "matriciel"] },
  { label: "congruence", scope: "beyond", stems: ["congruence"] },
];
