"use client";

import { Pause, Play } from "lucide-react";
import { useInView } from "motion/react";
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";

// A single closed curve passes over itself. Sorting the cross sections by
// depth keeps the two paths distinct at the crossing as the camera moves.
const TAU = Math.PI * 2;
const count = 208;
function drawLoop(
  ctx: CanvasRenderingContext2D,
  time: number,
  tilt: number,
  yaw: number,
) {
  const cards = [];
  const twist = time * 0.72;
  for (let i = 0; i < count; i++) {
    const t = ((i + ((time * 6) % 1)) * TAU) / count;
    const x = 222 * Math.sin(t);
    const y = 132 * Math.sin(2 * t);
    const z = 135 * Math.cos(t);
    const dx = 222 * Math.cos(t),
      dy = 264 * Math.cos(2 * t),
      dz = -135 * Math.sin(t);
    const angle = Math.atan2(dy, dx);
    const slope = dz / Math.hypot(dx, dy, dz);
    const roll = t + 0.44 * Math.cos(t * 3 + twist) + 0.46 * Math.sin(twist);
    const size = 50 + 6 * Math.sin(t * 2 + twist);
    const shade = 0.5 + 0.5 * Math.cos(t * 3 - 0.76 * twist + 1.1);
    cards.push({ x, y, z, angle, slope, roll, size, shade, t });
  }
  cards.sort((a, b) => a.z - b.z);
  ctx.save();
  ctx.translate(350, 300);
  ctx.rotate(-0.51 + tilt);
  ctx.transform(1, yaw * 0.2, yaw * 0.3, 1, 0, 0);
  for (const card of cards) {
    const { x, y, z, angle, slope, roll, size, shade, t } = card;
    const light = Math.max(0, 0.1 + 0.8 * shade + 0.2 * Math.sin(t * 5 - time));
    ctx.save();
    ctx.translate(x + z * yaw, y + z * tilt);
    ctx.rotate(angle);
    ctx.scale(0.22 + 0.77 * Math.abs(slope), 1);
    ctx.rotate(roll);
    ctx.beginPath();
    ctx.roundRect(-size, -size, 2 * size, 2 * size, 12);
    const surface = ctx.createLinearGradient(-size, -size, size, size);
    surface.addColorStop(
      0,
      `rgb(${80 + 170 * light},${8 + 30 * light},${5 + 12 * light})`,
    );
    surface.addColorStop(
      0.46,
      `rgb(${151 + 137 * light},${10 + 88 * light},${2 + 42 * light})`,
    );
    surface.addColorStop(
      1,
      `rgb(${57 + 148 * light},${10 + 30 * light},${3 + 19 * light})`,
    );
    ctx.fillStyle = surface;
    ctx.fill();
    ctx.lineWidth = 1.65;
    ctx.strokeStyle = `rgba(255,${73 + 142 * light},${46 + 127 * light},.92)`;
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

// Animate the individual glyphs visually, but give assistive technology a
// stable headline so it never announces a new phrase during reading.
function Letters({ text, offset = 0 }: { text: string; offset?: number }) {
  return (
    <>
      {Array.from(text, (char, i) => (
        <span
          key={text.slice(0, i + 1)}
          style={{ "--glyph": i + offset } as CSSProperties}
        >
          {char}
        </span>
      ))}
    </>
  );
}

export function KineticHero({
  announcement,
  children,
}: {
  announcement: ReactNode;
  children: ReactNode;
}) {
  const region = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const visible = useInView(region);
  const [paused, setPaused] = useState(false);
  const [reduced, setReduced] = useState(true);
  const running = visible && !paused && !reduced;
  const elapsed = useRef(0);
  const pose = useRef({ x: 0, y: 0 });

  useEffect(() => {
    const preference = matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduced(preference.matches);
    sync();
    preference.addEventListener("change", sync);
    return () => preference.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    const el = canvas.current;
    const hero = region.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx || !hero) return;
    let frame = 0;
    let last = 0;
    let targetX = 0,
      targetY = 0;
    const view = pose.current;
    function aim(event: PointerEvent) {
      if (event.pointerType !== "mouse") return;
      const box = hero?.getBoundingClientRect();
      if (!box) return;
      targetX = ((event.clientX - box.left) / box.width - 0.5) * 0.3;
      targetY = ((event.clientY - box.top) / box.height - 0.5) * 0.21;
    }
    function center() {
      targetX = 0;
      targetY = 0;
    }
    const paint = () => {
      ctx.clearRect(0, 0, 700, 600);
      drawLoop(ctx, 1 + elapsed.current, view.y, view.x);
    };
    // Cap the backing store and frame rate separately. No draw loop runs
    // below the fold, on a paused hero or with reduced motion.
    const resize = () => {
      const width = Math.round(
        el.clientWidth * Math.min(window.devicePixelRatio, 2),
      );
      if (!width) return;
      el.width = Math.min(1440, width);
      el.height = Math.round((el.width * 6) / 7);
      ctx.setTransform(el.width / 700, 0, 0, el.height / 600, 0, 0);
      paint();
    };
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      if (now - last < 32) return;
      elapsed.current += last ? Math.min(64, now - last) / 1000 : 0;
      last = now;
      view.x += (targetX - view.x) * 0.11;
      view.y += (targetY - view.y) * 0.11;
      paint();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    if (running) {
      frame = requestAnimationFrame(tick);
      hero.addEventListener("pointermove", aim);
      hero.addEventListener("pointerleave", center);
    }
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      hero.removeEventListener("pointermove", aim);
      hero.removeEventListener("pointerleave", center);
    };
  }, [running]);

  return (
    <div
      className="kinetic lane"
      ref={region}
      data-running={reduced ? "static" : running ? "playing" : "paused"}
    >
      <div className="pitch">
        {announcement}
        <h1 id="promise">
          <span className="sr-only">Switch agents. Keep context.</span>
          <span className="kinetic-heading" aria-hidden="true">
            <span className="type-row">
              <span className="type-word">
                <Letters text="Switch" />
              </span>{" "}
              <span className="type-reel">
                {["agents.", "tools.", "chats."].map((word) => (
                  <span className="type-word" key={word}>
                    <Letters text={word} offset={6} />
                  </span>
                ))}
              </span>
            </span>
            <span className="type-row">
              <span className="type-word">
                <Letters text="Keep" offset={11} />
              </span>{" "}
              <span className="type-word">
                <Letters text="context." offset={15} />
              </span>
            </span>
          </span>
        </h1>
        {children}
      </div>
      <div className="sculpture">
        <div aria-hidden="true">
          <canvas ref={canvas} width="700" height="600" />
        </div>
        {!reduced && (
          <button
            className="motion-control"
            type="button"
            aria-label={paused ? "Play hero animation" : "Pause hero animation"}
            onClick={() => setPaused((value) => !value)}
          >
            {paused ? (
              <Play size={14} fill="currentColor" />
            ) : (
              <Pause size={14} fill="currentColor" />
            )}
          </button>
        )}
      </div>
    </div>
  );
}
