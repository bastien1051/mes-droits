# Déployer Mes Droits sur Cloudflare

Le Worker s'appelle `mes-droits`. L'adresse prévue est `https://mes-droits.bastien1051.workers.dev`.

Le compte visé est le plan gratuit : Worker, fichiers statiques, D1 et KV. R2 n'est pas activé et n'est pas utilisé. Le cron dispose de 10 ms de CPU par passage. L'attente réseau ne compte pas dans ce temps ; lire ou décompresser une grosse archive, si.

## Déploiement

Sur une machine Linux, avec seulement ces deux variables :

```bash
export CLOUDFLARE_API_TOKEN=...
export CLOUDFLARE_ACCOUNT_ID=...
bash scripts/build-and-deploy.sh
```

Le script :

1. lit l'index LEGI et télécharge le stock global puis les incréments manquants ;
2. reconstruit `public/corpus` en JSON compact ;
3. reconstruit les fiches vérifiées, les valeurs Service-Public et la petite liste d'articles suivis ;
4. refuse le déploiement si le corpus dépasse 20 000 fichiers ou 25 Mio par fichier ;
5. crée la base D1 `mes-droits` et l'espace KV `mes-droits-state` s'ils n'existent pas ;
6. applique les migrations et déploie le Worker `mes-droits`.

Les identifiants PISTE ne sont pas nécessaires au déploiement. Ils ne doivent pas être écrits dans le dépôt.

## Stockage

Le corpus en vigueur est servi en fichiers statiques. Chaque fichier JSON est compact. Cloudflare peut le compresser pendant le transport. Le navigateur lit les fragments lui-même : une recherche ou l'ouverture d'un article ne fait pas analyser ces fichiers par le Worker.

D1 garde seulement les articles modifiés après le déploiement. KV garde le curseur, la file d'attente, les valeurs officielles et l'état de santé.

La mesure à jour est dans `docs/CORPUS.md`.

## Mise à jour automatique

Le cron tourne toutes les heures, à la minute 20. Chaque passage fait une seule petite étape, puis enregistre l'étape suivante dans KV.

Le cron ne télécharge jamais `LEGI_*.tar.gz` et ne décompresse aucune archive.

### Sans PISTE_CLIENT_ID et PISTE_CLIENT_SECRET

- Il lit l'index LEGI, qui fait environ 9 Ko, et note les incréments plus récents que le corpus livré.
- Il relit une fiche Service-Public par passage : Smic, aide juridictionnelle, taux d'intérêt légal.
- Il ne change pas le texte des articles.
- `/api/health` indique `mode: "sans-piste"`, les incréments en attente, et que la dernière version bonne est conservée.

### Avec les deux secrets PISTE

Créer un compte gratuit sur https://piste.gouv.fr, accepter les CGU de l'API Légifrance, puis :

```bash
npx wrangler secret put PISTE_CLIENT_ID
npx wrangler secret put PISTE_CLIENT_SECRET
```

Ensuite, quand l'index signale un incrément :

- le cron obtient un jeton OAuth ;
- il met en file les articles cités par les fiches guidées ;
- il lit `POST /list/code` pour voir quels codes ont une date de mise à jour plus récente ;
- il lit le sommaire d'un texte modifié, seulement si la réponse reste sous 180 000 caractères ;
- il appelle `POST /consult/getArticle` pour quelques articles, puis écrit le texte officiel dans D1 ;
- à la lecture, `/api/article/` renvoie d'abord cet écart. S'il n'y a pas d'écart, le navigateur lit le corpus statique.

Si un sommaire dépasse la taille acceptée par le cron, le texte est noté dans `needsRebuild`. Le corpus statique reste affiché jusqu'à une reconstruction avec `scripts/build-and-deploy.sh`.

Un article abrogé ou supprimé est marqué dans D1. L'application dit alors qu'il n'est plus en vigueur, sans inventer de remplacement.

### Si une source échoue

Le passage est marqué en échec dans `/api/health`. Les valeurs et les articles déjà enregistrés restent en place. Le corpus statique n'est pas effacé.

## Santé

`GET /api/health` indique :

- si PISTE est configuré ;
- le dernier incrément appliqué ;
- les incréments en attente ;
- les textes à reconstruire ;
- le dernier passage et la dernière version bonne.

## Limites vérifiées et limites restantes

- Plan gratuit Workers : 10 ms de CPU par requête et par cron, 100 000 requêtes par jour, 5 crons par compte.
- Fichiers statiques : 20 000 fichiers, 25 Mio chacun.
- L'index LEGI ne donne pas la liste des articles modifiés. Sans PISTE, le cron ne peut donc pas savoir quel article a changé sans ouvrir l'archive, ce qu'il refuse de faire.
- Les appels PISTE réels n'ont pas été faits ici : aucun identifiant PISTE n'était disponible. Le parcours est couvert par des tests avec des réponses simulées.
- La recherche plein texte utilise l'index du corpus livré. Un article nouveau, absent de cet index, apparaît à la lecture s'il est dans D1, et entre dans la recherche à la reconstruction suivante.
- Le compte peut déjà utiliser des crons. Le plan gratuit en accepte 5.
