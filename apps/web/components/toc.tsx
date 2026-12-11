"use client";

import { useEffect, useState } from "react";
import type { Heading } from "../lib/content";

export function TableOfContents({ headings }: { headings: Heading[] }) {
  const [active, setActive] = useState<string | undefined>(headings[0]?.id);
  useEffect(() => {
    const elements = headings.map(({ id }) => document.getElementById(id));
    function update() {
      const current = elements
        .filter(
          (element) => element && element.getBoundingClientRect().top <= 165,
        )
        .at(-1);
      const end =
        window.scrollY > 0 &&
        window.scrollY + window.innerHeight >=
          document.documentElement.scrollHeight - 2;
      setActive(end ? headings.at(-1)?.id : (current?.id ?? headings[0]?.id));
    }
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [headings]);

  if (!headings.length) return null;
  return (
    <aside className="toc">
      <nav aria-label="On this page">
        <p>On this page</p>
        <ul>
          {headings.map(({ id, title, depth }) => (
            <li className={`toc-depth-${depth}`} key={id}>
              <a
                href={`#${id}`}
                aria-current={active === id ? "location" : undefined}
                onClick={() => setActive(id)}
              >
                {title}
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </aside>
  );
}
