# Email to Mistral: marking of API output

Draft for the owner to send from `admin@ecoleonline.fr` to Mistral's support or legal
contact. It asks the questions of `classification-memo.md`, duty 4, and confirms the data
terms the spec requires; file the answer under issue 40.

---

**Objet :** Marquage des textes générés via l'API (article 50(2) du règlement IA) et
traitement des données

Madame, Monsieur,

Notre association a développé École Online, un outil gratuit de révision du bac pour les
lycéens. Son tuteur appelle vos modèles par l'API de La Plateforme. Au sens du règlement
(UE) 2024/1689, nous sommes le fournisseur de ce système d'IA, et nous souhaitons remplir
l'obligation de marquage de l'article 50(2) en nous appuyant sur votre solution si elle
existe. Mistral AI a signé la section 1 du code de bonnes pratiques sur la transparence
des contenus générés par l'IA ; c'est pourquoi nous vous interrogeons.

Pourriez-vous nous répondre par écrit sur les points suivants ?

1. Les textes renvoyés par l'API de chat (`/v1/chat/completions`, modèle
   `mistral-large-2512`) portent-ils un marquage lisible par machine, par exemple un filigrane, au sens de
   l'article 50(2) ?
2. Ce marquage est-il actif par défaut, ou faut-il l'activer par un paramètre de requête ?
   Dans ce cas, lequel ?
3. Comment un tiers peut-il détecter ce marquage : outil, API ou procédure publique ?
4. Le marquage subsiste-t-il lorsque le texte, reçu en flux (streaming), est affiché tel
   quel ?
5. Pouvez-vous confirmer que nos requêtes sont traitées dans l'Union européenne et
   qu'elles ne servent pas à entraîner vos modèles, et nous indiquer le document
   contractuel qui le prévoit ?

Nos utilisateurs sont en majorité mineurs ; vos réponses figureront dans notre dossier
de conformité. Nous vous remercions de votre réponse.

Veuillez agréer, Madame, Monsieur, l'expression de nos salutations distinguées.

[Nom], pour l'association [nom de l'association]
admin@ecoleonline.fr
