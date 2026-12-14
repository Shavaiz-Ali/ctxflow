"use client";

import { Check, Database, GitBranch, Pause, Play } from "lucide-react";
import { useInView } from "motion/react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Icon } from "./icons";

const examples = [
  {
    type: "Decision",
    prompt: "Keep sessions alive for 15 minutes.",
    question: "What’s our session timeout?",
    answer: "15 minutes. I’ll use that in the refresh handler.",
  },
  {
    type: "Constraint",
    prompt: "Keep refresh tokens on the server.",
    question: "Can I store the token in the browser?",
    answer: "No. Refresh tokens must stay on the server.",
  },
  {
    type: "Task",
    prompt: "Add a test for expired sessions.",
    question: "What’s left on this branch?",
    answer: "Add the expiry test. I’ll start with a stale session.",
  },
];

type Playback = "running" | "paused" | "complete";

export function Exchange({ children }: { children: ReactNode }) {
  const [index, setIndex] = useState(0);
  const [playback, setPlayback] = useState<Playback>("complete");
  const [reduced, setReduced] = useState(true);
  const stage = useRef<HTMLElement>(null);
  const visible = useInView(stage, { amount: 0.32 });
  const example = examples[index];

  useEffect(() => {
    const preference = matchMedia("(prefers-reduced-motion: reduce)");
    function syncMotion() {
      setReduced(preference.matches);
      setPlayback(preference.matches ? "complete" : "running");
    }
    syncMotion();
    preference.addEventListener("change", syncMotion);
    return () => preference.removeEventListener("change", syncMotion);
  }, []);

  // Each example gets a fresh timeline. Waiting for its fade-out keeps the
  // reading time and the transfer in sync, even when paused off screen.
  function selectExample(next: number) {
    if (next === index) return;
    setIndex(next);
    // A manual selection while paused should show the complete conversation.
    if (playback === "paused") setPlayback("complete");
  }
  const state = playback === "running" && !visible ? "paused" : playback;
  return (
    <section
      ref={stage}
      className="exchange"
      aria-label="Interactive agent handoff example"
    >
      <div className="exchange-stage" key={example.type} data-play={state}>
        <div className="session sender">
          <div className="session-heading">
            <Icon name="claude" size={22} />
            Claude Code{" "}
            <span>
              <GitBranch size={14} />
              feat/auth
            </span>
          </div>
          <div className="session-body">
            <p>
              <span aria-hidden="true">›</span>
              {example.prompt}
            </p>
            <div className="session-result">
              <Check size={16} /> {example.type} saved to branch
            </div>
          </div>
        </div>
        <div className="exchange-art">
          {children}
          <span>
            <Database size={14} /> Local SQLite
          </span>
        </div>
        <div className="session receiver">
          <div className="session-heading">
            <Icon name="codex" size={22} />
            Codex{" "}
            <span>
              <GitBranch size={14} />
              feat/auth
            </span>
          </div>
          <div
            className="session-body"
            onAnimationEnd={(event) => {
              if (
                event.target === event.currentTarget &&
                event.animationName === "cf-conversation"
              )
                setIndex((current) => (current + 1) % examples.length);
            }}
          >
            <p>
              <span aria-hidden="true">›</span>
              {example.question}
            </p>
            <div className="reading" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            <div className="session-result">
              <span aria-hidden="true">↳</span>
              {example.answer}
            </div>
          </div>
        </div>
      </div>
      <fieldset
        className="exchange-controls"
        aria-label="Choose a handoff example"
      >
        {examples.map(({ type }, i) => (
          <button
            key={type}
            type="button"
            aria-pressed={index === i}
            onClick={() => selectExample(i)}
          >
            {type}
          </button>
        ))}
        {!reduced && (
          <button
            className="exchange-toggle"
            type="button"
            onClick={() =>
              setPlayback(playback === "running" ? "paused" : "running")
            }
            aria-label={
              playback === "running" ? "Pause handoff" : "Play handoff"
            }
          >
            {playback === "running" ? (
              <Pause size={14} fill="currentColor" />
            ) : (
              <Play size={14} fill="currentColor" />
            )}
          </button>
        )}
      </fieldset>
      {/* Only announce on demand. Automatic updates would interrupt screen readers. */}
      <p
        className="sr-only"
        aria-live={playback === "running" ? "off" : "polite"}
      >
        {example.prompt} {example.answer}
      </p>
    </section>
  );
}
