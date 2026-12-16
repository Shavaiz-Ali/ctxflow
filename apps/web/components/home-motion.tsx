"use client";

import {
  ArrowDown,
  CornerDownRight,
  GitBranch,
  Pause,
  Play,
} from "lucide-react";
import { useInView } from "motion/react";
import Image from "next/image";
import Link from "next/link";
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

export function NightShift({ children }: { children: ReactNode }) {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const visible = useInView(stage);
  const example = examples[index];

  useEffect(() => {
    const preference = matchMedia("(prefers-reduced-motion: reduce)");
    function syncMotion() {
      setPlaying(!preference.matches);
    }
    syncMotion();
    preference.addEventListener("change", syncMotion);
    return () => preference.removeEventListener("change", syncMotion);
  }, []);

  const toggle = (
    <button
      type="button"
      className="playback"
      aria-label={playing ? "Pause handoff" : "Play handoff"}
      onClick={() => setPlaying(!playing)}
    >
      {playing ? (
        <Pause fill="currentColor" size={16} />
      ) : (
        <Play fill="currentColor" size={16} />
      )}
    </button>
  );

  return (
    <div className="night" ref={stage} data-running={playing && visible}>
      <section className="landing-hero" aria-labelledby="promise">
        <picture>
          <source
            media="(max-aspect-ratio: 1/1)"
            srcSet="/night-shift/mobile.webp"
          />
          <Image
            src="/night-shift/city.webp"
            alt=""
            fill
            unoptimized
            loading="eager"
            fetchPriority="high"
          />
        </picture>
        <div className="sky">
          <h1 id="promise">
            <span>Pick up where</span>{" "}
            <span>
              you <em>left off</em>
              <b>.</b>
            </span>
          </h1>
          <p>
            Carry decisions between coding agents.
            <br />
            Stored locally, scoped to your Git branch.
          </p>
          {children}
        </div>
        <Link className="platform origin" href="/docs/integrations/claude-code">
          Claude Code
        </Link>
        <Link className="platform destination" href="/docs/integrations/codex">
          Codex
        </Link>
        <div className="rail" aria-hidden="true">
          <div className="train">
            <Image
              src="/night-shift/train.webp"
              alt=""
              fill
              unoptimized
              loading="eager"
            />
          </div>
        </div>
        <div className="journey">
          {toggle}
          <a href="#handoff" title="See the handoff">
            0{index + 1} / {example.type}
          </a>
          {/* The train and marker share a CSS clock. Only change React state on
              arrival, so pausing or leaving the scene keeps both in sync. */}
          <div className="route">
            <div
              className="marker"
              onAnimationIteration={() =>
                setIndex((i) => (i + 1) % examples.length)
              }
            />
          </div>
          <span>
            <GitBranch size={24} /> feat/auth
          </span>
        </div>
      </section>
      <section id="handoff" aria-labelledby="demo-title">
        <Image src="/night-shift/station.webp" alt="" fill unoptimized />
        <div className="handoff-intro">
          <h2 id="demo-title">
            Same branch.
            <br />
            <em>New session.</em>
          </h2>
          <p>
            Save context in Claude Code. Ask Codex to resume on the same Git
            branch.
          </p>
          <a href="#workflow">
            How it works <ArrowDown size={18} aria-hidden="true" />
          </a>
        </div>
        <div className="departures">
          <div className="board-heading">
            Handoff received{" "}
            <span>
              <GitBranch size={16} aria-hidden="true" />
              feat/auth
            </span>
          </div>
          <div className="transcript">
            {examples.map(({ type, prompt, question, answer }, i) => (
              <div
                className="handoff-example"
                key={type}
                aria-hidden={i !== index}
              >
                <div className="handoff-stop">
                  <strong>
                    <span>
                      <Icon name="claude" size={23} />
                    </span>
                    Claude Code
                  </strong>
                  <p>{prompt}</p>
                </div>
                <div className="handoff-stop">
                  <strong>
                    <span>
                      <Icon name="codex" size={23} />
                    </span>
                    Codex
                  </strong>
                  <p>{question}</p>
                  <p className="handoff-reply">
                    <CornerDownRight size={18} aria-hidden="true" />
                    {answer}
                  </p>
                </div>
              </div>
            ))}
          </div>
          {/* Announce manual choices without interrupting readers on every loop. */}
          <p className="sr-only" aria-live="polite" aria-atomic="true">
            {playing
              ? ""
              : `${example.prompt} ${example.question} ${example.answer}`}
          </p>
          <div className="examples">
            {examples.map(({ type }, i) => (
              <button
                key={type}
                type="button"
                aria-pressed={index === i}
                onClick={() => {
                  // Let a reader finish a manually selected example at their own pace.
                  setPlaying(false);
                  setIndex(i);
                }}
              >
                {type}
              </button>
            ))}
            {toggle}
          </div>
        </div>
      </section>
    </div>
  );
}
