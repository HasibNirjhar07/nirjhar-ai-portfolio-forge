import * as THREE from "three";

type CodeLine = { text: string; color: string };

/**
 * Holographic code panel: a canvas that "types" lines in a loop.
 * Call `tick(seconds)` every frame; it only redraws when a character appears.
 */
export const makeCodePanel = (lines: CodeLine[], opts: { title: string; accent: string; cps?: number }) => {
  const W = 640;
  const H = 420;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const total = lines.reduce((n, l) => n + l.text.length + 6, 0);
  const cps = opts.cps ?? 28;
  let last = -1;

  const draw = (shown: number, blink: boolean) => {
    ctx.clearRect(0, 0, W, H);
    // glass body
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, "rgba(14,20,44,0.92)");
    g.addColorStop(1, "rgba(8,10,24,0.86)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.roundRect(4, 4, W - 8, H - 8, 22);
    ctx.fill();
    ctx.strokeStyle = opts.accent;
    ctx.lineWidth = 3;
    ctx.stroke();
    // title bar
    ["#ff5f57", "#febc2e", "#28c840"].forEach((c, i) => {
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.arc(34 + i * 24, 34, 7, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.font = "500 20px 'JetBrains Mono', monospace";
    ctx.fillStyle = "rgba(255,255,255,0.55)";
    ctx.fillText(opts.title, 120, 41);
    ctx.fillStyle = "rgba(255,255,255,0.08)";
    ctx.fillRect(20, 62, W - 40, 2);

    // typed lines
    ctx.font = "500 22px 'JetBrains Mono', monospace";
    let left = shown;
    let y = 104;
    let cursorX = 34;
    let cursorY = y;
    for (let i = 0; i < lines.length && left > 0; i++) {
      const l = lines[i];
      const n = Math.min(l.text.length, left);
      ctx.fillStyle = "rgba(255,255,255,0.25)";
      ctx.fillText(String(i + 1).padStart(2, " "), 22, y);
      ctx.fillStyle = l.color;
      const part = l.text.slice(0, n);
      ctx.fillText(part, 64, y);
      cursorX = 64 + ctx.measureText(part).width + 2;
      cursorY = y;
      left -= l.text.length + 6; // small pause after each line
      y += 34;
    }
    if (blink) {
      ctx.fillStyle = opts.accent;
      ctx.fillRect(cursorX, cursorY - 20, 11, 24);
    }
    tex.needsUpdate = true;
  };

  return {
    texture: tex,
    tick: (t: number) => {
      const loop = total + cps * 2.5; // hold the finished screen briefly
      const shown = Math.floor((t * cps) % loop);
      const blink = Math.floor(t * 2) % 2 === 0;
      const key = shown * 2 + (blink ? 1 : 0);
      if (key !== last) {
        last = key;
        draw(shown, blink);
      }
    },
  };
};
