# Voix et Chat vocal (100 % local et gratuit)

Introduit dans **Lumio v0.3.0**, le mode Voix permet de choisir parmi plusieurs voix pour Lumio, d’écouter n’importe quelle réponse, de dicter au micro et de discuter directement en **Chat vocal** — le tout **100 % local, gratuit et sans clé API**.

## 1. Moteurs locaux

- **Synthèse vocale (TTS) : Piper TTS**
  - Voix neurales ONNX rapides sur CPU, téléchargeables à la demande depuis **Réglages → Voix** (stockées dans `userData/core/voice/piper/`).
  - **7 voix intégrées** prêtes à télécharger :
    - Français : **Siwis** (féminine, claire), **UPMC** (féminine, studio), **Tom** (masculine, chaleureuse), **Gilles** (masculine, légère et rapide).
    - Anglais : **Lessac** (US féminine), **Ryan** (US masculine), **Alba** (UK féminine).
  - **Repli immédiat : Voix système (OS)** via `speechSynthesis`, utilisable dès le premier lancement avant tout téléchargement.
- **Reconnaissance vocale (STT) : whisper.cpp**
  - Binaire local `whisper-cli` + modèles GGML multilingues (`tiny` 75 Mo, `base` 142 Mo, `small` 466 Mo) stockés dans `userData/core/voice/whisper/`.
  - L’audio micro est rééchantillonné côté interface en WAV PCM 16 kHz mono 16 bits : **aucune dépendance `ffmpeg` ni Python**.

## 2. Utilisation

### Choisir et tester une voix

1. Ouvre **Réglages → Voix**.
2. Installe **Piper** (un clic) puis télécharge une ou plusieurs voix (ex. _Siwis_, _Tom_).
3. Clique sur le bouton haut-parleur pour écouter un aperçu, règle la **vitesse** (`0.6×` à `1.6×`) et clique sur **Choisir**.

### Dictée et lecture dans le Chat texte

- **Dicter** : clique sur le bouton **Micro** dans la barre de saisie du Chat pour parler ; clique à nouveau pour transcrire le texte dans le champ.
- **Écouter un message** : clique sur l’icône **Haut-parleur** à côté de « Lumio » sur n’importe quelle réponse.
- **Lecture automatique** : active _Lire automatiquement les réponses du Chat_ dans **Réglages → Voix**.

### Chat vocal direct

1. Clique sur le bouton **Ondes audio** dans la barre de saisie du Chat.
2. Parle directement :
   - **Mains-libres (VAD)** : Lumio détecte automatiquement quand tu commences et finis de parler. Parler pendant que Lumio répond l’interrompt instantanément (_barge-in_).
   - **Appuyer pour parler (PTT)** : maintiens **Espace** ou le bouton micro, puis relâche pour envoyer.
3. Change de voix à la volée dans la barre supérieure, coupe le micro ou appuie sur **Échap** pour revenir au Chat texte (toute la conversation est conservée).

### Lumy : orbe, annonces et réponses à la voix

- **Orbe flottante** : présente sur tous les écrans. Un clic lance la conversation, coupe la parole de Lumy ou répond à sa question ; la conversation continue quand tu changes d’onglet.
- **Annonces** : fin ou échec d’une mission, session de code terminée, en erreur ou en attente, CI d’une PR du Kanban, quota presque atteint. Seul le dernier appareil utilisé parle.
- **Oui / non** : Lumy lit la demande en entier et ta réponse est traitée localement, sans passer par le modèle. Les commandes destructives, trop longues ou dont l’effet ne s’entend pas se valident à l’écran ; « non » est toujours accepté.
- **Mot d’éveil** : « Hey Lumy » (ou « Ok Lumy », « Dis Lumy »…) ouvre la conversation, avec la demande si elle suit l’appel ; elle se referme après 30 s de silence. Désactivé par défaut et propre à chaque appareil. Le micro reste ouvert (témoin sur l’orbe) et chaque bruit de voix est transcrit par Whisper sur la machine du cœur ; ce qui ne commence pas par l’appel est oublié. Il faut un modèle Whisper installé.
- **Réglages** : Lumy → Réglages → _Présence & voix_ (seuil d’importance, heures de silence, événements surveillés, ouverture du micro après une question).

## 3. Confidentialité et sécurité

- Hors conversation vocale, le micro reste fermé tant que tu ne cliques pas sur l’orbe, sauf si tu actives _Ouvrir le micro après une question_ (désactivé par défaut) ; il se referme après la réponse ou 20 s de silence.
- Le mot d’éveil occupe le processeur à chaque phrase entendue : un petit modèle Whisper convient mieux.
- Lumy ne reconnaît pas le locuteur : micro ouvert, toute voix proche peut répondre à une question.

- Aucun audio ne quitte la machine vers un service cloud tiers.
- Les fichiers WAV temporaires utilisés par Piper et Whisper sont isolés dans `userData/core/voice/tmp/` et supprimés immédiatement après traitement.
- Dans Electron, la permission microphone est limitée à l’audio uniquement sur l’origine de confiance de l’interface ; le navigateur intégré (`persist:lumio-browser`) reste entièrement bloqué.
