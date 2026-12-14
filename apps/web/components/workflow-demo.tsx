"use client";

import {
  Check,
  FileText,
  GitBranch,
  GitCommitHorizontal,
  Terminal,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Copy } from "./copy";

const steps = [
  {
    name: "Capture",
    text: "Tell Claude Code what to save through MCP, or record the decision yourself from the CLI.",
    command:
      'ctxflow capture decision "Use a 15-minute session timeout" --scope branch',
    result: "Decision saved on feat/auth",
  },
  {
    name: "Preserve",
    text: "Check the record in local SQLite. You can close the chat and still retrieve the decision.",
    command: "ctxflow context",
    result: "Use a 15-minute session timeout",
  },
  {
    name: "Hand off",
    text: "Save a handoff for Codex. It references the context you recorded on this branch.",
    command: "ctxflow handoff --to codex",
    result: "Handoff saved for Codex",
  },
  {
    name: "Resume",
    text: "Ask Codex to call ctxflow_resume_context on the same branch, or inspect the handoff in your terminal.",
    command: "ctxflow resume",
    result: "Session timeout · 15 minutes",
  },
];

export function Workflow() {
  const [current, setCurrent] = useState(0);
  const list = useRef<HTMLFieldSetElement>(null);
  useEffect(() => {
    // On wide screens the terminal stays pinned beside the step being read.
    // Keep explicit step selection on touch layouts and with reduced motion.
    const desktop = matchMedia(
      "(min-width: 961px) and (min-height: 650px) and (prefers-reduced-motion: no-preference)",
    );
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting)
            setCurrent(Number(entry.target.getAttribute("data-index")));
        }
      },
      { rootMargin: "-43% 0px -52%" },
    );
    function watch() {
      observer.disconnect();
      if (desktop.matches && list.current) {
        for (const item of list.current.children) observer.observe(item);
      }
    }
    watch();
    desktop.addEventListener("change", watch);
    return () => {
      observer.disconnect();
      desktop.removeEventListener("change", watch);
    };
  }, []);
  return (
    <div className="walkthrough">
      <fieldset className="walk-steps" ref={list} aria-label="Handoff steps">
        {steps.map(({ name, text }, index) => (
          <button
            key={name}
            type="button"
            data-index={index}
            aria-controls="terminal"
            aria-pressed={current === index}
            onClick={() => setCurrent(index)}
          >
            <GitCommitHorizontal size={22} />
            <span>
              <strong>{name}</strong>
              <span>{text}</span>
            </span>
          </button>
        ))}
      </fieldset>
      <div id="terminal">
        <div className="step-meter" aria-hidden="true">
          <span key={current}>0{current + 1} / 04</span>
          <div>
            <div
              style={{ transform: `scaleX(${(current + 1) / steps.length})` }}
            />
          </div>
        </div>
        <p className="compact-step">{steps[current].text}</p>
        <div className="shell">
          <header>
            <Terminal size={17} /> Terminal{" "}
            <span>
              <GitBranch size={14} />
              feat/auth
            </span>
          </header>
          <ol>
            {steps.map(({ command, result, name }, index) => (
              <li
                key={name}
                aria-current={index === current ? "step" : undefined}
              >
                <button
                  type="button"
                  aria-label={`${command} — Show ${name} step`}
                  onClick={() => setCurrent(index)}
                >
                  <span aria-hidden="true">$</span>
                  <code>{command}</code>
                </button>
                <Copy value={command} />
                {current === index && (
                  <p>
                    <Check size={15} />
                    {result}
                  </p>
                )}
              </li>
            ))}
          </ol>
        </div>
        <p className="shell-caption">
          Example session · Run these commands in a configured checkout.
        </p>
      </div>
    </div>
  );
}

const branches = [
  { name: "main", record: "Include release notes in each tag." },
  { name: "feat/auth", record: "Use a 15-minute session timeout." },
  { name: "fix/cache", record: "Refresh cached results every minute." },
];

// The top and bottom paths fork from the same trunk. Keep each path's
// length normalized so the travelling stroke always ends at its label.
const rails = [
  "M4 90H60 C128 90 92 28 170 28H340",
  "M4 90H340",
  "M4 90H129 C202 90 175 152 252 152H340",
];
export function BranchExplorer() {
  const [selected, setSelected] = useState(1);
  const branch = branches[selected];
  return (
    <div className="git-demo">
      <div className="git-tree">
        <svg
          className="git-lines"
          viewBox="0 0 340 180"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {rails.map((path) => (
            <path key={path} d={path} />
          ))}
          <path
            key={branch.name}
            className="selected-line"
            pathLength={1}
            d={rails[selected]}
          />
          {/* Fixed-width round caps keep commit markers circular on narrow screens. */}
          <path
            className="commit-points"
            d="M6 90h.01 M60 90h.01 M129 90h.01 M170 28h.01 M248 90h.01 M252 152h.01"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <fieldset aria-label="Switch example branch">
          {branches.map(({ name }, index) => (
            <button
              type="button"
              key={name}
              aria-pressed={index === selected}
              onClick={() => setSelected(index)}
            >
              <GitCommitHorizontal size={18} />
              {name}
              {selected === index && <Check size={15} />}
            </button>
          ))}
        </fieldset>
      </div>
      <div className="git-records" aria-live="polite">
        <div>
          <span>
            <FileText size={15} />
            Project rule
          </span>
          <p>Run pnpm test before committing.</p>
        </div>
        <div key={branch.name}>
          <span>
            <GitBranch size={15} />
            {branch.name}
          </span>
          <p>{branch.record}</p>
        </div>
      </div>
    </div>
  );
}
