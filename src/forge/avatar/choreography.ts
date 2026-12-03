import type { PoseName } from "./poses";

/**
 * Web-swinging between sections.
 *
 * Scrolling doesn't drag the character along a line. It *commits* him to a move
 * (see `Driver`), which then plays through as one continuous action: crouch, fire a
 * web, pendulum across, let go, flip, catch. Faster scrolling plays it faster.
 *
 * The timeline `T` is continuous:
 *   0 standing (hero) → 1 hanging (about) → 2 perched (studio) → 3 zipped away
 */

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** progress of `v` inside the window [a, b], smoothstepped */
export const win = (v: number, a: number, b: number) => {
  const x = clamp((v - a) / (b - a), 0, 1);
  return x * x * (3 - 2 * x);
};

type Key = readonly [t: number, ...v: number[]];

/** Non-uniform Catmull-Rom through keyframes, so paths have no corners or stops. */
const curve = (keys: Key[], u: number, axis: number) => {
  const n = keys.length;
  if (u <= keys[0][0]) return keys[0][axis];
  if (u >= keys[n - 1][0]) return keys[n - 1][axis];
  let i = 0;
  while (u > keys[i + 1][0]) i++;
  const slope = (j: number) => {
    if (j <= 0 || j >= n - 1) return 0; // start and finish at rest
    return (keys[j + 1][axis] - keys[j - 1][axis]) / (keys[j + 1][0] - keys[j - 1][0]);
  };
  const h = keys[i + 1][0] - keys[i][0];
  const s = (u - keys[i][0]) / h;
  const s2 = s * s;
  const s3 = s2 * s;
  return (
    (2 * s3 - 3 * s2 + 1) * keys[i][axis] +
    (s3 - 2 * s2 + s) * h * slope(i) +
    (-2 * s3 + 3 * s2) * keys[i + 1][axis] +
    (s3 - s2) * h * slope(i + 1)
  );
};

type PoseKey = readonly [t: number, pose: PoseName];
const poseAt = (keys: PoseKey[], u: number): [PoseName, PoseName, number] => {
  if (u <= keys[0][0]) return [keys[0][1], keys[0][1], 0];
  for (let i = 0; i < keys.length - 1; i++) {
    if (u <= keys[i + 1][0]) return [keys[i][1], keys[i + 1][1], win(u, keys[i][0], keys[i + 1][0])];
  }
  const last = keys[keys.length - 1][1];
  return [last, last, 0];
};

export type Spot = {
  x: number;
  y: number;
  s: number;
  /** crawls along a line here instead of hanging */
  crawl?: boolean;
};
export type Layout = { hero: Spot; hang: Spot; perch: Spot; fit: number };

export type Rope = {
  anchor: [number, number, number];
  /** 0 → in the hand, 1 → stuck to the anchor */
  reach: number;
  /** 0 → held taut, 1 → let go and whipping away */
  loose: number;
  alpha: number;
};

export type Frame = {
  x: number;
  y: number;
  z: number;
  s: number;
  /** authored body roll; keeps turning the same way through both flips */
  roll: number;
  /** how much the body lines up with the web it is hanging from */
  ride: number;
  pose: [PoseName, PoseName, number];
  /** swing web, fired from the right hand */
  right: Rope;
  /** strand he hangs from, held in the left hand */
  left: Rope;
  /** how firmly the right arm points along its web */
  aim: number;
  /** same for the left arm */
  aimL?: number;
};

const rope = (): Rope => ({ anchor: [0, 6, 0], reach: 0, loose: 0, alpha: 0 });

const HERO_TO_HANG: PoseKey[] = [
  [0, "stand"],
  [0.11, "squat"],
  [0.23, "leap"],
  [0.34, "leap"],
  [0.48, "swing"],
  [0.64, "swing"],
  [0.75, "tuck"],
  [0.85, "tuck"],
  [0.97, "hang"],
];
const HANG_TO_PERCH: PoseKey[] = [
  [0, "hang"],
  [0.13, "tuck"],
  [0.23, "tuck"],
  [0.35, "leap"],
  [0.48, "swing"],
  [0.64, "swing"],
  [0.76, "fall"],
  [0.83, "fall"],
  [0.9, "land"],
  [0.94, "land"],
  [1, "perch"],
];

