"use client";

import { ArrowUp } from "lucide-react";
import { useEffect, useRef } from "react";

export function BackToTop() {
  const cancel = useRef<(() => void) | null>(null);
  useEffect(() => () => cancel.current?.(), []);

  function returnToTop() {
    cancel.current?.();
    const start = window.scrollY;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const controller = new AbortController();
    let frame = 0;

    // A wheel, touch or keyboard gesture should take control immediately.
    function stop() {
      cancelAnimationFrame(frame);
      controller.abort();
      cancel.current = null;
    }
    cancel.current = stop;
    for (const event of ["wheel", "pointerdown", "keydown"]) {
      window.addEventListener(event, stop, {
        passive: true,
        signal: controller.signal,
      });
    }

    // Bound the duration on long pages. A cosine curve eases both ends
    // without letting the browser start a second smooth scroll per frame.
    const duration = Math.min(1850, 600 + start * 0.18);
    const began = performance.now();
    function tick(now: number) {
      const t = reduced.matches ? 1 : Math.min(1, (now - began) / duration);
      window.scrollTo({
        top: (start * (1 + Math.cos(Math.PI * t))) / 2,
        behavior: "instant",
      });
      if (t < 1) {
        frame = requestAnimationFrame(tick);
        return;
      }
      stop();
      document.getElementById("home-main")?.focus({ preventScroll: true });
      if (location.hash) history.replaceState(history.state, "", "#home-main");
    }
    tick(began);
  }

  return (
    // biome-ignore lint/a11y/useValidAnchor: The fragment is a real destination even when the scroll animation is unavailable.
    <a
      href="#home-main"
      onClick={(event) => {
        // Keep normal fragment navigation before hydration and for modified clicks.
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return;
        event.preventDefault();
        returnToTop();
      }}
    >
      Back to top <ArrowUp size={17} />
    </a>
  );
}
