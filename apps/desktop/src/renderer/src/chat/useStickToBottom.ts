import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';

const STICK_THRESHOLD_PX = 80;

/**
 * Maintient le défilement d'une conversation collé en bas :
 * - repart toujours tout en bas à l'ouverture ou au changement de conversation (y compris quand `loaded` passe à vrai) ;
 * - absorbe les redimensionnements asynchrones (`content-visibility: auto`, coloration Shiki, images) via `ResizeObserver` ;
 * - se décroche immédiatement dès que l'utilisateur remonte et se raccroche dès qu'il redescend près du bas.
 */
export function useStickToBottom(opts: {
  /** Identifiant de la conversation affichée (change = repartir tout en bas). */
  conversationKey: string | null;
  /** Vrai quand l'historique est chargé (un passage faux → vrai repart tout en bas). */
  loaded: boolean;
  /** Dépendances de contenu (messages, streaming, état « réfléchit »). */
  contentDeps: readonly unknown[];
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const programmatic = useRef(false);
  const lastScrollTop = useRef(0);

  const scrollToBottom = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    programmatic.current = true;
    el.scrollTop = el.scrollHeight;
    lastScrollTop.current = el.scrollTop;
    if (typeof requestAnimationFrame !== 'undefined') {
      requestAnimationFrame(() => {
        programmatic.current = false;
      });
    } else {
      programmatic.current = false;
    }
  }, []);

  // 1. Changement de conversation ou fin de chargement : TOUJOURS repartir en bas (AVANT le suivi de contenu).
  useLayoutEffect(() => {
    stick.current = true;
    scrollToBottom();
    if (typeof requestAnimationFrame === 'undefined') return;
    // Double RAF : laisse `content-visibility: auto` mesurer la hauteur réelle des derniers messages.
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      if (stick.current) scrollToBottom();
      raf2 = requestAnimationFrame(() => {
        if (stick.current) scrollToBottom();
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
    };
  }, [opts.conversationKey, opts.loaded, scrollToBottom]);

  // 2. Nouveaux messages / streaming : suivre le bas tant que l'utilisateur n'a pas remonté.
  useLayoutEffect(() => {
    if (stick.current) scrollToBottom();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- dépendances de contenu passées explicitement par l'appelant
  }, [...opts.contentDeps, scrollToBottom]);

  // 3. Redimensionnements asynchrones du contenu (Shiki, images, `content-visibility: auto`) : rester en bas si collé.
  useEffect(() => {
    const target = content.current;
    if (!target || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (stick.current) scrollToBottom();
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, [opts.conversationKey, opts.loaded, scrollToBottom]);

  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const scrolledUp = el.scrollTop < lastScrollTop.current - 2;
    lastScrollTop.current = el.scrollTop;

    if (distanceFromBottom < STICK_THRESHOLD_PX) {
      stick.current = true;
    } else if (scrolledUp || !programmatic.current) {
      stick.current = false;
    }
  }, []);

  return { scroller, content, onScroll };
}
