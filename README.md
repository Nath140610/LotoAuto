# 🎱 Loto Auto

Vos cartons de loto qui se remplissent tout seuls.
Importez le PDF de la planche, choisissez vos cartons, touchez les numéros annoncés (ou laissez le micro les repérer) : l'appli surveille quines, doubles quines et cartons pleins.

- La planche importée est **partagée entre tous vos appareils** : importée depuis le téléphone, elle apparaît sur la tablette.
- Quand vous quittez l'appli en pleine partie, **la partie part sur Discord** : un PDF et un lien qui la remet exactement où elle en était.
- **Récap de fin de soirée** : toutes les parties, les gains et des statistiques, envoyés sur Discord.
- **Micro** : le numéro entendu clignote en orange, vous touchez pour le cocher.
- Le travail lourd (lecture des PDF, création des PDF, Discord) est fait par le serveur **Render**. La tablette ne fait qu'afficher, avec un **mode économie d'énergie**.

---

## 📖 Tuto : mettre Loto Auto en ligne sur Render (gratuit, environ 10 minutes)

Il faut 3 choses :

| Quoi | À quoi ça sert |
|---|---|
| Un compte **Render** | Fait tourner le site |
| Un **jeton GitHub** | Permet au site d'enregistrer la planche dans le dépôt privé `LotoAuto-data`. Sans lui, la planche s'efface à chaque mise en veille de Render. |
| Le **lien webhook Discord** | Pour recevoir les parties et les récaps |

### Étape 1 — Créer le jeton GitHub (2 min)

1. Ouvrez **https://github.com/settings/personal-access-tokens/new**.
2. **Token name** : `loto-auto-render`.
3. **Expiration** : choisissez **No expiration**, ou 1 an.
4. **Repository access** : cochez **Only select repositories** et choisissez **`Nath140610/LotoAuto-data`**. Ne prenez que celui-là.
5. **Permissions** → **Repository permissions** → **Contents** : réglez sur **Read and write**.
6. Cliquez sur **Generate token**, puis **copiez le jeton**. Il commence par `github_pat_…` et ne s'affiche qu'une seule fois.

> 🔒 `LotoAuto-data` est **privé** : la planche contient votre nom et votre numéro de téléphone, elle ne doit pas être visible publiquement.

### Étape 2 — Créer le site sur Render (5 min)

1. Allez sur **https://render.com** et cliquez sur **Get Started**. Connectez-vous **avec GitHub**.
2. En haut à droite, cliquez sur **New +**, puis **Blueprint**.
3. Choisissez le dépôt **`Nath140610/LotoAuto`**. Render lit le fichier `render.yaml` tout seul. Cliquez sur **Connect**.
4. Render demande les variables secrètes. Remplissez :
   - **`DISCORD_WEBHOOK`** : votre lien `https://discord.com/api/webhooks/…`
   - **`GITHUB_TOKEN`** : le jeton `github_pat_…` de l'étape 1
   - (`DATA_REPO` est déjà rempli avec `Nath140610/LotoAuto-data`)
5. Cliquez sur **Apply**. Le premier déploiement prend 3 à 5 minutes. Attendez le statut **Live** (vert).
6. L'adresse du site s'affiche en haut, par exemple `https://lotoauto.onrender.com`.

> **Sans Blueprint** : vous pouvez aussi choisir **New + → Web Service** avec le dépôt `LotoAuto`. Réglez **Build Command** = `npm install`, **Start Command** = `npm start`, **Instance Type** = Free. Ajoutez ensuite les 3 variables dans l'onglet **Environment** : `DISCORD_WEBHOOK`, `GITHUB_TOKEN`, et `DATA_REPO` = `Nath140610/LotoAuto-data`.

### Étape 3 — Vérifier

1. Ouvrez l'adresse du site.
2. ⚙️ **Réglages** doit afficher « ✓ Discord est configuré sur le serveur ».
3. Aucun message « stockage temporaire » ne doit apparaître.
4. Importez votre PDF, choisissez vos cartons, puis ouvrez le site sur un autre appareil : les cartons y sont.
5. Cochez un numéro, puis ⚙️ → **Envoyer la partie maintenant** : le message arrive sur Discord avec le PDF et le lien **▶️ Reprendre la partie**.

### Étape 4 — Installer l'appli sur la tablette

- **iPad (Safari)** : ouvrez l'adresse, touchez **Partager** ⬆️, puis **Sur l'écran d'accueil**.
- **Android (Chrome)** : ouvrez l'adresse, puis menu **⋮** → **Installer l'application**.

L'appli s'ouvre alors en plein écran, en paysage, comme une vraie appli.

---

## ⚠️ Bon à savoir

- **Mise en veille de Render (offre gratuite)** : après 15 minutes sans visite, le serveur s'endort. La première ouverture suivante prend **jusqu'à 1 minute** (« Réveil du serveur… »). Pendant une partie, il reste éveillé. L'appli déjà installée s'ouvre quand même tout de suite.
- **Micro** : il faut autoriser le micro la première fois. Ça marche dans Chrome (Android) et Safari (iPad). Le micro consomme de la batterie : coupez-le (🎤) quand vous ne vous en servez pas.
- **Qui peut modifier la planche ?** Toute personne qui a l'adresse du site. Ne la partagez qu'avec votre famille.
- **Lien de reprise** : n'importe qui peut l'ouvrir. Il remet les cartons et les numéros tirés sur l'appareil qui l'ouvre.
- **Changer le webhook Discord** : sur Render → votre service → **Environment** → modifiez `DISCORD_WEBHOOK` → **Save**. Le site redémarre tout seul.

## 🛠️ Lancer en local (sur le PC)

```bash
npm install
npm start          # puis ouvrir http://localhost:3000
```

En local, la planche est enregistrée dans le dossier `data/`. Pour activer Discord en local : `DISCORD_WEBHOOK=… npm start`.

## Structure

```
server.js          serveur Express (API + appli)
lib/parser.js      repère les cartons dans le texte du PDF
lib/reader.js      lit le PDF / la photo, fabrique les images des pages
lib/report.js      PDF de partie, récap de soirée, lien de reprise
lib/store.js       enregistre la planche (dépôt GitHub privé ou dossier data/)
public/            l'appli (une seule page, installable)
render.yaml        configuration Render
```
