import { useCallback, useEffect, useRef } from "react";

/**
 * Segna un contenitore che scorre di lato con data-fade-end="true" solo quando ci sono
 * davvero altri elementi da vedere a destra. Serve per la sfumatura che invita a scorrere:
 * se tutto ci sta, o si è già arrivati in fondo, la sfumatura non deve coprire l'ultimo elemento.
 */
export function useOverflowFade<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const update = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const more = el.scrollWidth - el.clientWidth - el.scrollLeft > 2;
    el.dataset.fadeEnd = more ? "true" : "false";
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    for (const child of Array.from(el.children)) ro.observe(child);
    el.addEventListener("scroll", update, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", update);
    };
  });
  return ref;
}