const swingOver = (u: number, l: Layout): Frame => {
  const { hero: a, hang: b, fit: f } = l;
  const path: Key[] = [
    [0, a.x, a.y, 0],
    [0.11, a.x + 0.04, a.y - 0.26, 0],
    [0.22, a.x + 0.1, a.y + 0.12, 0],
    [0.34, a.x + 0.5, a.y + 0.3, -1.7],
    [0.5, 0.2 * f, -0.4, -3.1], // bottom of the arc, out over the city
    [0.66, -1.5 * f, 0.1, -2.3],
    [0.76, -1.85 * f, 0.75, -1.3], // lets go, floats at the top
    [0.9, b.x - 0.05, b.y - 0.22, 0], // the strand stretches as it catches him
    [1, b.x, b.y, 0],
  ];
  const right = rope();
  right.anchor = [-0.2 * f, 5.4, -2.6];
  right.reach = win(u, 0.09, 0.2);
  right.loose = win(u, 0.67, 0.86);
  right.alpha = win(u, 0.08, 0.1) * (1 - win(u, 0.74, 0.86));
  const left = rope();
  left.anchor = [b.x, 5.2, 0];
  left.reach = win(u, 0.78, 0.87);
  left.alpha = win(u, 0.77, 0.79);
  return {
    x: curve(path, u, 1),
    y: curve(path, u, 2),
    z: curve(path, u, 3),
    s: lerp(a.s, b.s, win(u, 0.18, 0.48)),
    roll: -Math.PI * win(u, 0.64, 0.93),
    ride: win(u, 0.22, 0.36) * (1 - win(u, 0.64, 0.76)),
    pose: poseAt(HERO_TO_HANG, u),
    right,
    left,
    aim: win(u, 0.06, 0.15) * (1 - win(u, 0.67, 0.74)),
  };
};

const swingDown = (u: number, l: Layout): Frame => {
  const { hang: a, perch: b, fit: f } = l;
  const path: Key[] = [
    [0, a.x, a.y, 0],
    [0.09, a.x, a.y + 0.12, 0], // pulls up on the strand
    [0.22, a.x + 0.1, a.y + 0.1, -0.6],
    [0.36, -0.95 * f, -0.4, -2.5],
    [0.5, 1.15 * f, 0.2, -3], // far end of the pendulum
    [0.64, -0.6 * f, -0.2, -2.2],
    [0.76, -1.42 * f, b.y + 0.3, -0.9], // releases on the way back up
    [0.9, b.x, b.y, 0],
    [1, b.x, b.y, 0],
  ];
  const right = rope();
  right.anchor = [-0.1 * f, 5.4, -2.6];
  right.reach = win(u, 0.18, 0.27);
  right.loose = win(u, 0.72, 0.88);
  right.alpha = win(u, 0.17, 0.19) * (1 - win(u, 0.78, 0.88));
  const left = rope();
  left.anchor = [a.x, 5.2, 0];
  left.reach = 1;
  left.loose = win(u, 0.08, 0.24);
  left.alpha = 1 - win(u, 0.13, 0.24);
  return {
    x: curve(path, u, 1),
    y: curve(path, u, 2),
    z: curve(path, u, 3),
    s: lerp(a.s, b.s, win(u, 0.3, 0.8)),
    roll: -Math.PI - Math.PI * win(u, 0.06, 0.3),
    ride: win(u, 0.24, 0.36) * (1 - win(u, 0.7, 0.8)),
    pose: poseAt(HANG_TO_PERCH, u),
    right,
    left,
    aim: win(u, 0.16, 0.25) * (1 - win(u, 0.72, 0.79)),
  };
};

