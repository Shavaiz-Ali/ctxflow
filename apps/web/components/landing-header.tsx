"use client";

import { ArrowUpRight, Menu, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { repository } from "../lib/navigation";
import { Brand, GitHubMark } from "./brand";

const links = [
  ["#workflow", "How it works"],
  ["#integrations", "Integrations"],
  ["/docs", "Docs"],
];

export function Header() {
  const [open, setOpen] = useState(false);
  const [section, setSection] = useState("");
  const header = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    // Observe a band just below the sticky header, not the longest section.
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries)
          if (entry.isIntersecting) setSection(`#${entry.target.id}`);
      },
      { rootMargin: "-12% 0px -76%" },
    );
    for (const node of document.querySelectorAll(".landing main section"))
      observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const nav = header.current;
    if (!nav) return;
    // Ignore tiny trackpad reversals and overscroll bounce on touch screens.
    let previous = window.scrollY;
    function followScroll() {
      const y = Math.max(
        0,
        Math.min(
          window.scrollY,
          document.documentElement.scrollHeight - window.innerHeight,
        ),
      );
      if (y > 0 && Math.abs(y - previous) < 6) return;
      nav?.toggleAttribute("data-away", y > previous && y > 0);
      nav?.toggleAttribute("data-scrolled", y > 6);
      previous = y;
    }
    nav.toggleAttribute("data-scrolled", previous > 6);
    window.addEventListener("scroll", followScroll, { passive: true });
    return () => window.removeEventListener("scroll", followScroll);
  }, []);

  useEffect(() => {
    // Trigger each entrance once when its content reaches the viewport.
    // Nothing starts hidden if scripting or motion is unavailable.
    const arrivals = new IntersectionObserver(
      (entries) => {
        for (const { isIntersecting, target } of entries) {
          if (!isIntersecting) continue;
          target.setAttribute("data-arrived", "");
          arrivals.unobserve(target);
        }
      },
      { rootMargin: "0px 0px -24px" },
    );
    const targets = document.querySelectorAll(
      ".landing :is(.handoff-intro, .departures, .railway h2, .walk-steps, .ticket, .junction, .timetable, #privacy dl, .setup-commands, .landing-footer)",
    );
    for (const target of targets) arrivals.observe(target);
    return () => arrivals.disconnect();
  }, []);
  useEffect(() => {
    if (!open) return;
    function closeOutside(event: Event) {
      if (
        event.target instanceof Node &&
        !header.current?.contains(event.target)
      )
        setOpen(false);
    }
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    }
    document.addEventListener("focusin", closeOutside);
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("focusin", closeOutside);
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [open]);

  return (
    <header className="landing-header" ref={header}>
      <div className="lane">
        <Brand />
        <button
          ref={trigger}
          type="button"
          className="landing-menu icon-button"
          aria-expanded={open}
          aria-label={open ? "Close navigation" : "Open navigation"}
          aria-controls="landing-nav"
          onClick={() => setOpen(!open)}
        >
          {open ? <X size={21} /> : <Menu size={21} />}
        </button>
        <nav id="landing-nav" aria-label="Main navigation" data-open={open}>
          {links.map(([href, label]) => (
            <Link
              key={href}
              href={href}
              aria-current={section === href ? "location" : undefined}
              onClick={() => setOpen(false)}
            >
              {label}
            </Link>
          ))}
          <a className="mobile-git" href={repository}>
            GitHub <GitHubMark />
          </a>
        </nav>
        <div className="landing-tools">
          <a className="landing-git" href={repository}>
            GitHub <ArrowUpRight size={18} />
          </a>
          <Link
            className="action"
            href="/docs/quickstart"
            onClick={() => setOpen(false)}
          >
            Get started <ArrowUpRight size={18} />
          </Link>
        </div>
      </div>
    </header>
  );
}
