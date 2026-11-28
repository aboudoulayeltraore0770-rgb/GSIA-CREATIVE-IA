# GSIA CREATIVE AI — Replicate + Cloudflare R2

## Fichiers à remplacer / ajouter

Remplacer à la racine du dépôt :
- `server.js`
- `providers.js`
- `package.json`
- `app.js`

Ajouter à la racine :
- `storage.js`

Conserver :
- `db.js`
- `index.html`
- `styles.css`
- `manifest.webmanifest`
- `sw.js`

Le serveur effectue une migration SQLite non destructive en ajoutant les colonnes manquantes à `generations`.

## 1. Préparer Cloudflare R2

1. Ouvrir Cloudflare Dashboard > R2 Object Storage.
2. Créer un bucket nommé `gsia-creative-ai`.
3. Créer un jeton API R2 avec les droits Object Read & Write limités à ce bucket.
4. Copier l'Account ID, Access Key ID et Secret Access Key.
5. Activer l'accès public du bucket via un domaine personnalisé, par exemple `media.ton-domaine.com`.
6. Vérifier que le domaine public permet de lire une image du bucket.

Renseigner `R2_PUBLIC_BASE_URL` avec le domaine public exact, sans slash final.
Exemple : `https://media.ton-domaine.com`

Ne jamais mettre les clés R2 dans GitHub ou dans le navigateur.

## 2. Variables Railway

Dans Railway > service backend > Variables, ajouter :

- `AI_MODE` = `replicate`
- `REPLICATE_API_TOKEN` = token Replicate
- `REPLICATE_IMAGE_MODEL` = `black-forest-labs/flux-schnell`
- `REPLICATE_VIDEO_MODEL` = `minimax/hailuo-2.3-fast`
- `R2_ACCOUNT_ID` = Account ID Cloudflare
- `R2_ACCESS_KEY_ID` = Access Key ID R2
- `R2_SECRET_ACCESS_KEY` = Secret Access Key R2
- `R2_BUCKET` = `gsia-creative-ai`
- `R2_PUBLIC_BASE_URL` = URL publique du domaine R2
- `JWT_SECRET` = chaîne aléatoire forte de 64 caractères ou plus
- `ADMIN_EMAIL` = adresse de l'administrateur
- `ADMIN_PASSWORD` = mot de passe administrateur fort
- `APP_URL` = origine du frontend ou du domaine de l'application
- `DB_FILE` = `./data/gsia.sqlite`

Important : configure un volume Railway monté sur `/app/data` et conserve `DB_FILE=./data/gsia.sqlite`, afin que SQLite survive aux redéploiements. Pour une production multi-instance, utiliser PostgreSQL.

## 3. Installer les dépendances

Le `package.json` fourni ajoute AWS SDK S3 et Multer. Railway exécutera `npm install` puis `npm start` au déploiement.

## 4. Mise à jour de l'interface image-vers-vidéo

Dans `index.html`, à l'intérieur de `<div id="videoOptions" ...>`, ajouter avant la fermeture `</div>` :

```html
<label class="field-label" for="videoImage">Image de départ (facultatif)</label>
<input id="videoImage" type="file" accept="image/png,image/jpeg,image/webp">
<small>Choisissez une image pour l'animer. Sans image, la vidéo sera créée à partir du texte.</small>
```

Le champ doit être à l'intérieur de `videoOptions`.

Le `app.js` fourni gère déjà le téléversement, le suivi asynchrone, la galerie vidéo et le rendu des résultats. Le bouton Générer :
1. Si `type === "video"` et qu'un fichier est sélectionné dans `#videoImage`, envoyer le fichier en `FormData` vers `POST /api/uploads/reference-image` avec l'en-tête `Authorization: Bearer TOKEN`.
2. Récupérer `imageUrl` dans la réponse.
3. Envoyer ensuite `/api/generate` avec `options.firstFrameUrl = imageUrl`.
4. Après la réponse de génération, interroger `GET /api/generations/{generation.id}` toutes les 3 à 5 secondes jusqu'à `succeeded`, `failed` ou `canceled`.
5. Afficher le résultat vidéo avec `<video controls playsinline src="URL_R2"></video>` et une image avec `<img src="URL_R2">`.

Le backend renvoie immédiatement un identifiant de génération, car les tâches vidéo Replicate sont asynchrones. Il ne faut pas attendre le fichier dans la requête initiale.

## 5. Tests après déploiement

1. Ouvrir `https://TON-SERVICE-RAILWAY.up.railway.app/api/health`.
2. Vérifier `ok: true`, `aiMode: "replicate"` et `storage: "cloud-configured"`.
3. Se connecter à GSIA CREATIVE AI.
4. Générer une image simple.
5. Vérifier que la galerie affiche une URL de ton domaine R2.
6. Générer une vidéo avec texte.
7. Générer une vidéo avec une image de départ.
8. Vérifier qu'une tâche échouée rembourse les crédits automatiquement.

## 6. Crédits et coûts

Les règles applicatives existantes sont conservées : 2 crédits par image et 5 crédits par vidéo. Ces valeurs ne garantissent pas que le coût réel Replicate soit couvert. Compare les tarifs des modèles avec tes crédits et ajuste les tarifs/limites avant d'ouvrir l'accès au public.

## 7. Sécurité et limites

- Le token Replicate et les clés R2 restent exclusivement sur Railway.
- R2 doit être configuré avec un domaine public ou un mécanisme d'accès public contrôlé ; ce projet utilise `R2_PUBLIC_BASE_URL`.
- L'upload de référence est limité à 12 Mo et JPG/PNG/WEBP.
- Le téléchargement des résultats Replicate est limité à 25 Mo pour les images et 250 Mo pour les vidéos.
- Le modèle Hailuo 2.3 Fast accepte des durées de 6 ou 10 secondes. Le serveur convertit les choix inférieurs à 10 en 6 secondes et les autres en 10 secondes.
- Le paiement Premium reste une demande en attente validée manuellement par l'administrateur. Aucun paiement Mobile Money n'est prélevé automatiquement.