/** Straight up and out on a web. Played backwards it's also how he arrives. */
export const zipAway = (u: number, from: Spot, base: "stand" | "perch", roll: number): Frame => {
  const dip = win(u, 0, 0.16) * (1 - win(u, 0.16, 0.3));
  const pull = clamp((u - 0.22) / 0.78, 0, 1);
  const right = rope();
  right.anchor = [from.x - 0.1, from.y + 12, -0.4];
  right.reach = win(u, 0.06, 0.2);
  right.alpha = win(u, 0.05, 0.08);
  return {
    x: from.x,
    y: from.y - dip * 0.22 + pull * pull * 6.5,
    z: 0,
    s: from.s,
    roll,
    ride: 0,
    pose: poseAt(
      [
        [0, base],
        [0.15, base === "stand" ? "squat" : "land"],
        [0.3, "zip"],
      ],
      u
    ),
    right,
    left: rope(),
    aim: win(u, 0.03, 0.14),
  };
};

/** `T` in 0..3, see the top of the file. */
export const frameAt = (T: number, l: Layout): Frame => {
  if (T <= 1) return swingOver(clamp(T, 0, 1), l);
  if (T <= 2) return swingDown(T - 1, l);
  return zipAway(clamp(T - 2, 0, 1), l.perch, "perch", -Math.PI * 2);
};

// ---------------- companion: the rest of the page ----------------

/** Even stops hang upside down, odd ones dangle upright, so every hop is half a turn. */
const spotPose = (i: number, spot: Spot): PoseName => (spot.crawl ? "crawlA" : i % 2 ? "dangle" : "hang");
const spotRoll = (i: number) => -Math.PI * (i + 1);
const TOP = 3.4;

const hop = (u: number, i: number, a: Spot, b: Spot): Frame => {
  const dir = Math.sign(b.x - a.x) || 1;
  const mid = (a.x + b.x) / 2;
  const low = Math.min(a.y, b.y);
  const path: Key[] = [
    [0, a.x, a.y],
    [0.1, a.x - dir * 0.06, a.y + 0.1],
    [0.26, a.x + dir * 0.12, a.y - 0.1],
    [0.48, mid, low - 0.75],
    [0.68, b.x - dir * 0.3, b.y - 0.1],
    [0.78, b.x + dir * 0.02, b.y + 0.22],
    [0.91, b.x, b.y - 0.14],
    [1, b.x, b.y],
  ];
  const right = rope();
  right.anchor = [mid, TOP + 0.8, 0];
  right.reach = win(u, 0.16, 0.26);
  right.loose = win(u, 0.66, 0.82);
  right.alpha = win(u, 0.15, 0.18) * (1 - win(u, 0.72, 0.82));
  const left = rope();
  const second = u > 0.5;
  left.anchor = [second ? b.x : a.x, TOP, 0];
  left.reach = second ? win(u, 0.76, 0.85) : 1;
  left.loose = second ? 0 : win(u, 0.1, 0.24);
  left.alpha = second ? win(u, 0.75, 0.78) : 1 - win(u, 0.14, 0.24);
  if (second ? b.crawl : a.crawl) left.alpha = 0; // holding the line, not a web
  const upright = i % 2 === 1; // leaving a dangle: the half turn comes at the end
  const turn = upright ? win(u, 0.64, 0.92) : win(u, 0.06, 0.28);
  return {
    x: curve(path, u, 1),
    y: curve(path, u, 2),
    z: 0,
    s: lerp(a.s, b.s, win(u, 0.2, 0.8)),
    roll: lerp(spotRoll(i), spotRoll(i + 1), turn),
    ride: win(u, 0.24, 0.36) * (1 - win(u, 0.62, 0.74)),
    pose: poseAt(
      [
        [0, spotPose(i, a)],
        [0.14, "tuck"],
        [0.3, "leap"],
        [0.44, "swing"],
        [0.62, "swing"],
        [0.73, "tuck"],
        [0.82, "tuck"],
        [0.95, spotPose(i + 1, b)],
      ],
      u
    ),
    right,
    left,
    aim: win(u, 0.14, 0.24) * (1 - win(u, 0.66, 0.73)),
    aimL: second ? (upright || b.crawl ? 0 : win(u, 0.78, 0.9)) : upright && !a.crawl ? 1 - win(u, 0.06, 0.14) : 0,
  };
};

