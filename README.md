# MIRO

Partage d'écran d'un téléphone vers un ordinateur, avec WebRTC.

## Lancer en local

```sh
npm install
npm start
```

Ouvrir `http://localhost:3000` sur l'ordinateur, créer une session et scanner le QR code avec le téléphone.

## Hébergement public

Le fichier `render.yaml` configure un Web Service Render avec HTTPS, WebSockets et un seul processus pour garder les salles en mémoire. Le plan gratuit peut suspendre le service après une période inactive; son URL reste stable et le prochain accès le réveille. Connecter le dépôt privé GitHub `justehien55-cmyk/miro-screen-share` à Render en choisissant **New Blueprint Instance**.

## Prérequis mobile

Chrome sur Android ne prend pas en charge la capture d'écran depuis une page web. MIRO fournit donc un compagnon Android natif.

## Installer MIRO Android sans câble

Construire l'APK :

```sh
./gradlew :android:app:assembleDebug
```

Pour un déploiement Render, placer l'APK courant dans `public/download/miro-android.apk` avant le push.

Télécharger l'APK via HTTPS ou depuis `http://<IP-DU-PC>:3000/download/android` et l'installer. Android demandera d'autoriser l'installation depuis cette source. Ensuite, lancer MIRO Android et scanner le QR du PC.

- **Internet / 4G** : le QR utilise le tunnel HTTPS public, qui doit rester actif. Le flux vidéo direct peut encore exiger un serveur TURN selon l'opérateur mobile.
- **Point d'accès local** : activer un hotspot sur le téléphone ou le PC, connecter les deux appareils à ce même hotspot, puis choisir ce mode avant de créer la session. Internet n'est pas nécessaire; l'IP locale du PC doit être joignable depuis le téléphone.

Dans l'app Android, appuyer sur « Démarrer le partage » puis confirmer la fenêtre système de capture d'écran.