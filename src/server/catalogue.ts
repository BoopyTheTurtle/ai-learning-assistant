/**
 * The enseignements a Terminale générale student can declare. Codes are
 * stored; labels are shown.
 */
export const SPECIALITIES = {
  maths: "Mathématiques",
  "physique-chimie": "Physique-chimie",
  svt: "Sciences de la vie et de la Terre",
  ses: "Sciences économiques et sociales",
  hggsp: "Histoire-géographie, géopolitique et sciences politiques",
  hlp: "Humanités, littérature et philosophie",
  llcer: "Langues, littératures et cultures étrangères et régionales",
  llca: "Littérature, langues et cultures de l'Antiquité",
  nsi: "Numérique et sciences informatiques",
  si: "Sciences de l'ingénieur",
  arts: "Arts",
  "biologie-ecologie": "Biologie-écologie",
  eppcs: "Éducation physique, pratiques et culture sportives",
} as const;

export const OPTIONS = {
  "maths-expertes": "Mathématiques expertes",
  "maths-complementaires": "Mathématiques complémentaires",
  dgemc: "Droit et grands enjeux du monde contemporain",
  lvc: "Langue vivante C",
  lca: "Langues et cultures de l'Antiquité",
  eps: "Éducation physique et sportive",
  arts: "Arts",
} as const;

export type Speciality = keyof typeof SPECIALITIES;
export type Option = keyof typeof OPTIONS;

export const isSpeciality = (code: string): code is Speciality =>
  Object.hasOwn(SPECIALITIES, code);
export const isOption = (code: string): code is Option =>
  Object.hasOwn(OPTIONS, code);

/** The subjects every Terminale générale student follows, and the Grand oral. */
const COMMON_SUBJECTS = [
  "philosophie",
  "histoire-geographie",
  "enseignement-scientifique",
  "emc",
  "lva",
  "lvb",
  "eps",
  "grand-oral",
];

/**
 * The subject keys a programme or an exam spec may name: each spécialité as
 * `<code>-specialite`, each option by its code, and the common subjects.
 */
export const SUBJECTS: ReadonlySet<string> = new Set([
  ...Object.keys(SPECIALITIES).map((code) => `${code}-specialite`),
  ...Object.keys(OPTIONS),
  ...COMMON_SUBJECTS,
]);

export const isSubject = (key: unknown): key is string =>
  typeof key === "string" && SUBJECTS.has(key);
