# MIRO

Partage d'écran d'un téléphone vers un ordinateur, avec WebRTC.

## Lancer en local

```sh
npm install
npm start
```

Ouvrir `http://localhost:3000` sur l'ordinateur et créer une session. Dans MIRO Android, scanner le QR code ou saisir le code de session affiché sur le PC.

## Hébergement public

Le fichier `render.yaml` configure un Web Service Render avec HTTPS, WebSockets et un seul processus pour garder les salles en mémoire. Le plan gratuit peut suspendre le service après une période inactive : l’URL reste stable, mais le tunnel n’est donc pas garanti permanent. Pour une disponibilité continue, il faut un service toujours actif.

## Prérequis mobile

Chrome sur Android ne prend pas en charge la capture d'écran depuis une page web. MIRO fournit donc un compagnon Android natif.

Les téléchargements Android, Linux et Windows sont proposés depuis le site MIRO. Les versions Linux et Windows sont distribuées comme actifs d’une GitHub Release; leur lien sur le site ouvre le téléchargement de la dernière version.

## Partage hors ligne par point d'accès

Pour recevoir sans navigateur et sans Internet, installer MIRO PC sur l'ordinateur et MIRO Android sur le téléphone. Connecter les deux appareils au même point d'accès; lancer MIRO PC. L'application PC annonce sa session sur le réseau local; dans MIRO Android, appuyer sur **Partager via le point d'accès**, puis confirmer la fenêtre Android de capture d'écran. Le lecteur PC passe en plein écran dès que le flux arrive. Aucun serveur public, STUN ou TURN n'est utilisé pour ce mode.

Construire l'application PC sur la plateforme visée :

```sh
npm ci
npm run dist:linux
npm run dist:windows
```

Les paquets sont générés dans `dist/`. Le pare-feu de l'ordinateur doit autoriser MIRO sur le réseau privé pour la découverte UDP et le relais local. La découverte peut être bloquée si le point d'accès active l'isolation des appareils.

## Installer MIRO Android sans câble

Construire l'APK :

```sh
./gradlew :android:app:assembleDebug
```

Pour un déploiement Render, placer l'APK courant dans `public/download/miro-android.apk` avant le push.

Télécharger l'APK via HTTPS ou depuis `http://<IP-DU-PC>:3000/download/android` et l'installer. Android demandera d'autoriser l'installation depuis cette source. Ensuite, lancer MIRO Android et scanner le QR du PC.

- **Internet / 4G** : le QR utilise le tunnel HTTPS public, qui doit rester actif. Le flux vidéo direct peut encore exiger un serveur TURN selon l'opérateur mobile.
- **Point d'accès local dans le navigateur** : activer un hotspot, connecter les deux appareils à ce même hotspot, puis lancer MIRO avec `npm start` sur le PC et ouvrir `http://localhost:3000` sur celui-ci. Internet n'est pas nécessaire; le téléphone rejoint le serveur local du PC via son IP locale. Pour le parcours hors ligne sans navigateur, utiliser MIRO PC ci-dessus.

Le navigateur reçoit le flux vidéo sur le PC. MIRO Android recherche automatiquement les récepteurs sur le Wi-Fi et le point d'accès; on peut aussi scanner le QR code ou saisir le code de session. Sur Android, sélectionner **Partager tout l’écran** dans la fenêtre système de capture (pas une application ou fenêtre seule). Le mode navigateur seul ne permet pas la capture d’écran sur Chrome Android.

Dans l'app Android, appuyer sur « Démarrer le partage » puis confirmer la fenêtre système de capture d'écran.

## Contrôle Android depuis le PC

Le contrôle à distance est facultatif. Sur Android, ouvrir MIRO, choisir **Activer le contrôle depuis le PC**, puis activer MIRO dans les paramètres d’accessibilité Android. Pendant le partage, le PC doit ensuite activer le bouton de contrôle affiché au-dessus de l’écran. L’autorisation ne s’active jamais automatiquement; Android peut empêcher certaines actions dans des écrans sécurisés ou certaines applications.

## Limites actuelles

- L’audio de lecture du téléphone n’est pas encore transmis au PC.
- Le partage d’écran PC vers téléphone n’est pas encore disponible.
- Bluetooth n’est pas un transport vidéo MIRO : la vidéo exige un réseau IP. Pour le hors-ligne, utiliser le Wi-Fi ou un point d’accès; le partage de connexion Bluetooth dépend de la prise en charge réseau de l’appareil.