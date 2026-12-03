import { useEffect, useRef } from "react";
import { avatarPoke, avatarScreen, avatarState, POKE_KINDS } from "./store";

/** What Spider-Man "says" for each reaction, typed out in the bubble. */
const LINES: Record<(typeof POKE_KINDS)[number], string> = {
  thwip: "thwip()  // shipped to prod",
  sense: 'spiderSense.on("bug", dodge);',
  squint: "git blame  // ...seriously?",
  wave: 'greet("your friendly neighborhood dev")',
  flip: "git revert HEAD && land(perfectly);",
};

const TOKENS = [
  "{ }", "=>", "</>", "( )", "[ ]", ";", "&&", "||", "!==", "++", "::", "#",
  "const", "let", "fn", "async", "await", "return", "import", "yield",
  "0x1F", "101", "λ", "∑", "*", "/>", "${}", "?.", "...", "#!", "git", "npm",
];

type Token = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  text: string;
  size: number;
  hue: 0 | 1;
};

/** A web fired across the screen: the line shoots out, then the splat spreads and fades. */
type Shot = { x: number; y: number; r: number; born: number; spin: number };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const BUBBLE_MS = 2600;
const SHOT_DELAY = 180;
const SHOT_MS = 2200;
const SENSE_MS = 2100;

/**
 * DOM side of the hero avatar:
 *  - an invisible hotspot that tracks the head; clicking it plays the next reaction
 *  - a code speech bubble typed next to the head on each poke
 *  - a canvas trail of code tokens strung on web threads that follows the pointer
 *    through the hero, and gets pulled into the mask while hovering it
 *  - the web shot and spider-sense lines for those reactions
 */
