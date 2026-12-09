# ✨ Nova — ton assistante IA

Nova est une assistante IA qui répond à **toutes tes questions**, simples ou complexes, avec une vraie personnalité humaine.
Elle peut **chercher sur le web**, fouiller **Wikipédia**, utiliser **Google** (optionnel) et **se souvient de toi** d'une conversation à l'autre.

## Fonctionnalités

- 💬 **Interface moderne** : thème sombre/clair, fonctionne sur ordinateur et mobile, réponses en direct (streaming), Markdown, tableaux, code.
- 📎 **Photos et fichiers** : envoie une photo (exercice, objet, document), un PDF (mode Pro) ou un fichier texte/CSV/code ; colle ou glisse-dépose directement.
- 🧮 **Calculs exacts**, conversions, statistiques (exécution de code dans un bac à sable).
- 🌦️ **Météo** et 💱 **taux de change** en direct, sans clé.
- 🔄 **Régénérer** une réponse.
- 🔎 **Recherche web intégrée** : actualité, astuces de jeux vidéo (ex. GTA VI), prix, sorties… avec les sources affichées.
- 🖼️ **Vraies images** : demande « montre-moi la montre la plus rare de GTA 6 » et Nova affiche l'image trouvée (wikis Fandom des jeux, Wikipédia, Wikimedia Commons, Google Images si configuré), avec la source. Clique pour agrandir.
- 📚 **Wikipédia** : histoire, personnages historiques, sciences, géographie (langue au choix).
- 🌐 **Google** (optionnel) : ajoute ta clé *Google Custom Search* dans les réglages.
- 🧠 **Mémoire à long terme** : Nova retient ce que tu lui dis sur toi (prénom, goûts, projets) et s'en sert dans toutes les conversations. Tu peux voir, modifier et effacer ses souvenirs.
- 🗂️ **Historique des conversations** avec recherche.
- 🎙️ **Dictée vocale** et 🔊 **lecture à voix haute**.
- 💭 Affichage optionnel du **raisonnement** de Nova.
- 💾 Export / import de toutes tes données.

## Utilisation

1. Ouvre le site : **https://zoro557944.github.io/Nova-AI/**
2. Pose ta question, c'est tout ! **Aucune clé API n'est nécessaire.**
   - **Mode gratuit (par défaut)** : au premier message, une fenêtre [Puter](https://puter.com) te demande de créer un compte gratuit
     ou de te connecter. C'est ce service qui fournit l'IA gratuitement (avec une limite d'utilisation fixée par Puter).
   - **Mode Pro (facultatif)** : colle une clé API Claude dans ⚙️ Réglages (à créer sur [console.anthropic.com](https://console.anthropic.com/settings/keys))
     pour débloquer la recherche web intégrée et le choix du modèle :
     - **Nova Pro** (Claude Opus 5.5) — le plus intelligent
     - **Nova Rapide** (Claude Sonnet 5.5) — rapide et très capable
     - **Nova Éclair** (Claude Haiku 5.5) — ultra rapide et économique

> 🔒 Ta clé, ta mémoire et tes conversations sont stockées **uniquement dans ton navigateur** (localStorage).
> La clé n'est envoyée qu'à `api.anthropic.com`. Ne partage pas ton navigateur ou ta sauvegarde avec quelqu'un en qui tu n'as pas confiance.

## Mise en ligne

### Netlify (recommandé)

Le dépôt est prêt pour Netlify (`netlify.toml` inclus) :

1. Sur [app.netlify.com](https://app.netlify.com) : **Add new site → Import an existing project → GitHub**, puis choisis `Nova-AI`.
2. Laisse les réglages proposés (pas de commande de build, dossier publié : `.`) et clique sur **Deploy**.

Sur Netlify, Nova profite en plus d'une petite fonction serveur (`netlify/functions/web.mjs`) qui lit les pages web
pour ses recherches Google en mode gratuit, sans dépendre d'un service tiers. Chaque modification poussée sur `main`
est redéployée automatiquement.

### GitHub Pages

**Settings → Pages → Deploy from a branch → `main` / `/ (root)`**. Le site est alors sur `https://<pseudo>.github.io/Nova-AI/`.

### Après une modification du code

Lance `./scripts/bump-version.sh` avant de pousser : il change le numéro de version des fichiers pour que les navigateurs
chargent bien la nouvelle version (sinon un ancien affichage peut rester en cache).

### Tester en local

```bash
python3 -m http.server 8000
# puis ouvre http://localhost:8000
```

## Structure

```
index.html            Page principale
css/style.css         Design
js/app.js             Interface (conversations, réglages, mémoire, voix)
js/nova.js            Personnalité de Nova + boucle d'appel à l'API Claude (mode Pro)
js/free.js            Mode gratuit sans clé (Puter.js)
netlify/functions/    Fonction serveur Netlify (lecture de pages web)
netlify.toml          Configuration Netlify
js/tools.js           Outils : recherche web, Wikipédia, Google, mémoire
js/store.js           Stockage local (réglages, mémoire, conversations)
js/vendor/libs.js     SDK Anthropic + marked + DOMPurify (pré-assemblés)
```

### Mettre à jour les bibliothèques

```bash
npm i @anthropic-ai/sdk marked dompurify esbuild
printf 'export { default as Anthropic } from "@anthropic-ai/sdk";\nexport { marked } from "marked";\nexport { default as DOMPurify } from "dompurify";\n' > entry.js
npx esbuild entry.js --bundle --format=esm --minify --platform=browser --outfile=js/vendor/libs.js
```
