import { describe, expect, it } from 'vitest';
import { parseSpokenAnswer, type SpokenAnswer } from '../src/renderer/src/voice/spoken-answer';

describe('parseSpokenAnswer', () => {
  it.each<[string, SpokenAnswer]>([
    ['oui', 'yes'],
    ['Oui.', 'yes'],
    ['Oui, vas-y !', 'yes'],
    ['D’accord Lumy, merci.', 'yes'],
    ['ouais', 'yes'],
    ['ouaip', 'yes'],
    ['Yes', 'yes'],
    ['OK', 'yes'],
    ['okay', 'yes'],
    ["D'accord", 'yes'],
    ['vas y', 'yes'],
    ["C'est bon", 'yes'],
    ["C'est ok", 'yes'],
    ['je valide', 'yes'],
    ['Valide', 'yes'],
    ['je confirme', 'yes'],
    ['Confirme.', 'yes'],
    ["j'accepte", 'yes'],
    ['Accepte', 'yes'],
    ["j'autorise", 'yes'],
    ['Autorise', 'yes'],
    ["J'approuve", 'yes'],
    ['Approuve', 'yes'],
    ['tu peux y aller', 'yes'],
    ['Tu peux', 'yes'],
    ['fais le', 'yes'],
    ['Bien sûr', 'yes'],
    ['avec plaisir', 'yes'],
    ['Euh, ouais, Lumio, allez, stp.', 'yes'],
    ['oui, tu peux y aller, merci.', 'yes'],
    ['non', 'no'],
    ['Non.', 'no'],
    ['nan', 'no'],
    ['No', 'no'],
    ['Pas d\u2019accord', 'no'],
    ['Pas d\'accord', 'no'],
    ['Surtout pas', 'no'],
    ['Pas question', 'no'],
    ['Hors de question', 'no'],
    ['Ne fais pas ça', 'no'],
    ['Ne le fais pas', 'no'],
    ['je refuse', 'no'],
    ['Refuse', 'no'],
    ['Annule', 'no'],
    ['Annule.', 'no'],
    ['Laisse tomber', 'no'],
    ['Stop', 'no'],
    ['Arrête', 'no'],
    ['Non merci', 'no'],
    ['Non, non, merci Lumy.', 'no'],
    ['Bah non alors', 'no'],
    ['', null],
    ['   ', null],
    ['merci', null],
    ['Lumio, s\u2019il te plaît', null],
    ['Oui ou non ?', null],
    ['non vas y', null],
    ['oui mais attends', null],
    ['pas oui', null],
    ['Sous-titres réalisés par la communauté d\u2019Amara.org', null],
    ['oui supprime tout', null],
    ['non non non non non non non non non', null],
  ])('%j -> %j', (texte, attendu) => {
    expect(parseSpokenAnswer(texte)).toBe(attendu);
  });

  it('reconnaît les expressions les plus longues d\u2019abord', () => {
    expect(parseSpokenAnswer('pas d accord')).toBe('no');
    expect(parseSpokenAnswer('d accord')).toBe('yes');
    expect(parseSpokenAnswer('ne le fais pas')).toBe('no');
    expect(parseSpokenAnswer('fais le')).toBe('yes');
    expect(parseSpokenAnswer('tu peux y aller')).toBe('yes');
  });
});
