# Corpus officiel Mes Droits

Mesure faite le 30 décembre 2026, après application du stock LEGI `Freemium_legi_global_20261108-140000.tar.gz` et des incréments jusqu'à `LEGI_20261229-221310.tar.gz`.

## Contenu

| Élément | Quantité |
| --- | ---: |
| Codes en vigueur | 76 |
| Lois clés hors codes | 9 |
| Articles applicables | 166 353 |
| dont `VIGUEUR` | 160 809 |
| dont `ABROGE_DIFF` encore applicables | 5 544 |

`ABROGE_DIFF` signifie que l'article s'applique encore aujourd'hui, avec une abrogation déjà programmée. Exemple vérifié : Code de procédure pénale, article 40, applicable jusqu'au 1er janvier 2029. `VIGUEUR_DIFF` n'est pas inclus avant sa date d'entrée en vigueur. À partir de `DATE_DEBUT`, et avant `DATE_FIN`, l'article est ajouté si aucune version officielle actuelle du même article n'est présente, même lorsque la DILA publie le changement d'état plus tard dans la journée.

Lois clés incluses :
- loi n° 89-462 du 6 juillet 1989 (baux d'habitation), 77 articles
- loi n° 65-557 du 10 juillet 1965 (copropriété), 160 articles
- loi n° 78-17 du 6 janvier 1978 (informatique et libertés), 133 articles
- loi n° 2005-102 du 11 février 2005, 32 articles
- loi n° 71-1130 du 31 décembre 1971, 110 articles
- loi n° 91-647 du 10 juillet 1991 (aide juridique), 101 articles
- loi n° 2016-1547 du 18 novembre 2016, 35 articles
- loi organique n° 2011-333 du 29 mars 2011 (Défenseur des droits), 41 articles
- loi du 29 juillet 1881 (presse), 82 articles

## Taille

| Partie | Octets | Mio |
| --- | ---: | ---: |
| Texte des articles | 225 793 517 | 215,33 |
| Sommaires | 48 272 505 | 46,04 |
| Index de recherche | 148 420 180 | 141,54 |
| Index de lecture (numéro, identifiant) | 36 598 672 | 34,90 |
| Catalogue | 35 160 | 0,03 |
| **Total** | **459 120 034** | **437,85** |

Fichiers : 2 334. Plus gros fichier : `search/con.json`, 5,24 Mio.

## Pourquoi ce découpage

Le compte Cloudflare utilisé n'a pas R2 activé. Le plan gratuit Workers accepte 20 000 fichiers statiques et 25 Mio par fichier. 2 335 fichiers et 437,85 Mio tiennent dans ces plafonds. Les fichiers sont du JSON compact. Les lectures de fichiers statiques n'utilisent pas le CPU du Worker. Le navigateur lit ces fragments lui-même.

Le corpus n'est pas versionné dans Git : il se reconstruit avec `scripts/build-and-deploy.sh`. Les mises à jour suivantes sont des écarts écrits dans D1, pas une réécriture des 438 Mio. Le cron n'ouvre pas les archives LEGI.

D1 gratuit : 500 Mo par base. Les écarts quotidiens restent très en dessous, tant que le stock statique n'est pas recopié dans D1.
