"use client";

import { useEffect, useLayoutEffect, useRef } from "react";

export function articleFragment(hash: string) {
  if (!hash) return null;
  try {
    return document.getElementById(decodeURIComponent(hash.slice(1)));
  } catch {
    return null;
  }
}

export function scrollToArticle(hash: string, position?: number) {
  const main = document.getElementById("main");
  if (!main) return;
  const target = position === undefined ? articleFragment(hash) : null;
  if (target && target !== main && main.contains(target)) {
    target.scrollIntoView({ block: "start" });
  } else {
    main.scrollTop = position ?? 0;
  }
}

export function navigateArticleFragment(hash: string) {
  const { href, pathname, search } = window.location;
  const next = pathname + search + hash;
  if (hash !== window.location.hash) {
    // Next records its route state when the native History API adds an entry.
    window.history.pushState(null, "", next);
    window.dispatchEvent(
      new HashChangeEvent("hashchange", {
        oldURL: href,
        newURL: window.location.href,
      }),
    );
  }
  scrollToArticle(hash);
}

export function ReadingPosition({ pathname }: { pathname: string }) {
  const positions = useRef(new Map<string, number>());
  const renderedPath = useRef<string | null>(null);
  const historyTarget = useRef<string | null>(null);

  useLayoutEffect(() => {
    const previousPath = renderedPath.current;
    renderedPath.current = pathname;
    const { href, hash } = window.location;
    const position =
      historyTarget.current === href ? positions.current.get(href) : undefined;
    historyTarget.current = null;
    if (previousPath !== null || hash) scrollToArticle(hash, position);
  }, [pathname]);

  useEffect(() => {
    const previousMode = window.history.scrollRestoration;
    window.history.scrollRestoration = "manual";
    let frame = 0;

    function remember(event: Event) {
      const { pathname, href } = window.location;
      if (
        pathname === renderedPath.current &&
        event.target instanceof HTMLElement &&
        event.target.id === "main"
      ) {
        positions.current.set(href, event.target.scrollTop);
      }
    }

    function restore() {
      const { pathname, href, hash } = window.location;
      if (pathname !== renderedPath.current) {
        historyTarget.current = href;
        return;
      }

      const position = positions.current.get(href);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (window.location.href === href) scrollToArticle(hash, position);
      });
    }

    document.addEventListener("scroll", remember, {
      capture: true,
      passive: true,
    });
    window.addEventListener("popstate", restore, true);
    return () => {
      document.removeEventListener("scroll", remember, true);
      window.removeEventListener("popstate", restore, true);
      cancelAnimationFrame(frame);
      window.history.scrollRestoration = previousMode;
    };
  }, []);

  return null;
}
