"""Hand transcription data for build.py (read from the rendered PDF pages)."""

# (page, first words of the line): lines of running prose that open a new paragraph.
# The text extraction carries no paragraph marks, so these were read off the pages.
PARAGRAPH_STARTS = [
    (5, "Elle commence"), (5, "Il s’agit ainsi"), (5, "Cette partie donne"),
    (5, "Dans les sections"), (5, "Il importe"), (5, "La décomposition"),
    (6, "L’étude générale"), (6, "Des propriétés"), (6, "Les concepts"),
    (7, "Les figures"),
    (9, "Les buts"), (9, "Les difficultés"), (9, "En classe de première"),
    (9, "La notion de limite"),
    (10, "Les objectifs sont"), (10, "Lors de"), (10, "Les suites interagissent"),
    (10, "En classe terminale, le thème"), (10, "Le travail sur"), (10, "Le dernier volet"),
    (10, "On introduit"), (10, "L’intégrale est"), (10, "La méthode des rectangles"),
    (10, "On trouve"), (10, "Les procédés"), (10, "Le calcul différentiel"),
    (10, "Les travaux de Newton"),
    (12, "L’étude des fonctions convexes"),
    (14, "L’équation y’ = ay"), (14, "Pour travailler"),
    (15, "On met en regard"),
    (16, "Le schéma de Bernoulli est"), (16, "On l’introduit"), (16, "Les deux premiers"),
    (16, "Dans la troisième"), (16, "Un résultat majeur"),
    (17, "Au début"), (17, "L’introduction de méthodes"),
    (18, "Les élèves ont déjà"), (18, "L’objectif est de rendre"),
    (18, "La démonstration de la"), (18, "Les variables indépendantes"),
    (18, "L’additivité de la variance pour la somme"),
    (19, "Pour cela"), (19, "Il est utile"),
    (20, "Les algorithmes peuvent"), (20, "L’algorithmique trouve"),
    (20, "Les élèves doivent"), (20, "Pour le complémentaire"),
    (20, "La notion de fonction, que"),
    (21, "Le symbole de somme"), (21, "Les élèves apprennent"),
]

# code -> ordered list of (old, new). Every entry was read off the rendered page.
#   (old, new)          literal replacement of every occurrence
#   ("re:<regex>", new) regex replacement (used where the extraction of a formula is garbage)
#   ("var:", "k n")     wrap the standalone italic letters k and n in dollars
# \uf0xx are the Symbol-font code points pypdf returns ( sigma,  mu,  delta,
#  the vector arrow). build.py fails if a patch does not apply.
SIGMA, MU, DELTA, ARROW = "", "", "", ""
PINF = ("+ ∞", r"$+\infty$")
MINF = ("– ∞", r"$-\infty$")
BINOM_LAW = ("ℬ(n,p)", r"$\mathcal{B}(n,p)$")
E_PRODUCT = ("E(XY) = E(X)E(Y)", "$E(XY) = E(X)E(Y)$")

