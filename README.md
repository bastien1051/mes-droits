# Mes Droits

Application web pour comprendre et défendre ses droits en France, sans être juriste.

Elle s'appuie uniquement sur des textes officiels :
- le fonds LEGI de la DILA (codes en vigueur et lois clés) ;
- les fiches Service-Public.gouv.fr.

Si un article n'est pas dans la base vérifiée, l'application le dit et n'invente rien.

## Utiliser en local

Après avoir construit `public/corpus` et `public/data/situations.json` (voir `DEPLOY.md`) :

```bash
npm test
node scripts/dev-server.mjs
```

Ouvrir http://127.0.0.1:8787

## Contenu

- Recherche d'un problème en langage courant, avec dictée si le navigateur le permet
- Fiches par domaine, dont le pénal
- Les 76 codes en vigueur et 9 lois clés, 166 353 articles applicables au 30 décembre 2026, consultables et cherchables
- Taille mesurée du corpus : 437,85 Mio en 2 334 fichiers, voir `docs/CORPUS.md`
- Lettres prêtes à envoyer, export PDF
- Dossier personnel stocké sur l'appareil
- Mise à jour automatique par cron Cloudflare

Voir `DEPLOY.md` pour la mise en ligne gratuite sur workers.dev. Le script `scripts/build-and-deploy.sh` reconstruit le corpus et déploie le Worker `mes-droits`.