const AvatarInteraction = () => {
  const hotspot = useRef<HTMLButtonElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const bubbleText = useRef<HTMLSpanElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const cvs = canvas.current!;
    const ctx = cvs.getContext("2d")!;
    const finePointer = window.matchMedia("(pointer: fine)").matches;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const tokens: Token[] = [];
    let colors = ["#f0283c", "#4a93ff"];
    let font = "JetBrains Mono, monospace";
    let dpr = 1;
    let silk = "#ffffff";
    let pokes = 0;
    let shot: Shot | null = null;
    let senseAt = -1e9;
    let bubbleUntil = 0;
    let typeTimer = 0;
    let lastX = -1;
    let lastY = -1;
    let travelled = 0;
    let raf = 0;
    let drawn = false;
    let lightTheme = false;

    const readTheme = () => {
      const forge = document.querySelector<HTMLElement>(".forge");
      if (!forge) return;
      const cs = getComputedStyle(forge);
      colors = [cs.getPropertyValue("--accent").trim() || colors[0], cs.getPropertyValue("--accent-2").trim() || colors[1]];
      font = cs.getPropertyValue("--f-mono").trim() || font;
      silk = cs.getPropertyValue("--fg").trim() || silk;
      lightTheme = document.documentElement.classList.contains("light");
    };

    let sizedW = 0;
    let sizedH = 0;
    const resize = () => {
      // mobile toolbars change innerHeight while scrolling; don't reallocate
      // the backing store for that, only for real size changes
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (w === sizedW && Math.abs(h - sizedH) < 160) return;
      sizedW = w;
      sizedH = h;
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      cvs.width = w * dpr;
      cvs.height = h * dpr;
      readTheme();
    };

    const spawn = (x: number, y: number, vx: number, vy: number, size = 13) => {
      if (tokens.length > 90) tokens.shift();
      const max = 0.9 + Math.random() * 0.7;
      tokens.push({
        x,
        y,
        vx,
        vy,
        life: max,
        max,
        size,
        text: TOKENS[(Math.random() * TOKENS.length) | 0],
        hue: Math.random() < 0.6 ? 0 : 1,
      });
    };

    // hotspot geometry, shared by the render loop and the pointer handlers
    const spot = { x: 0, y: 0, r: 0 };
    const inHeroView = () => avatarScreen.inHero && window.scrollY < window.innerHeight * 0.6;
    const pokeable = () => avatarScreen.companion || inHeroView();

    const setHover = (on: boolean) => {
      if (!!avatarState.hover === on) return;
      avatarState.hover = on ? 1 : 0;
      document.documentElement.classList.toggle("avatar-hover", on);
    };

    /** Web line from the hand plus a radial web where it lands. */
    const drawShot = (s: Shot, now: number, live: boolean) => {
      const age = now - s.born;
      if (age < 0) return;
      const fly = Math.min(1, age / 130);
      const spread = 1 - Math.pow(1 - Math.min(1, Math.max(0, (age - 130) / 260)), 3);
      const fade = Math.min(1, Math.max(0, (SHOT_MS - age) / 500));
      ctx.strokeStyle = silk;
      ctx.lineCap = "round";
      if (live) {
        // the line stays taut briefly, then lets go
        ctx.globalAlpha = fade * 0.9 * Math.min(1, Math.max(0, (1500 - age) / 300));
        ctx.lineWidth = 2.2;
        const hx = avatarScreen.handX;
        const hy = avatarScreen.handY;
        ctx.beginPath();
        ctx.moveTo(hx, hy);
        ctx.lineTo(hx + (s.x - hx) * fly, hy + (s.y - hy) * fly);
        ctx.stroke();
      }
      if (spread <= 0) return;
      const spokes = 12;
      const at = (i: number, r: number): [number, number] => {
        const a = s.spin + (i / spokes) * Math.PI * 2;
        const len = r * (i % 2 ? 1 : 0.82);
        return [s.x + Math.cos(a) * len, s.y + Math.sin(a) * len];
      };
      const R = s.r * spread;
      ctx.globalAlpha = fade * 0.75;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (let i = 0; i < spokes; i++) {
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(...at(i, R));
      }
      for (let ring = 1; ring <= 5; ring++) {
        const r = (R * ring) / 5.6;
        for (let i = 0; i < spokes; i++) {
          const [x0, y0] = at(i, r);
          const [x1, y1] = at(i + 1 === spokes ? 0 : i + 1, r);
          ctx.moveTo(x0, y0);
          // threads sag toward the centre
          ctx.quadraticCurveTo(s.x + ((x0 + x1) / 2 - s.x) * 0.84, s.y + ((y0 + y1) / 2 - s.y) * 0.84, x1, y1);
        }
      }
      ctx.stroke();
    };

    /** Comic spider-sense: jittering zigzags radiating around the head. */
    const drawSense = (now: number, u: number) => {
      const age = now - senseAt;
      const fade = Math.min(1, age / 120) * Math.min(1, Math.max(0, (SENSE_MS - age) / 400));
      const step = Math.floor(now / 70); // redraw pose a few times a second, like inked frames
      ctx.globalAlpha = fade;
      ctx.lineWidth = Math.max(2, u * 0.022);
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      for (let i = 0; i < 9; i++) {
        const a = -Math.PI + (Math.PI * (i + 0.5)) / 9;
        const cos = Math.cos(a);
        const sin = Math.sin(a);
        const r0 = u * (0.68 + ((step + i) % 2) * 0.04);
        const len = u * (i % 2 ? 0.26 : 0.38);
        ctx.strokeStyle = colors[i % 2];
        ctx.beginPath();
        for (let j = 0; j <= 5; j++) {
          const r = r0 + (len * j) / 5;
          const off = (j === 0 || j === 5 ? 0 : j % 2 ? 1 : -1) * u * 0.035;
          const x = avatarScreen.headX + cos * r - sin * off;
          const y = avatarScreen.headY + sin * r + cos * off;
          if (j) ctx.lineTo(x, y);
          else ctx.moveTo(x, y);
        }
        ctx.stroke();
      }
    };

    let wasLive = false;
    let bubbleOn = false;
    let lastFrame = performance.now();

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(now - lastFrame, 50) / 16.667; // 1 at 60fps
      lastFrame = now;
      // nothing on screen and nothing to fade out: skip the frame entirely
      if (!pokeable() && !tokens.length && !shot && !drawn && !wasLive && !bubbleOn) return;

      const live = pokeable() && avatarScreen.unit > 0;
      const u = avatarScreen.unit;

      // hit area for hover/clicks: head + shoulders
      spot.x = avatarScreen.headX;
      spot.y = avatarScreen.headY + u * 0.2;
      spot.r = Math.max(u * 1.05, avatarScreen.companion ? 34 : 0);
      if (live !== wasLive) {
        wasLive = live;
        hotspot.current!.tabIndex = live ? 0 : -1;
        if (!live) setHover(false);
      }
      if (live) {
        // the button is only a keyboard target; mouse/touch are hit-tested below
        const hs = hotspot.current!;
        hs.style.transform = `translate(${spot.x - spot.r}px, ${spot.y - spot.r}px)`;
        hs.style.width = hs.style.height = `${spot.r * 2}px`;
      }

      // bubble sits up-left of the head (centred above it on narrow screens)
      const b = bubble.current!;
      const showBubble = live && now < bubbleUntil;
      if (showBubble !== bubbleOn) {
        bubbleOn = showBubble;
        b.classList.toggle("is-on", showBubble);
      }
      if (showBubble) {
        const narrow = window.innerWidth <= 1024;
        const centred = narrow || avatarScreen.companion;
        const bx = centred ? avatarScreen.headX : avatarScreen.headX - u * 0.65;
        const by = avatarScreen.headY - u * (centred ? 1.25 : 0.2);
        const w = b.offsetWidth;
        const left = Math.max(12, Math.min(window.innerWidth - w - 12, centred ? bx - w / 2 : bx - w));
        b.style.transform = `translate(${left}px, ${Math.max(12, by - b.offsetHeight)}px)`;
        b.classList.toggle("is-centre", centred);
      }

      // ---- web shot, spider-sense and code trail ----
      if (shot && now - shot.born > SHOT_MS) shot = null;
      const sensing = live && now - senseAt < SENSE_MS;
      const busy = tokens.length > 0 || !!shot || sensing;
      if (!busy && !drawn) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      drawn = busy;
      if (!drawn) return;
      ctx.globalCompositeOperation = "source-over";
      if (shot) drawShot(shot, now, live);
      if (sensing) drawSense(now, u);
      const pull = avatarState.hover;
      const hx = avatarScreen.headX;
      const hy = avatarScreen.headY;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      // additive blending gives the glow for free (shadowBlur per glyph is costly);
      // on the light theme it would wash out, so draw normally there
      ctx.globalCompositeOperation = lightTheme ? "source-over" : "lighter";
      // silk between neighbouring tokens, so the trail reads as a thread
      ctx.strokeStyle = silk;
      ctx.lineWidth = 1;
      for (let i = 1; i < tokens.length; i++) {
        for (const gap of [1, 3]) {
          const p = tokens[i - gap];
          const q = tokens[i];
          if (!p) continue;
          const dist = Math.hypot(p.x - q.x, p.y - q.y);
          if (dist > 120) continue;
          ctx.globalAlpha = Math.max(0, Math.min(p.life / p.max, q.life / q.max)) * (1 - dist / 120) * 0.5;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.quadraticCurveTo((p.x + q.x) / 2, (p.y + q.y) / 2 + dist * 0.12, q.x, q.y);
          ctx.stroke();
        }
      }
      const drag = Math.pow(0.94, dt);
      for (let i = tokens.length - 1; i >= 0; i--) {
        const tk = tokens[i];
        tk.life -= dt / 60;
        if (pull && live) {
          // drawn into the head: accelerate toward it, vanish on arrival
          const dx = hx - tk.x;
          const dy = hy - tk.y;
          const dist = Math.hypot(dx, dy) || 1;
          tk.vx += (dx / dist) * 0.55 * dt;
          tk.vy += (dy / dist) * 0.55 * dt;
          if (dist < u * 0.45) tk.life = Math.min(tk.life, 0.12);
        } else {
          tk.vy -= 0.012 * dt; // drift upward
        }
        tk.vx *= drag;
        tk.vy *= drag;
        tk.x += tk.vx * dt;
        tk.y += tk.vy * dt;
        if (tk.life <= 0) {
          tokens.splice(i, 1);
          continue;
        }
        const p = tk.life / tk.max; // 1 → 0
        const alpha = Math.min(1, p * 2.2) * Math.min(1, (1 - p) * 10);
        ctx.globalAlpha = alpha * 0.9;
        ctx.font = `500 ${Math.round(tk.size * (0.75 + p * 0.25))}px ${font}`;
        ctx.fillStyle = colors[tk.hue];
        ctx.fillText(tk.text, tk.x, tk.y);
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
    };

    const inside = (x: number, y: number) => Math.hypot(x - spot.x, y - spot.y) < spot.r;
    // real controls under the avatar keep their clicks
    const onControl = (t: EventTarget | null) =>
      t instanceof Element && !!t.closest("a, button, input, textarea, select, label, [role='button']");

    const move = (e: PointerEvent) => {
      if (e.pointerType === "mouse") setHover(wasLive && inside(e.clientX, e.clientY) && !onControl(e.target));
      if (reduce || !finePointer || !inHeroView()) {
        lastX = -1;
        return;
      }
      if (lastX < 0) {
        lastX = e.clientX;
        lastY = e.clientY;
        return;
      }
      const mx = e.clientX - lastX;
      const my = e.clientY - lastY;
      travelled += Math.hypot(mx, my);
      lastX = e.clientX;
      lastY = e.clientY;
      // one token every ~34px of travel, thrown slightly back along the path
      while (travelled > 34) {
        travelled -= 34;
        spawn(
          e.clientX + (Math.random() - 0.5) * 14,
          e.clientY + (Math.random() - 0.5) * 14,
          -mx * 0.08 + (Math.random() - 0.5) * 1.2,
          -my * 0.08 - Math.random() * 0.8,
          11 + Math.random() * 5
        );
      }
    };

    const typeOut = (text: string) => {
      window.clearInterval(typeTimer);
      const el = bubbleText.current!;
      let i = 0;
      el.textContent = "";
      typeTimer = window.setInterval(() => {
        el.textContent = text.slice(0, ++i);
        if (i >= text.length) window.clearInterval(typeTimer);
      }, 28);
    };

    const touched = () => {
      avatarPoke.lastInput = performance.now();
    };

    const poke = (x: number, y: number) => {
      const kind = pokes++ % POKE_KINDS.length;
      avatarPoke.kind = kind;
      avatarPoke.id++;
      bubbleUntil = performance.now() + BUBBLE_MS;
      typeOut(LINES[POKE_KINDS[kind]]);
      if (reduce) return;
      if (POKE_KINDS[kind] === "thwip") {
        // open space up and to the left of him; beside his head on narrow screens
        const narrow = window.innerWidth <= 1024;
        const u = avatarScreen.unit;
        shot = {
          x: avatarScreen.companion
            ? avatarScreen.headX + (avatarScreen.headX > window.innerWidth / 2 ? -1 : 1) * Math.min(320, window.innerWidth * 0.5)
            : narrow
              ? window.innerWidth * 0.16
              : Math.max(120, avatarScreen.headX - u * 2.9),
          y: Math.max(110, avatarScreen.headY - u * (narrow ? -0.1 : 0.25)),
          r: clamp(u * 0.95, 40, narrow ? 70 : 150),
          born: performance.now() + SHOT_DELAY,
          spin: Math.random() * Math.PI,
        };
      }
      if (POKE_KINDS[kind] === "sense") senseAt = performance.now();
      // burst of syntax out of the click
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2 + Math.random() * 0.3;
        const v = 4 + Math.random() * 4;
        spawn(x, y, Math.cos(a) * v, Math.sin(a) * v - 1, 12 + Math.random() * 6);
      }
    };

    const hs = hotspot.current!;
    // keyboard: Enter/Space on the focusable hotspot, bursting from the head
    const keyPoke = () => poke(spot.x, avatarScreen.headY);
    // mouse + touch: hit-test the head instead of covering the page with a
    // button, so text and controls underneath stay usable
    const tap = (e: MouseEvent) => {
      if (wasLive && inside(e.clientX, e.clientY) && !onControl(e.target)) poke(e.clientX, e.clientY);
    };

    resize();
    const themeObs = new MutationObserver(readTheme);
    themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    window.addEventListener("resize", resize);
    window.addEventListener("pointermove", move, { passive: true });
    window.addEventListener("pointerdown", touched, { passive: true });
    window.addEventListener("keydown", touched);
    document.addEventListener("click", tap);
    hs.addEventListener("click", keyPoke);
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      window.clearInterval(typeTimer);
      themeObs.disconnect();
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerdown", touched);
      window.removeEventListener("keydown", touched);
      document.removeEventListener("click", tap);
      hs.removeEventListener("click", keyPoke);
      setHover(false);
    };
  }, []);

  return (
    <>
      <canvas className="code-trail" ref={canvas} aria-hidden="true" />
      <button
        type="button"
        className="avatar-hotspot"
        ref={hotspot}
        aria-label="Poke Spider-Man"
      />
      <div className="avatar-bubble" ref={bubble} aria-live="polite">
        <i aria-hidden="true">›</i>
        <span ref={bubbleText} />
        <b aria-hidden="true" />
      </div>
    </>
  );
};

export default AvatarInteraction;
