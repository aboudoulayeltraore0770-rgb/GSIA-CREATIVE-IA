# GSIA CREATIVE AI — version de base

Application web progressive (PWA) avec interface responsive, authentification, crédits, galerie, espace administrateur et architecture de connexion aux moteurs de génération d'images et de vidéos.

## 1. Prérequis
- Node.js 20 ou supérieur
- npm
- Un hébergement Node.js pour le backend (un hébergement statique GitHub Pages ne suffit pas pour les API, la base de données et la protection des clés).

## 2. Installation locale
```bash
npm install
cp .env.example .env
```
Modifiez au minimum `JWT_SECRET`, `ADMIN_EMAIL` et `ADMIN_PASSWORD` dans `.env`, puis :
```bash
npm start
```
Ouvrez `http://localhost:3000`.

Le premier lancement crée automatiquement le compte administrateur indiqué dans `.env` si ce compte n'existe pas.

## 3. Mode démo et génération réelle
Par défaut, `AI_MODE=demo`. Ce mode sert des aperçus SVG explicitement marqués DEMO. Il ne consomme aucune API IA.

Pour les générations réelles, passez `AI_MODE=http` et renseignez `IMAGE_API_URL`, `IMAGE_API_KEY`, `IMAGE_MODEL`, `VIDEO_API_URL`, `VIDEO_API_KEY` et `VIDEO_MODEL`.

**Important :** les fournisseurs d'images et de vidéos n'utilisent pas tous le même format de requête/réponse. `src/providers.js` contient un adaptateur REST générique. Il faut mapper le corps de requête et les champs de réponse selon la documentation officielle du fournisseur retenu. Les tâches vidéo asynchrones nécessitent aussi un endpoint de suivi (polling ou webhook), qui dépend du fournisseur. Ne mettez jamais les clés API dans `public/` ou dans GitHub.

## 4. Fonctions incluses
- Inscription et connexion avec mot de passe haché.
- Session JWT.
- Crédits : 2 pour une image, 5 pour une vidéo.
- Historique personnel des générations.
- Offre gratuite et demande Premium (prix de base affiché : 1 000 F CFA/mois).
- Validation manuelle d'une demande de paiement par l'administrateur.
- Tableau de bord administrateur.
- PWA installable et cache des ressources statiques.
- Interface française responsive.

## 5. Limites à traiter avant une mise en production
1. Choisir les fournisseurs IA et adapter `src/providers.js` à leurs API officielles.
2. Ajouter la récupération des vidéos asynchrones, le stockage durable des médias et les URLs signées.
3. Choisir un agrégateur Mobile Money compatible avec le Togo (ex. prestataire local/agrégateur), configurer les clés et vérifier les paiements par webhook signé. Le bouton actuel crée une demande en attente ; il ne prélève pas d'argent.
4. Ajouter limitation de débit, vérification e-mail, réinitialisation de mot de passe, journalisation, sauvegardes et politique de confidentialité.
5. Déployer le backend derrière HTTPS. Pour plusieurs instances, remplacer SQLite par PostgreSQL.
6. Configurer `APP_URL` sur l'origine réelle du site.

## 6. Déploiement conseillé
- Frontend + backend : même service Node.js pour cette première version.
- Domaine : sous-domaine GSIASTUDIO.
- Base : SQLite en test, PostgreSQL en production.
- Médias : stockage objet compatible S3 ou équivalent.
- Secrets : variables d'environnement du serveur uniquement.

## 7. GitHub
Poussez le contenu du dossier dans un dépôt privé ou public. Ne poussez jamais `.env`, `data/` ou les clés API. GitHub Pages ne peut héberger que le frontend statique ; utilisez un hébergeur Node.js pour faire fonctionner les routes `/api`.
