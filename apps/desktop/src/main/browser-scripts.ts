/**
 * Scripts exécutés DANS la page du navigateur intégré, en monde isolé (les scripts de la page ne les voient pas ;
 * seul le DOM est partagé). Écrits en JavaScript autonome : aucune dépendance, aucune donnée envoyée ailleurs.
 */

/** Monde isolé dédié à Lumio (distinct du monde principal 0 et des extensions). */
export const LUMIO_WORLD = 1001;

/** Taille maximale de la lecture structurée renvoyée à l'agent. */
export const SNAPSHOT_MAX = 15_000;

/**
 * Lecture structurée : titre, URL, éléments interactifs visibles numérotés (`[e12] bouton « Envoyer »`, attribut
 * `data-lumio-ref` posé sur l'élément) puis texte visible. Les valeurs des champs mot de passe ne sont jamais lues.
 */
export const SNAPSHOT_SCRIPT = `(() => {
  const MAX = ${SNAPSHOT_MAX};
  const SEL = 'a[href],button,input:not([type=hidden]),textarea,select,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=tab],[role=menuitem],[role=switch],[contenteditable=""],[contenteditable=true]';
  for (const el of document.querySelectorAll('[data-lumio-ref]')) el.removeAttribute('data-lumio-ref');
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none';
  };
  const clean = (v) => String(v || '').replace(/\\s+/g, ' ').trim();
  const label = (el) => clean(
    el.getAttribute('aria-label') || (el.labels && el.labels[0] && el.labels[0].innerText) ||
    el.getAttribute('placeholder') || el.innerText || el.getAttribute('title') || el.getAttribute('alt') ||
    (el.type === 'password' ? '' : el.value) || '').slice(0, 80);
  const ROLES = { A: 'lien', BUTTON: 'bouton', INPUT: 'champ', TEXTAREA: 'zone de texte', SELECT: 'liste', SUMMARY: 'résumé' };
  const lines = [];
  let n = 0;
  for (const el of document.querySelectorAll(SEL)) {
    if (n >= 300) break;
    if (!visible(el)) continue;
    const ref = 'e' + ++n;
    el.setAttribute('data-lumio-ref', ref);
    let extra = '';
    if (el.tagName === 'INPUT') {
      extra = ' type=' + el.type;
      if (el.type === 'checkbox' || el.type === 'radio') extra += el.checked ? ' (coché)' : ' (non coché)';
      else if (el.type !== 'password' && el.value) extra += ' valeur="' + clean(el.value).slice(0, 60) + '"';
    } else if (el.tagName === 'TEXTAREA' && el.value) extra = ' valeur="' + clean(el.value).slice(0, 60) + '"';
    else if (el.tagName === 'SELECT') extra = ' choix="' + clean(el.options[el.selectedIndex] && el.options[el.selectedIndex].text) + '"';
    else if (el.tagName === 'A') extra = ' → ' + clean(el.getAttribute('href')).slice(0, 100);
    if (el.disabled) extra += ' (désactivé)';
    lines.push('[' + ref + '] ' + (el.getAttribute('role') || ROLES[el.tagName] || el.tagName.toLowerCase()) + ' « ' + label(el) + ' »' + extra);
  }
  const text = clean((document.body && document.body.innerText || '').replace(/\\n{2,}/g, ' ¶ ')).replace(/ ¶ /g, '\\n');
  const out = 'Titre : ' + document.title + '\\nURL : ' + location.href + '\\n\\nÉléments interactifs :\\n' +
    (lines.join('\\n') || '(aucun)') + '\\n\\nTexte de la page :\\n' + text;
  return out.length > MAX ? out.slice(0, MAX) + '\\n… (tronqué)' : out;
})()`;

/** Localise un élément numéroté par la dernière lecture, le fait défiler à l'écran et renvoie son centre. */
export function locateScript(ref: string): string {
  if (!/^e\d{1,6}$/.test(ref)) throw new Error('Référence invalide');
  return `(() => {
  const el = document.querySelector('[data-lumio-ref="${ref}"]');
  if (!el) return null;
  el.scrollIntoView({ block: 'center', inline: 'center' });
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return null;
  return {
    x: r.x + r.width / 2,
    y: r.y + r.height / 2,
    editable: el.matches('input:not([type=checkbox]):not([type=radio]),textarea,[contenteditable=""],[contenteditable=true]'),
  };
})()`;
}

/** Sélectionne le contenu du champ actif : la saisie suivante le remplace (au lieu de l'ajouter). */
export const SELECT_ACTIVE_SCRIPT = `(() => {
  const el = document.activeElement;
  if (el && typeof el.select === 'function') el.select();
  else if (el && el.isContentEditable) document.execCommand('selectAll');
  return true;
})()`;
