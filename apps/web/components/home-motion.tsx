"use client";

import { ArrowRight, ArrowUpRight, GitBranch, Pause, Play } from "lucide-react";
import { motion, useInView } from "motion/react";
import Link from "next/link";
import {
  type ReactNode,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Icon } from "./icons";

const query = "(prefers-reduced-motion: reduce)";

function subscribeToMotionPreference(update: () => void) {
  const preference = window.matchMedia(query);
  preference.addEventListener("change", update);
  return () => preference.removeEventListener("change", update);
}

function useReducedMotionPreference() {
  return useSyncExternalStore(
    subscribeToMotionPreference,
    () => window.matchMedia(query).matches,
    () => true,
  );
}

export function Reveal({
  children,
  delay = 0,
}: {
  children: ReactNode;
  delay?: number;
}) {
  const reduced = useReducedMotionPreference();
  return (
    <motion.div
      initial={false}
      whileInView={reduced ? undefined : { y: [24, 0] }}
      viewport={{ once: true, amount: 0.18 }}
      transition={{ duration: 0.7, delay, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </motion.div>
  );
}

// Draw in a fixed coordinate system so each filament meets the hub at (400, 300).
function drawFlow(
  ctx: CanvasRenderingContext2D,
  seconds: number,
  pointer: number,
  ink: string,
  accent: string,
) {
  ctx.clearRect(0, 0, 800, 600);
  const wave = Math.sin(seconds * 0.72);
  const offset = 18 * wave + pointer * 45;
  for (let side = -1; side <= 1; side += 2) {
    ctx.save();
    ctx.translate(400, 300);
    ctx.scale(side, side);
    for (let line = 0; line < 62; line++) {
      const t = line / 61;
      const spread = t - 0.5;
      const bend = Math.sin(t * Math.PI + seconds * 0.52 + side) * 20;
      const crest = -122 + spread * 176 + bend;
      const tangentX = 94 - spread * 94;
      const tangentY = 82 + spread * 62 + bend - offset;
      ctx.beginPath();
      ctx.moveTo(0, spread * 24);
      ctx.bezierCurveTo(
        143,
        spread * 38,
        254 - tangentX,
        crest - tangentY,
        254,
        crest,
      );
      ctx.bezierCurveTo(
        254 + tangentX * 0.65,
        crest + tangentY * 0.65,
        356,
        95 - spread * 360,
        418,
        72 - spread * 390 - offset,
      );
      ctx.strokeStyle = accent;
      ctx.lineWidth = line % 7 === 0 ? 1.6 : 0.95;
      ctx.globalAlpha = 0.31 + 0.45 * Math.sin(t * Math.PI);
      ctx.stroke();

      if (line % 5 === 0) {
        ctx.setLineDash([2, 11 + line * 0.14, 24, 480]);
        ctx.lineDashOffset = -side * seconds * (68 + line) - line * 31;
        ctx.lineWidth = 1.9;
        ctx.strokeStyle = ink;
        ctx.globalAlpha = 0.92;
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // The softer counterflow curls around the main bundle.
    for (let line = 0; line < 30; line++) {
      const t = line / 29;
      ctx.beginPath();
      ctx.moveTo(0, t * 10);
      ctx.bezierCurveTo(
        145 + t * 40,
        13,
        155,
        175 + t * 125 - offset,
        296,
        127 + t * 65,
      );
      ctx.bezierCurveTo(
        379,
        99 + t * 30 + offset * 0.59,
        365,
        -80 + t * 86,
        425,
        -134 + t * 106 + offset,
      );
      ctx.strokeStyle = ink;
      ctx.globalAlpha = 0.12 + t * 0.22;
      ctx.lineWidth = 0.82;
      ctx.stroke();
    }
    ctx.restore();
  }
}

export function ContextFlow() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const inView = useInView(canvas);
  const reduced = useReducedMotionPreference();
  const [paused, setPaused] = useState(false);
  const elapsed = useRef(0);
  const playing = inView && !paused && !reduced;

  useEffect(() => {
    const node = canvas.current;
    const ctx = node?.getContext("2d");
    if (!node || !ctx) return;
    let ink = "";
    let accent = "";
    let frame = 0;
    let last = 0;
    let pointer = 0;
    let target = 0;
    const draw = () => drawFlow(ctx, elapsed.current, pointer, ink, accent);
    function tick(now: number) {
      if (now - last >= 1000 / 36) {
        elapsed.current += Math.min(now - last, 60) / 1000;
        last = now;
        pointer += (target - pointer) * 0.12;
        draw();
      }
      frame = requestAnimationFrame(tick);
    }

    const resize = () => {
      if (!node.isConnected || !node.clientWidth || !node.clientHeight) return;
      const styles = getComputedStyle(node);
      ink = styles.color;
      accent = styles.borderTopColor;
      const scale = Math.min(window.devicePixelRatio, 2);
      node.width = Math.round(node.clientWidth * scale);
      node.height = Math.round(node.clientHeight * scale);
      ctx.setTransform(node.width / 800, 0, 0, node.height / 600, 0, 0);
      draw();
    };
    const move = (event: PointerEvent) => {
      target = (event.offsetY / node.clientHeight - 0.5) * 2;
    };
    const leave = () => {
      target = 0;
    };
    const size = new ResizeObserver(resize);
    const theme = new MutationObserver(resize);
    const scheme = window.matchMedia("(prefers-color-scheme: dark)");
    size.observe(node);
    theme.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    scheme.addEventListener("change", resize);
    resize();
    if (playing) {
      node.addEventListener("pointermove", move);
      node.addEventListener("pointerleave", leave);
      frame = requestAnimationFrame(tick);
    }
    return () => {
      cancelAnimationFrame(frame);
      theme.disconnect();
      size.disconnect();
      scheme.removeEventListener("change", resize);
      node.removeEventListener("pointermove", move);
      node.removeEventListener("pointerleave", leave);
    };
  }, [playing]);

  return (
    <div className="flow-art">
      <canvas
        ref={canvas}
        aria-label="Animated context flowing through CtxFlow"
      />
      <div className="flow-hub" aria-hidden="true">
        <span className="brand-mark">
          <span />
        </span>
      </div>
      {!reduced && (
        <button
          type="button"
          className="flow-toggle"
          onClick={() => setPaused(!paused)}
          aria-label={paused ? "Play animation" : "Pause animation"}
        >
          {paused ? (
            <Play aria-hidden="true" size={14} />
          ) : (
            <Pause aria-hidden="true" size={14} />
          )}
        </button>
      )}
    </div>
  );
}

const decision = "Limit failed requests to three retries.";
const steps = [
  {
    name: "Capture a decision",
    tool: "Claude Code",
    icon: "claude",
    text: "Save the retry limit on your current branch.",
    input: `ctxflow capture decision "${decision}" --scope branch`,
    result: "Saved to the current branch",
  },
  {
    name: "Check the branch",
    tool: "Local SQLite",
    icon: "database",
    text: "Inspect the project records available in your checkout.",
    input: "ctxflow context",
    result: "Branch decision",
  },
  {
    name: "Continue in Codex",
    tool: "Codex CLI",
    icon: "codex",
    text: "Retrieve the limit before editing the retry loop.",
    input: "Call ctxflow_list_context. What retry limit did we agree on?",
    result: "Retrieved through MCP",
  },
];

export function Handoff() {
  const [current, setCurrent] = useState(0);
  const reduced = useReducedMotionPreference();
  const entry = steps[current];
  return (
    <div className="home-demo">
      <div className="home-steps">
        {steps.map((step, index) => (
          <button
            type="button"
            key={step.name}
            aria-controls="home-transcript"
            aria-pressed={index === current}
            onClick={() => setCurrent(index)}
          >
            <Icon name={step.icon} size={22} />
            <span>
              <strong>{step.name}</strong>
              <small>{step.text}</small>
            </span>
            <ArrowRight size={17} aria-hidden="true" />
            {current === index && (
              <motion.span
                className="step-line"
                layoutId="current-step"
                transition={{ duration: reduced ? 0 : 0.36 }}
              />
            )}
          </button>
        ))}
      </div>
      <div id="home-transcript" aria-live="polite" aria-atomic="true">
        <header>
          <span>
            <Icon name={entry.icon} size={19} /> {entry.tool}
          </span>
          <span>
            <GitBranch size={14} aria-hidden="true" /> feature/retries
          </span>
        </header>
        <motion.div
          key={entry.tool}
          className="home-script"
          initial={reduced ? false : { y: 10 }}
          animate={{ y: 0 }}
          transition={{ duration: 0.28 }}
        >
          <pre>
            <code>
              <span aria-hidden="true">{current === 2 ? "› " : "$ "}</span>
              {entry.input}
            </code>
          </pre>
          <motion.div
            className="home-output"
            initial={reduced ? false : { clipPath: "inset(0 0 100% 0)" }}
            animate={{ clipPath: "inset(0 0 0% 0)" }}
            transition={{ delay: 0.14, duration: 0.38 }}
          >
            <small>{entry.result}</small>
            <p>{decision}</p>
          </motion.div>
        </motion.div>
        <Link className="home-link" href="/docs/how-it-works">
          How context is delivered <ArrowUpRight size={15} aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}