PATCHES = {
    # --- Algèbre et géométrie ---
    "AG.I1": [("var:", "k")],
    "AG.1.I1": [("ensemble Ak des", "ensemble $A^k$ des"), ("ensemble A.", "ensemble $A$."),
                ("var:", "k")],
    "AG.1.C2": [("var:", "k n")],
    "AG.1.C3": [("{0,1}", r"$\{0,1\}$"), ("var:", "n")],
    "AG.1.C4": [("Définition de n! Nombre", "Définition de $n!$ Nombre"), ("var:", "k n")],
    "AG.1.C5": [("var:", "k n")],
    "AG.1.C6": [("re:^Pour 0 ⩽ k ⩽ n, formules : .*$",
                 r"Pour $0 \leqslant k \leqslant n$, formules : "
                 r"$\binom{n}{k} = \frac{n(n-1)\dots(n-k+1)}{k!} = \frac{n!}{(n-k)!k!}$.")],
    "AG.1.C7": [("k = 0, 1, 2", "$k = 0, 1, 2$")],
    "AG.1.D1": [("re:relation : .*$", r"relation : $\sum_{k=0}^{n} \binom{n}{k} = 2^n$.")],
    "AG.1.E1": [("re:entier n donné, génération de la liste des coefficients .* à l’aide",
                 r"entier $n$ donné, génération de la liste des coefficients $\binom{n}{k}$ "
                 r"à l’aide")],
    "AG.3.C5": [("re:Développement de .*, formules",
                 r"Développement de $\|\vec{u}+\vec{v}\|^2$, formules")],
    "AG.3.C7": [("re:un point A et un vecteur non nul n" + ARROW
                 + " ?, plan passant par A et normal à n" + ARROW + r" ?\.$",
                 r"un point $A$ et un vecteur non nul $\vec{n}$, plan passant par $A$ et "
                 r"normal à $\vec{n}$.")],
    "AG.3.D1": [("un point M sur un plan 𝒫 est le point de 𝒫 le plus proche de M.",
                 r"un point $M$ sur un plan $\mathcal{P}$ est le point de $\mathcal{P}$ "
                 r"le plus proche de $M$.")],
    "AG.4.I1": [("ℝ3", r"$\mathbb{R}^3$")],
    "AG.4.D1": [("re:au vecteur n" + ARROW + r" ?et passant par le point A\.$",
                 r"au vecteur $\vec{n}$ et passant par le point $A$.")],
    # --- Analyse ---
    "AN.I1": [("dépendant d’un entier n.", "dépendant d’un entier $n$."),
              ("ƒ(x) = k a des", "$f(x) = k$ a des"),
              ("fonction continue ƒ,", "fonction continue $f$,"),
              ("différentielle y’ = ƒ.", "différentielle $y' = f$."),
              ("forme y’ = ay + b,", "forme $y' = ay + b$,")],
    "AN.1.C1": [("La suite (un) tend vers + ∞ si tout intervalle de la forme [A;+∞[ contient "
                 "toutes les valeurs un à partir",
                 r"La suite $(u_n)$ tend vers $+\infty$ si tout intervalle de la forme "
                 r"$[A;+\infty[$ contient toutes les valeurs $u_n$ à partir"), MINF],
    "AN.1.C2": [("La suite (un) converge vers le nombre réel 𝓁 si tout intervalle ouvert "
                 "contenant 𝓁 contient toutes les valeurs un à",
                 r"La suite $(u_n)$ converge vers le nombre réel $\ell$ si tout intervalle "
                 r"ouvert contenant $\ell$ contient toutes les valeurs $u_n$ à")],
    "AN.1.C5": [("(qn) où q est", "$(q^n)$ où $q$ est")],
    "AN.1.K1": [PINF, MINF],
    "AN.1.D1": [PINF],
    "AN.1.D2": [("(qn)", "$(q^n)$")],
    "AN.1.D3": [PINF],
    "AN.1.D4": [PINF, MINF],
    "AN.1.E2": [(r"re:approchées de π, e, .*, ln\(2\), etc\.$",
                 r"approchées de $\pi$, $\mathrm{e}$, $\sqrt{2}$, $\frac{1+\sqrt{5}}{2}$, "
                 r"$\ln(2)$, etc.")],
    "AN.2.C1": [PINF, MINF],
    "AN.2.K1": [("± ∞", r"$\pm\infty$")],
    "AN.2.D1": [("x ↦ x n et exp en + ∞.", r"$x \mapsto x^n$ et $\exp$ en $+\infty$.")],
    "AN.3.C1": [("notation v ○ u. Relation (v ○ u)’ = (v’ ○ u) × u’ pour",
                 r"notation $v \circ u$. Relation $(v \circ u)' = (v' \circ u) \times u'$ pour")],
    "AN.3.C3": [("croissance de ƒ’, la positivité de ƒ’’.",
                 "croissance de $f'$, la positivité de $f''$.")],
    "AN.3.K4": [("d’une fonction ƒ à partir de la donnée de tableaux de variations de ƒ, "
                 "de ƒ’ ou de ƒ’’.",
                 "d’une fonction $f$ à partir de la donnée de tableaux de variations de $f$, "
                 "de $f'$ ou de $f''$.")],
    "AN.3.K5": [("graphique de ƒ, de ƒ’ ou de ƒ’’ les intervalles où ƒ est",
                 "graphique de $f$, de $f'$ ou de $f''$ les intervalles où $f$ est")],
    "AN.3.D1": [("Si ƒ’’ est positive, alors la courbe représentative de ƒ est",
                 "Si $f''$ est positive, alors la courbe représentative de $f$ est")],
    "AN.3.A2": [("var:", "n")],
    "AN.4.K1": [("ƒ(x) = k :", "$f(x) = k$ :")],
    "AN.4.K2": [("continue ƒ d’un", "continue $f$ d’un"),
                ("un+1 = ƒ(un).", "$u_{n+1} = f(u_n)$.")],
    "AN.4.A2": [("de ℝ dans ℝ telles que ƒ(x + y) = ƒ(x) + ƒ(y) pour tous réels x, y.",
                 r"de $\mathbb{R}$ dans $\mathbb{R}$ telles que $f(x + y) = f(x) + f(y)$ "
                 r"pour tous réels $x$, $y$.")],
    "AN.5.C1": [("notée ln,", r"notée $\ln$,")],
    "AN.5.C4": [PINF],
    "AN.5.C5": [("x ↦ x n en 0 et en + ∞.", r"$x \mapsto x^n$ en 0 et en $+\infty$.")],
    "AN.5.D2": [("x ↦ x ln(x).", r"$x \mapsto x \ln(x)$.")],
    "AN.5.A1": [("Pour α dans ℝ, fonction x ↦ xα.",
                 r"Pour $\alpha$ dans $\mathbb{R}$, fonction $x \mapsto x^\alpha$.")],
    "AN.5.A2": [("re:^Pour x dans ℝ, limite de .*$",
                 r"Pour $x$ dans $\mathbb{R}$, limite de $\left(1+\frac{x}{n}\right)^n$.")],
    "AN.6.K1": [("cos(x) = a, une inéquation de la forme cos(x) ⩽ a sur [-π,π].",
                 r"$\cos(x) = a$, une inéquation de la forme $\cos(x) \leqslant a$ sur "
                 r"$[-\pi,\pi]$.")],
    "AN.7.I1": [("L’équation y’ = ƒ est", "L’équation $y' = f$ est")],
    "AN.7.I2": [("L’équation y’ = ay + b est", "L’équation $y' = ay + b$ est"),
                ("Lorsque b = 0,", "Lorsque $b = 0$,")],
    "AN.7.I3": [(r"re:complète : y’ = y2, y’’ \+ .*y = 0\. Aucune",
                 r"complète : $y' = y^2$, $y'' + \omega^2 y = 0$. Aucune")],
    "AN.7.C1": [("différentielle y’ = ƒ.", "différentielle $y' = f$.")],
    "AN.7.C2": [("re:référence : x ↦ xn pour n ∈ ℤ, .*, exponentielle",
                 r"référence : $x \mapsto x^n$ pour $n \in \mathbb{Z}$, "
                 r"$x \mapsto \frac{1}{\sqrt{x}}$, exponentielle")],
    "AN.7.C3": [("différentielle y’ = ay, où a est", "différentielle $y' = ay$, où $a$ est"),
                ("différentielle y’ = ay + b.", "différentielle $y' = ay + b$.")],
    "AN.7.K1": [("(v’ ○ u) × u’.", r"$(v' \circ u) \times u'$.")],
    "AN.7.K2": [("y’ = ay + b (a ≠ 0) :", r"$y' = ay + b$ ($a \neq 0$) :")],
    "AN.7.K3": [("y’ = ay + ƒ :", "$y' = ay + f$ :")],
    "AN.7.D2": [("y’ = ay où a est", "$y' = ay$ où $a$ est")],
    "AN.7.E1": [("de y’ = ƒ, de y’ = ay + b.", "de $y' = f$, de $y' = ay + b$.")],
    "AN.8.I2": [("re:écritures .*$",
                 r"écritures $\int_a^b f(x)dx$ et $\sum_{i=1}^{n} f(x_i)\Delta x_i$.")],
    "AN.8.C1": [("segment [a,b],", "segment $[a,b]$,"),
                (r"re:représentative de ƒ\. Notation .*$",
                 r"représentative de $f$. Notation $\int_a^b f(x)dx$.")],
    "AN.8.C2": [(r"re:si ƒ est une fonction continue positive sur \[a,b\], alors la fonction Fa "
                 r"définie sur \[a,b\] par .* est la primitive de ƒ qui s’annule en a\.$",
                 r"si $f$ est une fonction continue positive sur $[a,b]$, alors la fonction "
                 r"$F_a$ définie sur $[a,b]$ par $F_a(x) = \int_a^x f(t)dt$ est la primitive "
                 r"de $f$ qui s’annule en $a$.")],
    "AN.8.C3": [(r"re:relation .* ?= F\(b\) - F\(a\) où F est une primitive quelconque de ƒ\. "
                 r"Notation .*$",
                 r"relation $\int_a^b f(x)dx = F(b) - F(a)$ où $F$ est une primitive "
                 r"quelconque de $f$. Notation $[F(x)]_a^b$.")],
    "AN.8.C5": [("re:primitives de .* ?lorsque ƒ est",
                 r"primitives de $\int_a^b f(x)dx$ lorsque $f$ est"),
                ("contenant a et b.", "contenant $a$ et $b$.")],
    "AN.8.D1": [(r"re:croissante ƒ sur \[a,b\], la fonction .* est une primitive de ƒ\. "
                 r"Pour toute primitive F d ƒ, relation .*$",
                 r"croissante $f$ sur $[a,b]$, la fonction $x \mapsto \int_a^x f(t)dt$ est "
                 r"une primitive de $f$. Pour toute primitive $F$ d $f$, relation "
                 r"$\int_a^b f(x)dx = F(b) - F(a)$.")],
    "AN.8.A2": [("re:Encadrement de .* par des",
                 r"Encadrement de $H_n = \sum_{k=1}^{n} \frac{1}{k}$ par des")],
    "AN.8.E3": [("ln(2).", r"$\ln(2)$.")],
    # --- Probabilités ---
    "PR.I1": [("succession de n épreuves", "succession de $n$ épreuves"),
              ("{0,1} n (ou {a,b} n)", r"$\{0,1\}^n$ (ou $\{a,b\}^n$)"),
              ("re:du facteur .* en théorie", r"du facteur $1/\sqrt{n}$ en théorie")],
    "PR.1.C1": [("(x1,…,xn) est", r"$(x_1,\dots,x_n)$ est"),
                ("composantes xi.", "composantes $x_i$.")],
    "PR.1.C3": [("var:", "n")],
    "PR.1.C4": [BINOM_LAW],
    "PR.1.K4": [("binomiale X, calculer", "binomiale $X$, calculer"),
                ("P(X = k), P(X ⩽ k), P(k ⩽ X ⩽ k’ ), en",
                 r"$P(X = k)$, $P(X \leqslant k)$, $P(k \leqslant X \leqslant k')$, en"),
                ("intervalle I pour", "intervalle $I$ pour"),
                ("P(X ∈ I ) est", r"$P(X \in I)$ est"),
                ("donnée α, ou supérieure à 1 - α.",
                 r"donnée $\alpha$, ou supérieure à $1 - \alpha$.")],
    "PR.1.D1": [("var:", "k")],
    "PR.1.E2": [("binomiale X et un réel strictement positif α, détermination du plus petit "
                 "entier k tel que P(X > k) ⩽ α.",
                 r"binomiale $X$ et un réel strictement positif $\alpha$, détermination du "
                 r"plus petit entier $k$ tel que $P(X > k) \leqslant \alpha$.")],
    "PR.2.I6": [E_PRODUCT],
    "PR.2.C1": [("E(X + Y) = E(X) + E(Y) et E(aX) = aE(X).",
                 "$E(X + Y) = E(X) + E(Y)$ et $E(aX) = aE(X)$.")],
    "PR.2.C2": [("indépendantes X,Y et relation d’additivité V(X + Y) = V(X) + V(Y). "
                 "Relation V(aX) = a2V(X).",
                 "indépendantes $X,Y$ et relation d’additivité $V(X + Y) = V(X) + V(Y)$. "
                 "Relation $V(aX) = a^2V(X)$.")],
    "PR.2.C4": [("taille n d’une", "taille $n$ d’une"),
                ("liste (X1,…,Xn) de", r"liste $(X_1,\dots,X_n)$ de"),
                ("somme Sn = X1 + … + Xn et de la moyenne Mn = Sn /n.",
                 r"somme $S_n = X_1 + \dots + X_n$ et de la moyenne $M_n = S_n/n$.")],
    "PR.2.A1": [E_PRODUCT,
                ("indépendantes X,Y. Application à la variance de X + Y.",
                 "indépendantes $X,Y$. Application à la variance de $X + Y$.")],
    "PR.3.I2": [(SIGMA, r"$\sigma$"), (MU, r"$\mu$"),
                ("aléatoire X est", "aléatoire $X$ est"),
                ("dispersion de X autour", "dispersion de $X$ autour"),
                ("écarts de X à", "écarts de $X$ à")],
    "PR.3.I3": [("2" + SIGMA, r"$2\sigma$"), (MU, r"$\mu$")],
    "PR.3.C1": [("re:aléatoire X d’espérance " + MU + " et de variance V, et quel que soit le "
                 "réel strictement positif " + DELTA + " ?: .*$",
                 r"aléatoire $X$ d’espérance $\mu$ et de variance $V$, et quel que soit le "
                 r"réel strictement positif $\delta$ : "
                 r"$P(|X - \mu| \geqslant \delta) \leqslant \frac{V(X)}{\delta^2}$.")],
    "PR.3.C2": [("re:Si Mn est la variable aléatoire moyenne d’un échantillon de taille n "
                 "d’une variable aléatoire d’espérance " + MU + " et de variance V, alors pour "
                 "tout " + DELTA + " > 0, .*$",
                 r"Si $M_n$ est la variable aléatoire moyenne d’un échantillon de taille $n$ "
                 r"d’une variable aléatoire d’espérance $\mu$ et de variance $V$, alors pour "
                 r"tout $\delta > 0$, "
                 r"$P(|M_n - \mu| \geqslant \delta) \leqslant \frac{V}{n\delta^2}$")],
    "PR.3.E1": [(r"re:probabilité de \(│Sn - pn│ > .*\), où Sn est",
                 r"probabilité de $(|S_n - pn| > \sqrt{n})$, où $S_n$ est"), BINOM_LAW],
    "PR.3.E3": [("re:^Simuler N échantillons de taille n d’une variable aléatoire d’espérance "
                 + MU + " et d’écart type " + SIGMA + r"\. Calculer l’écart type s de la série",
                 r"Simuler $N$ échantillons de taille $n$ d’une variable aléatoire "
                 r"d’espérance $\mu$ et d’écart type $\sigma$. Calculer l’écart type $s$ de "
                 r"la série"),
                (r"re:à comparer à .*?\. Calculer", r"à comparer à $\sigma/\sqrt{n}$. Calculer"),
                ("re:la moyenne et " + MU + r" est inférieur ou égal à ks, ou à .*, pour "
                 r"k = 1, 2, 3\.$",
                 r"la moyenne et $\mu$ est inférieur ou égal à $ks$, ou à "
                 r"$k\sigma/\sqrt{n}$, pour $k = 1, 2, 3$.")],
    "PR.3.A3": [("valeurs de n :", "valeurs de $n$ :"), ("n = 1 000", r"$n = 1\,000$"),
                ("n = 106", "$n = 10^6$"), ("n = 1023", "$n = 10^{23}$")],
    # --- Algorithmique et programmation, Vocabulaire ensembliste et logique ---
    "AL.I2": [("« ← »", r"« $\leftarrow$ »")],
    "VL.I2": [("∈, ⊂, ⋂, ⋃,", r"$\in$, $\subset$, $\cap$, $\cup$,"), ("var:", "n")],
    "VL.I3": [("sous-ensemble A de E,", "sous-ensemble $A$ de $E$,"),
              ("probabilités Ā, ou la notation E \\ A.",
               r"probabilités $\bar{A}$, ou la notation $E \setminus A$.")],
    "VL.I4": [("ℝ2", r"$\mathbb{R}^2$"), ("ℝ3", r"$\mathbb{R}^3$")],
    "VL.I5": [("𝚺", r"$\Sigma$")],
    "VL.K7": [("∀ et ∃", r"$\forall$ et $\exists$")],
}
