# Phase 0 (v0.3.0) — Spike Voix 100 % local et gratuit

Date : 2026-12-04 · Cible principale : Windows (Electron + `@lumio/core`), compatible Linux/macOS et interface Web (`--web`).

## 1. Objectif

Permettre à Lumio de :

1. **Parler avec plusieurs voix distinctes** (catalogue FR/EN sélectionnable, vitesse réglable, pré-écoute, lecture de n’importe quel message, lecture au fil du streaming).
2. **Discuter directement en chat vocal** (dictée dans le compositeur + mode conversation vocale mains-libres ou Push-to-Talk avec interruption / _barge-in_).
3. **Fonctionner 100 % en local et gratuitement**, sans clé API, sans compte tiers et sans dépendance Python ni `ffmpeg`.

## 2. Choix des moteurs

| Rôle                    | Moteur principal (local, gratuit)                                                                                                                                              | Fallback universel                                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| **TTS (voix)**          | **Piper TTS** (`rhasspy/piper` / `OHF-Voice/piper1-gpl`) — binaire natif autonome + modèles ONNX (`.onnx` + `.onnx.json`) téléchargés à la demande dans `dataDir/voice/piper/` | **Voix système** (`window.speechSynthesis` dans le renderer) — disponible immédiatement dès le 1er lancement |
| **STT (micro → texte)** | **whisper.cpp** (`whisper-cli`) — binaire natif autonome + modèles GGML (`tiny`, `base`, `small`) téléchargés à la demande dans `dataDir/voice/whisper/`                       | Aucun appel cloud obligatoire ; `SpeechRecognition` navigateur uniquement en mode Web si supporté            |

### Pourquoi ces choix ?

- **Zéro Python, zéro `node-gyp`** : Piper et `whisper-cli` existent en binaires précompilés autonomes pour Windows x64, Linux et macOS. On évite tout problème de compilation native dans l’installateur Windows NSIS.
- **Zéro `ffmpeg`** : le renderer rééchantillonne l’audio capturé par le micro en **WAV PCM 16 kHz mono 16 bits** via `OfflineAudioContext` avant envoi WS (`voice.transcribe`). `whisper-cli` lit ce format nativement. Pour 10 s de parole, cela représente ~320 Ko (~430 Ko en base64), très en dessous de la limite WS de 24 Mo.
- **Installateur léger** : aucun modèle (30–466 Mo) n’est embarqué dans l’installeur ; l’utilisateur télécharge les voix Piper et le modèle Whisper qu’il souhaite depuis **Réglages → Voix** (avec progression temps réel).
- **Confidentialité totale** : l’audio du micro et les réponses lues ne quittent jamais la machine (sauf si l’utilisateur pilote un serveur distant `--server` via son propre tunnel SSH).

## 3. Catalogue de voix locales (Piper)

Voix neurales gratuites (source officielle Hugging Face `rhasspy/piper-voices`) :

| ID                    | Nom    | Langue | Genre     | Style                           | Taille approx. |
| --------------------- | ------ | ------ | --------- | ------------------------------- | -------------- |
| `fr_FR-siwis-medium`  | Siwis  | fr-FR  | Féminine  | Claire et naturelle (défaut FR) | ~63 Mo         |
| `fr_FR-upmc-medium`   | UPMC   | fr-FR  | Féminine  | Posée, studio                   | ~63 Mo         |
| `fr_FR-tom-medium`    | Tom    | fr-FR  | Masculine | Chaleureuse et posée            | ~63 Mo         |
| `fr_FR-gilles-low`    | Gilles | fr-FR  | Masculine | Rapide et légère                | ~30 Mo         |
| `en_US-lessac-medium` | Lessac | en-US  | Féminine  | Naturelle (US)                  | ~63 Mo         |
| `en_US-ryan-medium`   | Ryan   | en-US  | Masculine | Claire (US)                     | ~63 Mo         |
| `en_GB-alba-medium`   | Alba   | en-GB  | Féminine  | Britannique                     | ~63 Mo         |

Plus toutes les **voix système** exposées par l’OS (`system:<voiceURI>`) utilisables sans téléchargement.

## 4. Pièges identifiés & garde-fous

1. **`webkitSpeechRecognition` dans Electron** : échoue fréquemment (`network`) sans clé Google Speech intégrée à Chromium. Ne jamais en dépendre sur desktop ; utiliser `whisper.cpp` côté `@lumio/core`.
2. **CSP Electron & Web** : ajouter `media-src 'self' blob: data: http://127.0.0.1:*` dans `apps/desktop/electron.vite.config.ts` et `media-src 'self' blob: data:` dans `packages/core/src/web.ts` pour permettre la lecture des blobs audio.
3. **Permissions micro Electron** : autoriser `media` (audio uniquement) sur la fenêtre principale d’origine fiable dans `apps/desktop/src/main/index.ts`, tout en maintenant `persist:lumio-browser` totalement verrouillé.
4. **Sécurité sous-processus** : toujours invoquer `piper` et `whisper-cli` avec `shell: false`, arguments en tableau, fichiers temporaires WAV isolés supprimés dans `finally`, et timeout + `AbortSignal`.
5. **Latence perçue en chat vocal** : ne pas attendre `message.completed`. Découper `message.delta` phrase par phrase (avec nettoyage Markdown → Oral) et synthétiser la phrase `N+1` pendant la lecture de la phrase `N`.

## 5. Décision

**GO** pour l’implémentation des Phases 1 à 5 vers **Lumio v0.3.0**.
