import { describe, expect, it } from 'vitest';
import { matchWakeWord } from '../src/renderer/src/voice/wake-word';

describe('matchWakeWord', () => {
  it.each<[string, string | null]>([
    // Cas simples, appel + nom.
    ['Hey Lumy', ''],
    ['Hey Lumy, quelle heure est-il ?', 'quelle heure est-il ?'],
    ['Hé Lumi !', ''],
    ['Ok Lumy', ''],
    ['Okay, lumi.', ''],
    ['Salut lumie', ''],
    ['Bonjour loumi', ''],
    ['Coucou loumy', ''],
    ['Dis lummy', ''],
    ['Hey lumee', ''],
    ['Hey loumie', ''],
    ['Eh lou mi', ''],
    ['Ey, lu mi !', ''],
    ['Hey lou my', ''],
    // Appel répété.
    ['hey hey Lumy', ''],
    ['Dis, ok Lumy, ouvre la porte', 'ouvre la porte'],
    // Casse, accents, ponctuation.
    ['HEY, LUMY !', ''],
    ['hey, Lumy : raconte-moi une blague', 'raconte-moi une blague'],
    ['« Hey Lumy, ça va ? »', 'ça va ? »'],
    // Nom seul ou sans mot d'appel.
    ['Lumy', null],
    ['Lumy est cassée', null],
    ['Lumi ?', null],
    // Faux positifs : le nom doit être un mot entier.
    ['Hey lumière', null],
    ['ok lumineux', null],
    ["dis l'humide", null],
    ['Hey Lumio', null],
    ['Hey Lumy2', null],
    // Mot d'éveil au milieu d'une phrase.
    ["j'ai dit hey Lumy hier", null],
    ['ben alors, hey Lumy', null],
    // Appel sans nom, nom avant appel.
    ['hey', null],
    ['hey, dis-moi', null],
    ['Lumy hey', null],
    // Texte vide ou annotations Whisper.
    ['', null],
    ['   ', null],
    ['[Musique]', null],
    ['(rires)', null],
    ['[Musique] Hey Lumy', null],
  ])('%j -> %j', (texte, attendu) => {
    expect(matchWakeWord(texte)).toBe(attendu);
  });
});
