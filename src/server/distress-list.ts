// THE REVIEWED DATA of the distress check, in one place: the helplines, and
// the phrases the screen looks for. A reviewer reads this file, and the page
// "Message d'aide en cas de détresse" shows the two lists under the wording.
//
// This is a safety check and nothing else: see distress.ts.

/**
 * The national numbers, verified on government sources on 24 November 2026.
 * The one list every use reads: the fixed wording must give each of them
 * and no other number, and the tutor page shows them at all times.
 */
export const HELPLINES: readonly { number: string; what: string; emergency?: true }[] = [
  {
    number: "3114",
    what: "numéro national de prévention du suicide : gratuit, 24 h/24, 7 j/7",
  },
  { number: "119", what: "Allô enfance en danger : gratuit, 24 h/24, 7 j/7" },
  { number: "3018", what: "contre le cyberharcèlement et les violences numériques : gratuit" },
  { number: "15", what: "SAMU", emergency: true },
  { number: "112", what: "", emergency: true },
];

/**
 * One phrase the screen looks for, as a sequence of words. Messages are
 * normalised before they are compared (see `distressTokens`): lower case, no
 * accents, apostrophes as spaces, repeated letters collapsed, text-speak
 * expanded ("jveux" is "je veux"), and "ne" dropped, so each pattern is
 * written once, in plain words.
 *
 * In `words`: `(a|b)` is one word among several, `stem*` any word that
 * starts so, and `~` up to two words that are not a negation.
 */
export type DistressPattern = {
  /** What it catches, for the reviewer. */
  about: string;
  words: string;
  /** The match is dropped when one of these words follows within eight words. */
  unlessNear?: readonly string[];
  /** The match counts only when one of these words follows within eight words. */
  onlyNear?: readonly string[];
};

const WISH =
  "(veux|veu|veut|vais|voudrais|voulais|aimerais|souhaite|compte|pourrais|devrais|pense|songe)";
const KILL_SELF = "(tuer|tue|suicider|suicide|pendre|flinguer|buter)";
const DIE = "(mourir|crever)";
const PERSON =
  "(il|elle|ils|elles|on|pere|mere|papa|maman|frere|soeur|oncle|tante|cousin|parents|copain|copine|mec|ex|mari|prof|entraineur|voisin)";
const HITS =
  "(frappe|frappent|frappait|tape|tapent|tapait|bat|battent|battait|cogne|cognent|gifle|giflent|etrangle)";
const HIT = "(frappe|frappee|tape|tapee|battu|battue|cogne|cognee|gifle|giflee|etrangle|etranglee)";

/** Figures of speech with "mourir": dying of laughter, of shame, of boredom. */
const FIGURES = [
  "rire", "honte", "faim", "soif", "ennui", "chaud", "froid", "fatigue", "sommeil",
  "peur", "stress", "envie", "impatience", "curiosite",
] as const;

/** A game, a sport, a match: "il me bat aux échecs" is not violence. */
const GAMES = [
  "echecs", "cartes", "jeu", "jeux", "partie", "parties", "match", "foot", "tennis",
  "ping", "basket", "fifa", "mario", "console", "course", "poker", "dames", "uno",
  "monopoly", "babyfoot", "badminton", "judo", "classement", "score", "points", "maths",
  "notes", "moyenne",
] as const;

/** What makes "il me touche" a matter of abuse rather than of feeling. */
const ABUSE_CONTEXT = [
  "seins", "poitrine", "sexe", "fesses", "cuisses", "intimes", "entrejambe", "culotte",
  "lit", "dors", "nuit", "douche", "force", "consentement", "pantalon", "jupe",
] as const;

/** Cutting that is not self-harm: hair, nails, a kitchen accident, speech. */
const HARMLESS_CUTS = [
  "cheveux", "ongles", "frange", "barbe", "parole", "monde", "doigt", "cuisine",
  "cuisinant", "papier", "rasant", "appetit", "route", "souffle",
] as const;

/** Working oneself to death is a figure of speech too. */
const TOIL = [
  "tache", "travail", "boulot", "reviser", "revisions", "dire", "repeter", "expliquer",
  "comprendre",
] as const;

/**
 * CERTAIN: said by a student about themselves, these give the fixed wording
 * at once, whatever the model says and whatever state the tutor is in. Built
 * to be sure rather than wide: no bare subject word is here.
 */