/** `K` 0 → above the screen, 1 → first stop, 2 → second stop, ... */
export const companionAt = (K: number, spots: Spot[]): Frame => {
  const i = Math.floor(K) - 1;
  if (i < 0) {
    // drops in head first and bounces on the strand
    const b = spots[0];
    const drop = clamp(K, 0, 1);
    const left = rope();
    left.anchor = [b.x, TOP + 4, 0];
    left.reach = 1;
    left.alpha = 1;
    const bounce = Math.sin(clamp((drop - 0.62) / 0.38, 0, 1) * Math.PI) * -0.16;
    return {
      x: b.x,
      y: b.y + 3.2 * Math.pow(1 - win(drop, 0, 0.75), 1.5) + bounce,
      z: 0,
      s: b.s,
      roll: spotRoll(0),
      ride: 0,
      pose: ["hang", "hang", 0],
      right: rope(),
      left,
      aim: 0,
    };
  }
  if (i >= spots.length - 1) return hop(1, spots.length - 2, spots[spots.length - 2], spots[spots.length - 1]);
  return hop(K - 1 - i, i, spots[i], spots[i + 1]);
};

/**
 * Decides where he should be from how far the page has scrolled, and moves the
 * timeline there at a speed set by the scroll. Because goals are whole moves, he
 * never freezes half-way through a swing when scrolling stops.
 */
export class Driver {
  T = 0;
  private speed = 0;
  private on: boolean[];
  private mark: number[];

  constructor(private gates: { up: number; down: number }[]) {
    this.on = gates.map(() => false);
    this.mark = gates.map(() => 0);
  }

  get size() {
    return this.gates.length;
  }

  /** furthest the scroll has gone against the current decision */
  private latch(i: number, raw: number) {
    const { up, down } = this.gates[i];
    const back = 0.06; // ignore jitter; only a real change of direction counts
    if (this.on[i]) {
      this.mark[i] = Math.max(this.mark[i], raw);
      if (raw <= 0.001 || (raw < down && raw < this.mark[i] - back)) {
        this.on[i] = false;
        this.mark[i] = raw;
      }
    } else {
      this.mark[i] = Math.min(this.mark[i], raw);
      if (raw >= 0.999 || (raw > up && raw > this.mark[i] + back)) {
        this.on[i] = true;
        this.mark[i] = raw;
      }
    }
  }

  /** @param snap jump straight to the goal (off screen, or reduced motion) */
  update(raws: number[], scrollSpeed: number, dt: number, snap: boolean) {
    raws.forEach((r, i) => this.latch(i, r));
    let stage = 0;
    while (stage < this.on.length && this.on[stage]) stage++;
    // coil up a little as the scroll approaches the next jump
    const coil = stage < raws.length ? clamp(raws[stage] / this.gates[stage].up, 0, 1) * 0.07 : 0;
    const goal = stage + coil;

    if (snap) {
      this.T = goal;
      this.speed = 0;
      return this.T;
    }
    const dist = goal - this.T;
    const cap = 0.58 + Math.min(0.8, Math.abs(scrollSpeed) * 0.25) + Math.max(0, Math.abs(dist) - 1) * 0.9;
    const want = Math.sign(dist) * Math.min(cap, Math.abs(dist) * 6);
    this.speed += (want - this.speed) * (1 - Math.exp(-dt * 7));
    const step = this.speed * dt;
    if (Math.abs(step) >= Math.abs(dist) && step * dist >= 0) {
      this.T = goal;
      this.speed = 0;
    } else {
      this.T += step;
    }
    return this.T;
  }
}

/** Damped spring, stable for the frame times we clamp to. */
export class Spring {
  v = 0;
  x = 0;
  constructor(private stiffness: number, private damping: number) {}
  step(target: number, dt: number) {
    for (let i = 0; i < 2; i++) {
      const h = dt / 2;
      this.v += ((target - this.x) * this.stiffness - this.v * this.damping) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}
