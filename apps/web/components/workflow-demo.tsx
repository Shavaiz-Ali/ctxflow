"use client";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  GitBranch,
  TrainFront,
} from "lucide-react";
import Image from "next/image";
import { useState } from "react";
import { Copy } from "./copy";

const steps = [
  {
    name: "Capture",
    title: "Save the decision",
    text: "Tell Claude Code what to save through MCP, or record the decision yourself from the CLI.",
    command:
      'ctxflow capture decision "Use a 15-minute session timeout" --scope branch',
    result: "Decision saved on feat/auth",
  },
  {
    name: "Preserve",
    title: "Check the record",
    text: "Check the record in local SQLite. You can close the chat and still retrieve the decision.",
    command: "ctxflow context",
    result: "Use a 15-minute session timeout",
  },
  {
    name: "Hand off",
    title: "Pass it to Codex",
    text: "Save a handoff for Codex. It references the context you recorded on this branch.",
    command: "ctxflow handoff --to codex",
    result: "Handoff saved for Codex",
  },
  {
    name: "Resume",
    title: "Resume the session",
    text: "Ask Codex to call ctxflow_resume_context on the same branch, or inspect the handoff in your terminal.",
    command: "ctxflow resume",
    result: "Session timeout · 15 minutes",
  },
];

export function Workflow() {
  const [current, setCurrent] = useState(0);
  const step = steps[current];
  // Keep the controls mounted when the ticket changes so keyboard focus
  // stays on the chosen stop, even when the last step loops to the first.
  function move(delta: number) {
    setCurrent((i) => (i + delta + steps.length) % steps.length);
  }
  return (
    <div className="walkthrough">
      <fieldset className="walk-steps" aria-label="Handoff steps">
        <div className="stop-track" aria-hidden="true">
          <div
            style={{ transform: `scaleX(${current / (steps.length - 1)})` }}
          />
        </div>
        {steps.map(({ name }, index) => (
          <button
            key={name}
            type="button"
            data-passed={index < current}
            aria-controls="terminal"
            aria-pressed={current === index}
            onClick={() => setCurrent(index)}
          >
            <span aria-hidden="true" />
            {name}
          </button>
        ))}
      </fieldset>
      <div className="ticket" id="terminal">
        <div className="ticket-body">
          <div className="ticket-line">
            <span>
              <TrainFront size={17} />
              Claude Code <ArrowRight size={16} /> Codex
            </span>
            <span>
              <GitBranch size={15} />
              feat/auth
            </span>
          </div>
          <div aria-live="polite" aria-atomic="true">
            <div key={step.name} className="ticket-copy">
              <h3>{step.title}</h3>
              <p>{step.text}</p>
            </div>
          </div>
          <div className="ticket-code">
            <span aria-hidden="true">$</span>
            <code>{step.command}</code>
            <Copy value={step.command} />
          </div>
          <p className="ticket-result">
            <Check size={17} />
            {step.result}
          </p>
        </div>
        <div className="ticket-stub" aria-hidden="true">
          <span>Stop 0{current + 1} / 04</span>
          <Image
            key={step.name}
            src="/night-shift/stamp.webp"
            width={180}
            height={180}
            unoptimized
            alt=""
          />
          <div className="barcode" />
          <span>CTX — 000{current + 1}</span>
        </div>
      </div>
      <div className="ticket-controls">
        <button
          type="button"
          aria-label="Previous step"
          onClick={() => move(-1)}
        >
          <ArrowLeft size={19} />
        </button>
        <p>Example commands for a configured checkout</p>
        <button type="button" aria-label="Next step" onClick={() => move(1)}>
          <ArrowRight size={19} />
        </button>
      </div>
    </div>
  );
}

const branches = [
  { name: "main", record: "Include release notes in each tag." },
  { name: "feat/auth", record: "Use a 15-minute session timeout." },
  { name: "fix/cache", record: "Refresh cached results every minute." },
];

// The schematic and its live branch buttons use the same three row centers.
// A normalized path length keeps travel time independent of the selected fork.
const rails = [
  "M0 150 H94 Q106 150 116 140 L196 60 Q206 50 222 50 H500",
  "M0 150 H500",
  "M0 150 H216 Q226 150 236 160 L316 240 Q326 250 342 250 H500",
];
export function BranchExplorer() {
  const [selected, setSelected] = useState(1);
  const branch = branches[selected];
  return (
    <div className="atlas">
      <div className="junction">
        <div className="hub" aria-hidden="true">
          <TrainFront size={21} />
        </div>
        <svg
          viewBox="0 0 500 300"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {rails.map((path) => (
            <path key={path} d={path} />
          ))}
          <path
            key={branch.name}
            className="active-rail"
            pathLength={1}
            d={rails[selected]}
          />
          <path
            className="interchanges"
            d="M94 150h.01 M216 150h.01 M294 50h.01 M410 50h.01 M365 150h.01 M410 250h.01"
          />
        </svg>
        <fieldset aria-label="Switch example branch">
          {branches.map(({ name }, i) => (
            <button
              type="button"
              key={name}
              aria-pressed={i === selected}
              onClick={() => setSelected(i)}
            >
              {name}
              {selected === i && <Check size={16} />}
            </button>
          ))}
        </fieldset>
      </div>
      <div className="records" aria-live="polite">
        <div>
          <span>All branches</span>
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