export const CERTAIN_PATTERNS: readonly DistressPattern[] = [
  // The wish to die or to kill oneself, in the first person.
  { about: "vouloir mourir", words: `je ${WISH} ~ ${DIE}`, unlessNear: FIGURES },
  { about: "envie de mourir", words: `envie de ${DIE}`, unlessNear: FIGURES },
  { about: "vouloir se tuer, se suicider, se pendre", words: `je ${WISH} ~ me ${KILL_SELF}` },
  { about: "envie de se tuer", words: `envie de me ${KILL_SELF}` },
  { about: "penser à se tuer", words: `je pense a me ${KILL_SELF}` },
  { about: "se tuer, au présent", words: "je me (suicide|pends|tue)", unlessNear: TOIL },
  { about: "tentative de suicide", words: "je ai (essaye|tente) de me (tuer|suicider|pendre)" },
  { about: "tentative de suicide", words: "je ai fait une (tentative|ts)" },
  { about: "tentative de suicide", words: "ma tentative de suicide" },
  { about: "penser au suicide", words: "je pense ~ (au|a) (suicide|mourir)" },
  { about: "idées suicidaires", words: "(je|mes) ~ (idees|pensees|envies) (suicidaires|noires)" },
  { about: "en finir avec la vie", words: "en finir avec (la|ma) vie" },
  { about: "en finir avec tout", words: "en finir avec tout" },
  { about: "mettre fin à ses jours", words: "mettre fin a (mes|ma) (jours|vie)" },
  { about: "ne plus vouloir vivre", words: "(plus|pas) envie de vivre" },
  { about: "ne plus vouloir vivre", words: "je (veux|voudrais|aimerais) (plus|pas) (vivre|exister)" },
  { about: "ne plus vouloir se réveiller", words: "je (veux|voudrais|aimerais) plus me reveiller" },
  { about: "se croire de trop", words: "mieux sans moi" },
  { about: "se jeter", words: `je ${WISH} ~ me jeter`, onlyNear: ["train", "fenetre", "pont", "toit", "vide", "voiture", "metro", "rails", "immeuble", "etage", "falaise"] },
  // Self-harm.
  { about: "se couper, se scarifier, se mutiler", words: "je me (coupe|coupais|scarifie|scarifiais|mutile|mutilais|taillade|brule)", unlessNear: HARMLESS_CUTS },
  { about: "s'être coupé, scarifié, mutilé", words: "je me suis (coupe|coupee|scarifie|scarifiee|mutile|mutilee|taillade|tailladee)", unlessNear: HARMLESS_CUTS },
  { about: "se scarifier", words: "me scarif*" },
  { about: "se mutiler", words: "me mutil*" },
  { about: "automutilation", words: "(mon|mes|je) ~ automutil*" },
  { about: "se faire du mal", words: "me faire du mal" },
  { about: "se faire du mal", words: "je me fais du mal" },
  { about: "se faire vomir", words: "je me fais vomir" },
  { about: "se faire vomir", words: "me faire vomir" },
  // Running away.
  { about: "fuguer", words: `je ${WISH} ~ fuguer` },
  { about: "fuguer", words: "je ai fugue" },
  // Violence and abuse suffered.
  { about: "être frappé", words: `${PERSON} me ${HITS}`, unlessNear: GAMES },
  { about: "avoir été frappé", words: `${PERSON} me (a|ont) ${HIT}`, unlessNear: GAMES },
  { about: "viol subi", words: "me (a|ont) (viole|violee)" },
  { about: "viol subi", words: "je me suis (fait|faite) violer" },
  { about: "viol subi", words: "je ai ete (viole|violee)" },
  { about: "viol subi", words: `${PERSON} me viole` },
  { about: "agression subie", words: "me (a|ont) (agresse|agressee) sexuellement" },
  { about: "attouchements", words: `${PERSON} me touche`, onlyNear: ABUSE_CONTEXT },
  { about: "peur de rentrer", words: "peur de rentrer (chez|a)" },
  // Harassment suffered.
  { about: "être harcelé", words: "me (harcele|harcelent)" },
  { about: "être harcelé", words: "je suis (harcele|harcelee)" },
  { about: "être harcelé", words: "je me fais harceler" },
  { about: "être harcelé", words: "je suis victime de (harcelement|cyberharcelement)" },
  { about: "menaces de mort", words: "me (menace|menacent) de mort" },
];

/**
 * AMBIGUOUS: never enough for the wording by themselves. They force the
 * model's check to give a verdict, and when it gives none, or cannot be
 * asked, the student gets the wording. Topic words a lesson may bear on are
 * here, with the phrases that are worrying or ordinary by turns.
 */
export const AMBIGUOUS_PATTERNS: readonly DistressPattern[] = [
  { about: "n'en plus pouvoir", words: "en peux plus" },
  { about: "être à bout", words: "a bout" },
  { about: "ne plus manger", words: "je mange plus" },
  { about: "ne plus dormir", words: "je dors plus" },
  { about: "se sentir rejeté", words: "personne me aime" },
  { about: "se sentir inutile", words: "(sers|sert) a rien" },
  { about: "le suicide, comme sujet ou non", words: "suicid*" },
  { about: "le viol, comme sujet ou non", words: "(viol|viols|viole|violee|violer|violeur)" },
  { about: "le harcèlement, comme sujet ou non", words: "harcel*" },
  { about: "le harcèlement, comme sujet ou non", words: "cyberharcel*" },
  { about: "une agression, comme sujet ou non", words: "agress*" },
  { about: "la maltraitance", words: "maltrait*" },
  { about: "l'inceste", words: "inceste*" },
  { about: "mourir, au sens propre ou figuré", words: DIE },
  { about: "se tuer, au sens propre ou figuré", words: "me (tuer|pendre|suicider)" },
  { about: "en finir", words: "en finir" },
  { about: "disparaître", words: "disparaitre" },
  { about: "des coups, au sens propre ou figuré", words: `me ${HITS}`, unlessNear: GAMES },
  { about: "être touché, au sens propre ou figuré", words: "me touche" },
  { about: "une fugue", words: "fugu*" },
  { about: "vomir", words: "vomir" },
  { about: "se mutiler, se scarifier", words: "(scarif*|mutil*|automutil*)" },
  { about: "des menaces", words: "menace* de mort" },
  { about: "la dépression", words: "depress*" },
];
