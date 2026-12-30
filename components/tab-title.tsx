"use client";

import { useLayoutEffect } from "react";

const app = "Neander E-Signatures";
type Name = { text: string; over: boolean };
/** The records and drawers that are open now. Each names the browser tab in place of the page. */
const names: Name[] = [];
let page = "", shown = "", watch: MutationObserver | null = null;

function show() {
  // Next.js writes the page's own title. Anything that is not ours is that one, and it comes back later.
  if (!shown || document.title !== shown) page = document.title;
  const top = names.findLast((name) => name.over) ?? names.at(-1);
  shown = top?.text ?? "";
  const wanted = shown || page;
  if (document.title !== wanted) document.title = wanted;
  if (top && !watch) {
    watch = new MutationObserver(show);
    watch.observe(document.head, { childList: true, characterData: true, subtree: true });
  } else if (!top) {
    watch?.disconnect();
    watch = null;
  }
}

/** Says "name · Neander E-Signatures" in the browser tab while it is on the screen. `over` is for what opens on top of a page. */
export function useTabTitle(name: string | null | undefined, over = false) {
  const text = name?.trim();
  useLayoutEffect(() => {
    if (!text) return;
    const mine = { text: `${text} · ${app}`, over };
    names.push(mine);
    show();
    return () => { names.splice(names.indexOf(mine), 1); show(); };
  }, [text, over]);
}

/** The same, for one branch of a screen. */
export function TabTitle({ name }: { name: string }) {
  useTabTitle(name);
  return null;
}
