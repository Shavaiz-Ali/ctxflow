"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { Heading } from "../lib/content";
import { articleFragment, navigateArticleFragment } from "./reading-position";

type Section = Heading & { children: Section[] };

function nest(headings: Heading[]) {
  const sections: Section[] = [];
  const parents: Section[] = [];
  for (const heading of headings) {
    while (parents.length && (parents.at(-1)?.depth ?? 0) >= heading.depth)
      parents.pop();
    const section = { ...heading, children: [] };
    (parents.at(-1)?.children ?? sections).push(section);
    parents.push(section);
  }
  return sections;
}

function SectionLinks({
  sections,
  active,
}: {
  sections: Section[];
  active?: string;
}) {
  return (
    <ul>
      {sections.map(({ id, title, children }) => (
        <li key={id}>
          <Link
            href={`#${id}`}
            scroll={false}
            aria-current={active === id ? "location" : undefined}
            onNavigate={(event) => {
              event.preventDefault();
              navigateArticleFragment(`#${id}`);
            }}
          >
            {title}
          </Link>
          {children.length > 0 && (
            <SectionLinks sections={children} active={active} />
          )}
        </li>
      ))}
    </ul>
  );
}

export function TableOfContents({ headings }: { headings: Heading[] }) {
  const [active, setActive] = useState<string | undefined>(headings[0]?.id);
  useEffect(() => {
    const main = document.getElementById("main");
    if (!main) return;
    const elements = headings.flatMap(({ id }) => {
      const element = document.getElementById(id);
      return element && main.contains(element) ? [element] : [];
    });
    let frame = 0;

    function update() {
      if (!main) return;
      const bounds = main.getBoundingClientRect();
      const current = elements.findLast(
        (element) => element.getBoundingClientRect().top <= bounds.top + 52,
      );
      const end =
        main.scrollTop > 0 &&
        main.scrollTop + main.clientHeight >= main.scrollHeight - 2;
      const target = articleFragment(window.location.hash);
      const targetTop = target?.getBoundingClientRect().top;
      if (
        target &&
        targetTop !== undefined &&
        elements.includes(target) &&
        targetTop >= bounds.top &&
        targetTop < bounds.bottom &&
        (end || targetTop <= bounds.top + 36)
      ) {
        setActive(target.id);
      } else {
        setActive(end ? elements.at(-1)?.id : (current?.id ?? headings[0]?.id));
      }
    }

    function scheduleUpdate() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    }

    update();
    main.addEventListener("scroll", scheduleUpdate, { passive: true });
    window.addEventListener("resize", scheduleUpdate);
    window.addEventListener("hashchange", scheduleUpdate);
    return () => {
      cancelAnimationFrame(frame);
      main.removeEventListener("scroll", scheduleUpdate);
      window.removeEventListener("resize", scheduleUpdate);
      window.removeEventListener("hashchange", scheduleUpdate);
    };
  }, [headings]);

  if (!headings.length) return null;
  return (
    <aside className="toc" aria-label="Page outline">
      <nav aria-label="On this page">
        <p>On this page</p>
        <SectionLinks sections={nest(headings)} active={active} />
      </nav>
    </aside>
  );
}
