import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame, useThree } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { avatarPoke, avatarScreen, avatarState, heroLayout, markSceneReady, pointer, POKE_KINDS } from "../store";
import { bakePoses, type PoseName } from "./poses";
import { clamp, companionAt, Driver, frameAt, lerp, Spring, win, zipAway, type Layout, type Rope, type Spot } from "./choreography";
import { makeCodePanel } from "./codePanel";
import { modelUrl, type Palette } from "./model";

/** Model-space height the body pivots around (roughly the navel) and the top of the head. */
const PIVOT = 5.2;
const HEAD_TOP = 9.65;

/** World height of the viewport at z = 0, so things can scroll 1:1 with the page. */
const VIEW_H = 2 * Math.tan(THREE.MathUtils.degToRad(14)) * 8.5;
const LEDGE_TOP = -0.95;
const ROPE_POINTS = 28;

/** Strip of quads facing the camera; vertices are rewritten in place while a web is out. */
const makeRibbon = () => {
  const geo = new THREE.BufferGeometry();
  const pos = new THREE.BufferAttribute(new Float32Array(ROPE_POINTS * 2 * 3), 3);
  pos.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute("position", pos);
  const index: number[] = [];
  for (let i = 0; i < ROPE_POINTS - 1; i++) {
    const k = i * 2;
    index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
  }
  geo.setIndex(index);
  return geo;
};

/** Reaction envelope: quick attack, hold, soft release. */
const REACT_DUR = 2.4;
const envelope = (rt: number) => {
  if (rt < 0 || rt > REACT_DUR) return 0;
  if (rt < 0.16) return win(rt, 0, 0.16);
  if (rt > REACT_DUR - 0.5) return win(REACT_DUR - rt, 0, 0.5);
  return 1;
};
const FLIP_DUR = 0.95;
const REDUCED = window.matchMedia("(prefers-reduced-motion: reduce)");

/** Comic-book saturation: the scanned-fabric albedo is muted under neutral light. */
const punchUp = (shader: THREE.WebGLProgramParametersWithUniforms) => {
  shader.fragmentShader = shader.fragmentShader.replace(
    "#include <map_fragment>",
    `#include <map_fragment>
    float spLuma = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
    diffuseColor.rgb = max(mix(vec3(spLuma), diffuseColor.rgb, 1.3), 0.0) * 1.35;`
  );
};

/** Struck when nobody has clicked for a while; each resting place has its own set. */
const IDLE_AFTER = 5;
const SIG_GAP = 1.8;
type Signature = { pose?: PoseName; dur: number; move?: "poster" | "flip" | "spin" };
const HERO_SIGS: Signature[] = [
  { pose: "strike", dur: 2.6 },
  { pose: "poster", dur: 3.6, move: "poster" },
  { pose: "heroic", dur: 2.8 },
  { dur: FLIP_DUR, move: "flip" },
  { pose: "ready", dur: 2.6 },
  { pose: "wave", dur: 2.4 },
];
const WEB_SIGS: Signature[] = [
  { pose: "wave", dur: 2.4 },
  { dur: 1.5, move: "spin" },
  { pose: "thwip", dur: 2.2 },
  { pose: "sense", dur: 2.2 },
];
const PERCH_SIGS: Signature[] = [
  { pose: "thwip", dur: 2.4 },
  { pose: "sense", dur: 2.2 },
  { pose: "wave", dur: 2.4 },
];
/** away from the hero only the free arm and head act; the rest keeps hold of the web or ledge */
const FREE_BONE = /^(neck|head)$|^(shoulder|upperArm|foreArm|hand|index|middle|ring|pinky|thumb)\d?R$/;

/** Companion stops: x as a fraction of the half-width, y in world units, scale. */
const STOPS_DESKTOP: [number, number, number][] = [
  [0.82, 1.5, 0.15],
  [-0.93, 1.1, 0.125],
  [0.8, 0.9, 0.19],
  [-0.8, 2.1, 0.17], // crawls along a web across the projects
  [0.91, 0.7, 0.13],
  [0.9, 1.25, 0.16],
];
const CRAWL_STOP = 3;
/** height of the line he crawls on */
const CRAWL_Y = 1.84;
const STOPS_MOBILE: [number, number, number][] = Array.from({ length: 8 }, (_, i) => [
  i % 2 ? 0.45 : 0.86,
  i % 2 ? 1.95 : 1.8,
  0.066,
]);

const CODE_LINES = [
  { text: "const agent = new Agent({ model, tools });", color: "#ff8b95" },
  { text: "for await (const step of agent.plan(task)) {", color: "#f3f4ff" },
  { text: "  const patch = await step.write();", color: "#7db4ff" },
  { text: "  const run = await sandbox.test(patch);", color: "#7db4ff" },
  { text: "  if (!run.ok) await step.repair(run.log);", color: "#ff8b95" },
  { text: "}", color: "#f3f4ff" },
  { text: "await git.commit(patch, 'fix: users api');", color: "#86efac" },
];
const TERM_LINES = [
  { text: "$ agent run --task fix-tests", color: "#f3f4ff" },
  { text: "> plan      3 steps", color: "#a3acc8" },
  { text: "> patch     src/api/users.ts", color: "#7db4ff" },
  { text: "> test      42 passed", color: "#86efac" },
  { text: "> review    ship it", color: "#86efac" },
];

type Ribbon = THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;

export const SpiderMan = ({ palette, dark, lite = false }: { palette: Palette; dark: boolean; lite?: boolean }) => {
  const root = useRef<THREE.Group>(null);
  const flip = useRef<THREE.Group>(null);
  const webR = useRef<Ribbon>(null);
  const webL = useRef<Ribbon>(null);
  const line = useRef<THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>>(null);
  const ribbons = useMemo(() => [makeRibbon(), makeRibbon()], []);
  useEffect(() => () => ribbons.forEach((r) => r.dispose()), [ribbons]);
  const station = useRef<THREE.Group>(null);
  const ledge = useRef<THREE.Group>(null);
  const panels = useRef<THREE.Group>(null);

  const { gl, scene: world, camera } = useThree();
  // meshopt-compressed, no draco
  const { scene } = useGLTF(modelUrl(lite), false, true);

  const rig = useMemo(() => {
    const bones = new Map<string, THREE.Bone>();
    let mask: THREE.SkinnedMesh | undefined;
    scene.traverse((o) => {
      if ((o as THREE.Bone).isBone) bones.set(o.name, o as THREE.Bone);
      const m = o as THREE.SkinnedMesh;
      if (!m.isSkinnedMesh) return;
      m.frustumCulled = false; // bounds are for the rest pose
      const mat = m.material as THREE.MeshStandardMaterial;
      if (m.name === "Frame") mask = m;
      if (m.name === "Suit") {
        const aniso = Math.min(8, gl.capabilities.getMaxAnisotropy());
        mat.onBeforeCompile = punchUp;
        [mat.map, mat.normalMap].forEach((t) => t && (t.anisotropy = aniso));
      }
      if (m.name === "Lense") {
        mat.emissive.set("#ffffff");
        mat.emissiveMap = mat.map;
      }
    });
    return { bones, mask, poses: bakePoses(bones) };
  }, [scene, gl]);

  // soft studio reflections, generated locally (no HDR download)
  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const room = new RoomEnvironment();
    const target = pmrem.fromScene(room, 0.04);
    world.environment = target.texture;
    return () => {
      world.environment = null;
      target.dispose();
      pmrem.dispose();
      room.dispose();
    };
  }, [gl, world]);

  useEffect(() => {
    world.environmentIntensity = dark ? 0.35 : 0.65;
    const lens = scene.getObjectByName("Lense") as THREE.Mesh | undefined;
    if (lens) (lens.material as THREE.MeshStandardMaterial).emissiveIntensity = dark ? 0.55 : 0.35;
  }, [dark, scene, world]);

  // compile shaders up front, then release the loader after a real frame
  useEffect(() => {
    gl.compile(world, camera);
    let raf = requestAnimationFrame(() => {
      raf = requestAnimationFrame(markSceneReady);
    });
    return () => cancelAnimationFrame(raf);
  }, [gl, world, camera]);

  const mats = useMemo(
    () => ({
      stone: new THREE.MeshStandardMaterial({ color: palette.stone, roughness: 1, envMapIntensity: 0.2 }),
      trim: new THREE.MeshStandardMaterial({ color: palette.stoneTrim, roughness: 1, envMapIntensity: 0.2 }),
      web: new THREE.MeshBasicMaterial({ color: palette.web, transparent: true, opacity: 0.85 }),
    }),
    [palette]
  );
  useEffect(() => () => Object.values(mats).forEach((m) => m.dispose()), [mats]);

  const code = useMemo(
    () => ({
      editor: makeCodePanel(CODE_LINES, { title: "agent.ts", accent: "#f0283c", cps: 30 }),
      term: makeCodePanel(TERM_LINES, { title: "zsh: agent", accent: "#3f8cff", cps: 22 }),
    }),
    []
  );

  // animation state kept outside React
  const anim = useRef({
    enter: 0,
    pokeId: avatarPoke.id,
    kind: -1,
    pokeAt: -10,
    squint: 0,
    open: 0,
    nextBlink: 3,
    blink: 0,
    lookX: 0,
    lookY: 0,
    lastFrame: 0,
    sig: null as Signature | null,
    sigAt: 0,
    sigW: 0,
    sigNext: 0,
    restSince: 0,
    place: "",
    workX: 0,
    crawlDir: 1,
    stride: 0,
    crawlLift: 0,
    strideSpeed: 0,
    sigIndex: 0,
    stationIn: 1,
    solo: false,
    gyPrev: 0,
    scrollY: -1,
    scrollSpeed: 0,
    vx: 0,
    vy: 0,
    yaw: 0,
    driver: null as Driver | null,
    driverDesktop: false,
    swayX: new Spring(24, 2.6),
    bob: new Spring(60, 6),
    trailX: new Spring(90, 8),
    trailY: new Spring(90, 8),
    thump: new Spring(160, 9),
    landed: false,
    rope: new Float32Array(ROPE_POINTS * 3),
    anchor: new THREE.Vector3(),
    hand: new THREE.Vector3(),
    tip: new THREE.Vector3(),
    dirA: new THREE.Vector3(),
    dirB: new THREE.Vector3(),
    qa: new THREE.Quaternion(),
    qb: new THREE.Quaternion(),
    headPos: new THREE.Vector3(),
    probe: new THREE.Vector3(),
    ndc: new THREE.Vector3(),
    q: new THREE.Quaternion(),
    e: new THREE.Euler(),
  });

  useFrame((state, delta) => {
    const g = root.current;
    const f = flip.current;
    if (!g || !f) return;
    const t = state.clock.elapsedTime;
    const a = anim.current;
    const dt = Math.min(delta, 0.05);
    const desktop = state.size.width > 1024;
    const k = 1 - Math.pow(0.0015, dt); // frame-rate independent smoothing
    const { bones, poses, mask } = rig;

    // ---------- click reactions ----------
    if (avatarPoke.id !== a.pokeId) {
      a.pokeId = avatarPoke.id;
      a.kind = avatarPoke.kind;
      a.pokeAt = t;
    }
    const rt = t - a.pokeAt;
    const kind = a.kind >= 0 ? POKE_KINDS[a.kind] : null;
    const { about, exit, intro } = avatarState;

    // ---------- where the scroll wants him ----------
    const now = performance.now();
    // the canvas idles while he is off screen; don't replay a swing on the way back
    const resumed = a.lastFrame > 0 && now - a.lastFrame > 400;
    a.lastFrame = now;
    const scrolled = a.scrollY < 0 || resumed ? 0 : (window.scrollY - a.scrollY) / state.size.height / Math.max(dt, 0.001);
    a.scrollY = window.scrollY;
    a.scrollSpeed += (clamp(scrolled, -6, 6) - a.scrollSpeed) * (1 - Math.exp(-dt * 9));
    let fresh = false;
    if (!a.driver || a.driverDesktop !== desktop || a.driver.size !== avatarState.stops.length + (desktop ? 4 : 2)) {
      const later = avatarState.stops.map(() => ({ up: 0.4, down: 0.6 }));
      a.driver = new Driver(
        desktop
          ? [
              { up: 0.22, down: 0.72 },
              { up: 0.12, down: 0.6 },
              { up: 0.07, down: 0.6 },
              { up: 0.95, down: 0.9 },
              ...later,
            ]
          : [{ up: 0.05, down: 0.6 }, { up: 0.9, down: 0.8 }, ...later]
      );
      a.driverDesktop = desktop;
      fresh = true;
    }
    const raws = desktop ? [about, avatarState.desk, exit, exit] : [exit, exit];
    raws.push(...avatarState.stops);
    const snap = fresh || resumed || REDUCED.matches || a.enter === 0;
    const T = a.driver.update(raws, a.scrollSpeed, dt, snap);
    /** studio progress, for the ledge and panels */
    const studio = desktop ? clamp(T - 1, 0, 1) : 0;
    /** how settled he is in each resting place */
    const atHero = 1 - win(T, 0.02, 0.12);
    const atHang = desktop ? win(T, 0.9, 1) * (1 - win(T, 1, 1.1)) : 0;
    /** companion timeline: 0 → still off screen, 1 → first stop, ... */
    const K = Math.max(0, T - (desktop ? 3 : 1));
    const solo = K > 0.0005;
    avatarState.companion = solo;
    const atSpot = K > 0.9 ? 1 - win(Math.abs(K - Math.round(K)), 0.07, 0.18) : 0;
    const atPerch = desktop ? win(T, 1.93, 2) * (1 - win(T, 2, 2.1)) : 0;

    // reactions need him at rest; fade them if he swings off mid-gesture
    const inHero = Math.max(atHero, atSpot);
    const e = envelope(rt) * inHero;
    const ex = (name: (typeof POKE_KINDS)[number]) => (kind === name ? e : 0);
    const thwip = ex("thwip");
    const sense = ex("sense");
    const squint = ex("squint");
    const wave = ex("wave");
    const flipping = kind === "flip" && rt < FLIP_DUR ? rt / FLIP_DUR : 0;
    
    // ---------- placement ----------
    // swings in on arrival; `enter` covers a model that finishes loading after the loader
    if (intro > 0) a.enter = Math.min(1, a.enter + dt / 1.5);

    // narrower desktops need him closer to the middle and smaller
    const aspect = state.size.width / state.size.height;
    const fit = desktop ? clamp(aspect / 1.6, 0.72, 1) : 1;
    let heroX = 0.7 * fit;
    let heroS = 0.57 * lerp(1, fit, 0.6);
    let heroY = 2.08 - (HEAD_TOP - PIVOT) * heroS;
    if (!desktop) {
      // fit head + chest into the space under the hero copy
      const H = state.size.height;
      const ppu = H / VIEW_H; // px per world unit at z=0
      const top = heroLayout.textBottom > 0 ? Math.min(heroLayout.textBottom + 14, H * 0.8) : H * 0.55;
      heroX = 0;
      heroS = clamp((H - top) / ppu / 3.6, 0.3, 0.62);
      heroY = 0.5 - (top - H / 2) / ppu - (HEAD_TOP - PIVOT) * heroS;
    }
    const perchS = 0.46 * fit;
    const layout: Layout = {
      fit,
      hero: { x: heroX, y: heroY, s: heroS },
      hang: { x: -1.85 * fit, y: 0.5, s: 0.43 * fit },
      // y is for the settled crouch; deeper poses are grounded below
      perch: { x: -1.58 * fit, y: LEDGE_TOP + (PIVOT - poses.perch.ankleY + 0.37) * perchS, s: perchS },
    };
    const halfW = (VIEW_H / 2) * aspect;
    const spots: Spot[] = (desktop ? STOPS_DESKTOP : STOPS_MOBILE).map(([x, y, sc]) => ({
      x: x * halfW,
      y,
      s: sc * (desktop ? lerp(1, fit, 0.5) : 1),
    }));
    // across the projects he crawls at the pace of the sideways scroll
    const crawlSpot = desktop ? spots[CRAWL_STOP] : null;
    /** 1 while he is down on the line */
    const crawlW = crawlSpot ? win(K, CRAWL_STOP + 0.8, CRAWL_STOP + 0.97) * (1 - win(K, CRAWL_STOP + 1.04, CRAWL_STOP + 1.16)) : 0;
    if (crawlSpot) {
      const prev = a.workX;
      a.workX += (avatarState.work - a.workX) * (1 - Math.exp(-dt * (snap ? 60 : 5)));
      const moved = snap ? 0 : (a.workX - prev) * 1.56 * halfW;
      a.strideSpeed += (Math.abs(moved) / Math.max(dt, 0.001) - a.strideSpeed) * (1 - Math.exp(-dt * 8));
      if (Math.abs(moved) > 0.0006) a.crawlDir = Math.sign(moved);
      a.stride += (Math.abs(moved) / crawlSpot.s) * 0.95;
      crawlSpot.x = lerp(-0.78, 0.78, a.workX) * halfW;
      crawlSpot.crawl = true;
    }
    const entering = a.enter < 1 && T < 0.1;
    const fr = solo
      ? companionAt(K, spots)
      : entering
      ? zipAway(1 - a.enter, layout.hero, "stand", 0)
      : desktop
        ? frameAt(T, layout)
        : zipAway(T, layout.hero, "stand", 0);

    // feet stay planted on the ledge while the knees give
    let groundY = 0;
    if (studio > 0.8 && T < 2.3) {
      const [pa, pb, w] = fr.pose;
      const ankle = lerp(poses[pa].ankleY, poses[pb].ankleY, w);
      groundY = (poses.perch.ankleY - ankle) * fr.s * win(studio, 0.83, 0.9) * (1 - win(T, 2.14, 2.24));
    }
    const pageY = solo ? 0 : exit * VIEW_H;

    // ---------- signature poses ----------
    const place = atHero > 0.99 && a.enter >= 1 ? "hero" : atHang > 0.98 ? "hang" : atPerch > 0.98 ? "perch" : atSpot > 0.98 ? "spot" : "";
    if (place !== a.place) {
      a.place = place;
      a.restSince = t;
    }
    const quiet = Math.min(t - a.restSince, (now - avatarPoke.lastInput) / 1000);
    let sigTo = 0;
    if (a.sig) {
      const live = t - a.sigAt < a.sig.dur && quiet > IDLE_AFTER - 0.5;
      sigTo = live ? 1 : 0;
      if (!live && a.sigW < 0.01) {
        a.sig = null;
        a.sigNext = t + SIG_GAP;
      }
    } else if (place && quiet > IDLE_AFTER && t > a.sigNext && !REDUCED.matches) {
      const set = place === "hero" ? HERO_SIGS : place === "perch" || crawlW > 0.5 ? PERCH_SIGS : WEB_SIGS;
      a.sig = set[a.sigIndex++ % set.length];
      a.sigAt = t;
      sigTo = 1;
    }
    a.sigW += (sigTo - a.sigW) * (1 - Math.exp(-dt * (sigTo ? 7 : 5)));
    if (!sigTo && a.sigW < 0.005) a.sigW = 0;
    const sigPose = a.sig?.pose;
    const sigHero = atHero > 0.5;
    const posterW = a.sig?.move === "poster" && sigHero ? a.sigW : 0;
    const sigT = a.sig ? clamp((t - a.sigAt) / a.sig.dur, 0, 1) : 0;
    const sigFlip = a.sig?.move === "flip" && sigHero ? sigT : 0;
    const spin = a.sig?.move === "spin" ? win(sigT, 0, 1) : 0;
    if (posterW > 0) {
      // up on two webs, off the ground
      fr.y += posterW * (0.3 + Math.sin(t * 1.7) * 0.05);
      fr.z -= posterW * 2.4;
      fr.right = { anchor: [fr.x - 1.7, 5.6, -1.6], reach: win(posterW, 0.1, 0.6), loose: 0, alpha: win(posterW, 0.08, 0.3) };
      fr.left = { anchor: [fr.x + 1.7, 5.6, -1.6], reach: win(posterW, 0.2, 0.7), loose: 0, alpha: win(posterW, 0.08, 0.3) };
    }
    if (sigPose === "ready" && sigHero) fr.y -= a.sigW * 0.22;

    // follow-through: the body keeps some of the scroll's momentum while it rests
    const sway = a.swayX.step(clamp(a.scrollSpeed * 0.1, -0.26, 0.26), dt);
    const bob = a.bob.step(clamp(a.scrollSpeed * 0.07, -0.16, 0.16), dt);
    const hangW = Math.max(atHang, atSpot * (1 - crawlW));
    const pend = (sway + Math.sin(t * 1.15) * 0.035) * hangW;

    const gx = fr.x + Math.sin(pend) * 5.6 * fr.s;
    const gy = fr.y + groundY + pageY + (bob + Math.sin(t * 0.9) * 0.03) * hangW * (fr.s / 0.43);
    // off-screen teleport between the big scene and the companion
    const swapped = solo !== a.solo;
    a.solo = solo;
    if (swapped) a.vx = a.vy = 0;
    if (!snap && !swapped && a.enter > 0 && dt > 0) {
      const kv = 1 - Math.exp(-dt * 12);
      a.vx += (clamp((gx - g.position.x) / dt, -9, 9) - a.vx) * kv;
      a.vy += (clamp((gy - pageY - a.gyPrev) / dt, -9, 9) - a.vy) * kv;
    }
    a.gyPrev = gy - pageY;
    g.position.set(gx, gy, fr.z);
    g.scale.setScalar(fr.s);
    const s = fr.s;

    // hanging from a web, the body lines up with it
    const ropeRoll = -Math.atan2(fr.right.anchor[0] - gx, fr.right.anchor[1] - (gy - pageY));
    const roll = fr.roll + ropeRoll * fr.ride + pend;
    const inverted = (1 - Math.cos(roll)) / 2;

    // turn into the direction of travel, settle back toward the copy
    const rest = solo ? lerp(-0.4 * Math.sign(fr.x), a.crawlDir * lerp(1.15, 1.42, clamp(a.strideSpeed * 1.5, 0, 1)), crawlW) : desktop ? lerp(lerp(-0.22, 0.42, win(T, 0.75, 1)), 0.42, win(T, 1.8, 2)) : 0;
    const restW = Math.max(atHero, atHang, atPerch, atSpot);
    const heading = clamp(a.vx * 0.3 * (1 - crawlW), -0.95, 0.95) * (1 - restW);
    const yawTo = lerp(0, rest, desktop || solo ? Math.max(restW, 0.35) : 1) + heading + pointer.x * 0.1 * atHero;
    a.yaw += (yawTo - a.yaw) * (1 - Math.exp(-dt * 6));
    g.rotation.set(clamp(-a.vy * 0.03, -0.2, 0.2) * (1 - restW) * Math.cos(roll), a.yaw, roll);

    const flipNow = flipping || sigFlip;
    const flipEase = win(flipNow, 0.08, 0.95);
    const tuck = Math.sin(Math.PI * flipNow) * inHero;
    // side aerial, so the suit faces the viewer all the way round
    f.rotation.z = Math.PI * 2 * flipEase;
    f.rotation.y = spin * Math.PI * 2;
    const hop = kind !== "flip" && rt < 0.4 ? Math.sin((rt / 0.4) * Math.PI) * 0.15 * inHero : 0;
    f.position.y = Math.sin(flipEase * Math.PI) * 2.4 + hop;

    // ---------- skeleton: blend baked poses ----------
    const layers: [PoseName, number][] = [
      ["thwip", thwip],
      ["sense", sense],
      ["wave", wave],
      ["tuck", tuck],
      [sigPose ?? "stand", sigPose ? a.sigW : 0],
    ];
    bones.forEach((bone, name) => {
      bone.quaternion.copy(poses[fr.pose[0]].q.get(name)!);
      if (fr.pose[2] > 0) bone.quaternion.slerp(poses[fr.pose[1]].q.get(name)!, fr.pose[2]);
      if (!sigHero && !FREE_BONE.test(name)) return;
      for (const [pose, w] of layers) if (w > 0.001) bone.quaternion.slerp(poses[pose].q.get(name)!, w);
    });

    if (crawlW > 0.001) {
      // hand-over-hand: limbs swap sides with distance covered, the moving ones lift
      const swap = (1 - Math.cos(a.stride)) / 2;
      bones.forEach((bone, name) => {
        const mid = poses.crawlMid.q.get(name)!;
        if (swap < 0.5) a.qa.copy(poses.crawlA.q.get(name)!).slerp(mid, win(swap, 0, 0.5));
        else a.qa.copy(mid).slerp(poses.crawlB.q.get(name)!, win(swap, 0.5, 1));
        if (a.sigW < 0.01 || !FREE_BONE.test(name)) bone.quaternion.slerp(a.qa, crawlW);
      });
      const step = Math.sin(a.stride);
      const moving = clamp(a.strideSpeed * 3, 0, 1) * crawlW;
      const lift = (name: string, amount: number) =>
        bones.get(name)?.quaternion.premultiply(a.q.setFromEuler(a.e.set(-amount * moving, 0, 0)));
      lift("foreArmL", Math.max(0, step) * 0.3);
      lift("foreArmR", Math.max(0, -step) * 0.3);
      lift("thighR", Math.max(0, step) * 0.1);
      lift("thighL", Math.max(0, -step) * 0.1);
    }

    // ---------- procedural life on top ----------
    const add = (name: string, rx: number, ry: number, rz: number) =>
      bones.get(name)?.quaternion.multiply(a.q.setFromEuler(a.e.set(rx, ry, rz)));
    const breath = Math.sin(t * 1.6);
    add("spine", breath * 0.012, 0, 0);
    add("chest", -breath * 0.02, Math.sin(t * 0.5) * 0.025, 0);
    add("shoulderL", 0, 0, breath * 0.02);
    add("shoulderR", 0, 0, -breath * 0.02);
    add("upperArmL", Math.sin(t * 1.1) * 0.025, 0, 0);
    add("upperArmR", Math.sin(t * 1.1 + 1) * 0.025, 0, 0);
    if (wave > 0) add("foreArmR", 0, 0, Math.sin(rt * 9) * 0.28 * wave);
    if (sigPose === "wave") add("foreArmR", 0, 0, Math.sin(t * 8) * 0.28 * a.sigW);
    if (atPerch > 0.9) add("handR", Math.sin(t * 8) * 0.05, 0, 0);

    // loose limbs trail behind the motion and overshoot when it stops
    const cr = Math.cos(roll);
    const sr = Math.sin(roll);
    const airborne = 1 - restW;
    const dragX = a.trailX.step(clamp(-(a.vx * cr + a.vy * sr) * 0.14, -0.6, 0.6) * airborne, dt);
    const dragY = a.trailY.step(clamp((a.vy * cr - a.vx * sr) * 0.1, -0.45, 0.45) * airborne, dt);
    const pre = (name: string, rx: number, rz: number) =>
      bones.get(name)?.quaternion.premultiply(a.q.setFromEuler(a.e.set(rx, 0, rz)));
    pre("thighL", dragY, dragX);
    pre("thighR", dragY * 1.2, dragX * 1.15);
    pre("shinL", -dragY * 0.4, dragX * 0.4);
    pre("shinR", -dragY * 0.4, dragX * 0.4);
    pre("upperArmL", 0, dragX * 0.8);
    add("spine", -dragY * 0.15, 0, -dragX * 0.15);
    // scrolling past while he rests: lean with it
    const lean = bob * 0.5 * Math.max(atPerch, atHero * 0.5);
    add("chest", lean, 0, 0);
    if (hangW > 0) {
      pre("thighL", 0, -sway * 0.5 * hangW);
      pre("thighR", 0, -sway * 0.5 * hangW);
      add("chest", 0, 0, sway * 0.5 * hangW);
    }

    // look at the pointer (mirrored while upside down)
    const upside = Math.cos(roll);
    const free = lerp(0.3, lerp(0.45, 1, atHero), restW);
    const tx = THREE.MathUtils.clamp(pointer.x - a.ndc.x, -1.2, 1.2) * 0.62 * free * upside;
    const ty = THREE.MathUtils.clamp(pointer.y - a.ndc.y, -1.2, 1.2) * 0.36 * free * upside;
    a.lookX += (tx - a.lookX) * k;
    a.lookY += (ty - a.lookY) * k;
    const jitter = sense * Math.sin(t * 34) * 0.018;
    // counter-rotate part of the body turn so the mask keeps facing the viewer
    // (mid-swing he looks where he is going instead)
    const face = -a.yaw * upside * lerp(0.35, 1, restW) * (1 - crawlW * clamp(a.strideSpeed * 2, 0.35, 0.85));
    add("neck", -a.lookY * 0.4, a.lookX * 0.4 + face * 0.35, 0);
    add("head", -a.lookY * 0.6 + sense * 0.04, a.lookX * 0.6 + face * 0.45 + jitter, Math.sin(t * 0.8) * 0.02 + squint * 0.14);

    // ---------- mask lenses ----------
    if (t > a.nextBlink) {
      a.blink = 1;
      a.nextBlink = t + 2.5 + Math.random() * 4;
    }
    a.blink = Math.max(0, a.blink - dt * 5);
    const squintTo = Math.max(squint, Math.sin(a.blink * Math.PI) * 0.9, avatarState.hover * 0.35, thwip * 0.6, sigPose === "strike" || sigPose === "thwip" || sigPose === "ready" ? a.sigW * 0.55 : 0) * (1 - sense);
    const quick = 1 - Math.pow(0.00002, dt);
    a.squint += (squintTo - a.squint) * quick;
    a.open += (Math.max(sense, sigPose === "sense" ? a.sigW : 0) - a.open) * quick;
    const morph = mask?.morphTargetInfluences;
    const slot = mask?.morphTargetDictionary;
    if (morph && slot) {
      morph[slot.Squint] = a.squint;
      morph[slot.Open] = a.open;
    }

    g.updateWorldMatrix(true, true);
    if (crawlW > 0.001) {
      // rest the lowest hand or foot on the line
      let low = Infinity;
      for (const name of ["middle3L", "middle3R", "toeL", "toeR", "handL", "handR", "shinL", "shinR"]) {
        const b = bones.get(name);
        if (b) low = Math.min(low, b.getWorldPosition(a.probe).y);
      }
      const want = CRAWL_Y + 0.07 - low;
      a.crawlLift += (want - a.crawlLift) * (1 - Math.exp(-dt * 45));
      g.position.y += a.crawlLift * crawlW;
      g.updateWorldMatrix(true, true);
    }
    if (line.current) {
      const shown = crawlSpot ? win(K, CRAWL_STOP + 0.35, CRAWL_STOP + 0.8) * (1 - win(K, CRAWL_STOP + 1.15, CRAWL_STOP + 1.4)) : 0;
      line.current.visible = shown > 0.01;
      line.current.scale.set(halfW * 2.1 * shown, 1, 1); // shoots out from the left edge
      line.current.position.set(-halfW * 1.05 * (1 - shown), CRAWL_Y, -0.02);
      line.current.material.opacity = 0.55 * shown;
    }
    // ---------- right arm points along its web, then draw both webs ----------
    const palmR = bones.get("middle1R");
    const palmL = bones.get("middle1L");
    const aimArm = (upper: THREE.Bone | undefined, palm: THREE.Bone | undefined, r: Rope, weight: number) => {
      if (!upper || !palm || weight < 0.001) return;
      a.anchor.set(...r.anchor);
      upper.getWorldPosition(a.hand);
      palm.getWorldPosition(a.tip);
      a.dirA.copy(a.tip).sub(a.hand).normalize();
      a.dirB.copy(a.anchor).sub(a.hand).normalize();
      // world-space correction expressed in the shoulder's frame
      a.qa.setFromUnitVectors(a.dirA, a.dirB);
      a.qb.identity().slerp(a.qa, weight);
      upper.parent!.getWorldQuaternion(a.qa);
      a.q.copy(a.qa).invert().multiply(a.qb).multiply(a.qa);
      upper.quaternion.premultiply(a.q);
      upper.updateWorldMatrix(false, true);
    };
    aimArm(bones.get("upperArmR"), palmR, fr.right, Math.max(fr.aim, posterW * 0.8));
    aimArm(bones.get("upperArmL"), palmL, fr.left, Math.max(fr.aimL ?? 0, posterW * 0.8));
    const drawWeb = (line: Ribbon | null, r: Rope, palm: THREE.Bone | undefined, fromAbove: boolean) => {
      if (!line || !palm) return;
      line.visible = r.alpha > 0.01;
      if (!line.visible) return;
      palm.getWorldPosition(a.hand);
      a.anchor.set(...r.anchor);
      if (fromAbove) a.anchor.x += gx - fr.x; // keeps the strand plumb while he sways
      // let go: the loose end whips up toward the anchor
      if (r.loose > 0) a.hand.lerp(a.anchor, r.loose * 0.75);
      a.tip.copy(a.hand).lerp(a.anchor, r.reach);
      const wobble = (1 - r.reach) * 0.14 + r.loose * 0.3;
      for (let i = 0; i < ROPE_POINTS; i++) {
        const q = i / (ROPE_POINTS - 1);
        const w = Math.sin(q * Math.PI) * wobble;
        a.rope[i * 3] = lerp(a.hand.x, a.tip.x, q) + Math.sin(q * 13 - t * 22) * w;
        a.rope[i * 3 + 1] = lerp(a.hand.y, a.tip.y, q);
        a.rope[i * 3 + 2] = lerp(a.hand.z, a.tip.z, q) + Math.cos(q * 11 - t * 19) * w;
      }
      const pos = line.geometry.attributes.position as THREE.BufferAttribute;
      const half = (lite ? 0.011 : 0.013) * (solo ? 0.6 : 1);
      for (let i = 0; i < ROPE_POINTS; i++) {
        const p = Math.max(0, i - 1) * 3;
        const n = Math.min(ROPE_POINTS - 1, i + 1) * 3;
        const dx = a.rope[n] - a.rope[p];
        const dy = a.rope[n + 1] - a.rope[p + 1];
        const len = Math.hypot(dx, dy) || 1;
        const ox = (-dy / len) * half;
        const oy = (dx / len) * half;
        const j = i * 3;
        pos.setXYZ(i * 2, a.rope[j] + ox, a.rope[j + 1] + oy, a.rope[j + 2]);
        pos.setXYZ(i * 2 + 1, a.rope[j] - ox, a.rope[j + 1] - oy, a.rope[j + 2]);
      }
      pos.needsUpdate = true;
      line.material.opacity = r.alpha * 0.9;
    };
    drawWeb(webR.current, fr.right, palmR, false);
    drawWeb(webL.current, fr.left, palmL, true);

    // ---------- rooftop rises to meet him ----------
    if (station.current) {
      const rise = win(studio, 0.5, 0.8);
      const pn = win(studio, 0.86, 1);
      // hidden while he is drawn above the sections; slides back up on return
      a.stationIn = solo ? 0 : a.stationIn + (1 - a.stationIn) * (1 - Math.exp(-dt * 6));
      station.current.visible = studio > 0.01 && !solo;
      station.current.position.set(-1.58 * fit, pageY - (1 - a.stationIn) * 3, 0);
      station.current.scale.setScalar(fit);
      const down = studio > 0.89;
      if (down && !a.landed && a.driver.T < 2.05) a.thump.v = -0.9; // the stone takes the hit
      a.landed = down;
      if (ledge.current) ledge.current.position.y = LEDGE_TOP / fit - 3.2 * (1 - rise) + a.thump.step(0, dt) * 0.6;
      if (panels.current) {
        // lowered in on their webs
        panels.current.position.y = 3.4 * (1 - pn) + Math.sin(t * 1.1) * 0.03 + bob * 0.4;
        panels.current.rotation.z = Math.sin(t * 0.7) * 0.012 + sway * 0.12;
      }
      if (pn > 0) {
        code.editor.tick(t);
        code.term.tick(t + 3);
      }
    }

    // ---------- publish screen positions for the DOM layer ----------
    const { width, height } = state.size;
    const headBone = bones.get("head");
    if (headBone) {
      headBone.getWorldPosition(a.headPos);
      a.headPos.y += 0.2 * s * upside;
      a.ndc.copy(a.headPos).project(camera);
      avatarScreen.headX = ((a.ndc.x + 1) / 2) * width;
      avatarScreen.headY = ((1 - a.ndc.y) / 2) * height;
      a.probe.copy(a.headPos);
      a.probe.y -= s * 1.5;
      a.probe.project(camera);
      avatarScreen.unit = Math.abs(a.probe.y - a.ndc.y) * 0.5 * height;
    }
    const handBone = bones.get("handR");
    if (handBone) {
      handBone.getWorldPosition(a.probe).project(camera);
      avatarScreen.handX = ((a.probe.x + 1) / 2) * width;
      avatarScreen.handY = ((1 - a.probe.y) / 2) * height;
    }
    avatarScreen.companion = solo && atSpot > 0.9;
    avatarScreen.inHero = a.enter >= 1 && T < 0.09 && about < 0.1 && exit < 0.04;
  });

  return (
    <>
      <hemisphereLight args={[dark ? "#6f8cff" : "#ffffff", dark ? "#2a0a12" : "#d8cfc0", dark ? 0.35 : 0.9]} />
      <directionalLight position={[2, 3, 6]} intensity={dark ? 2.6 : 2.4} color={palette.key} />
      <directionalLight position={[-5, 0.6, -3]} intensity={dark ? 3 : 1.6} color={palette.rimB} />
      <directionalLight position={[5, 0.4, -3]} intensity={dark ? 2.6 : 1.4} color={palette.rimA} />

      <group ref={root} position={[0.95, 6, 0]}>
        <group ref={flip}>
          <primitive object={scene} position={[0, -PIVOT, 0]} />
        </group>
      </group>

      {/* swing web + hanging strand, in world space */}
      <mesh ref={webR} geometry={ribbons[0]} frustumCulled={false} visible={false}>
        <meshBasicMaterial color={palette.web} transparent side={THREE.DoubleSide} />
      </mesh>
      <mesh ref={webL} geometry={ribbons[1]} frustumCulled={false} visible={false}>
        <meshBasicMaterial color={palette.web} transparent side={THREE.DoubleSide} />
      </mesh>

      {/* tightrope he crawls along above the projects */}
      <mesh ref={line} visible={false}>
        <planeGeometry args={[1, 0.011]} />
        <meshBasicMaterial color={palette.web} transparent />
      </mesh>

      {/* ---------------- rooftop perch (appears while scrolling) ---------------- */}
      <group ref={station} visible={false}>
        <group ref={ledge}>
          {/* cornice */}
          <mesh position={[0, -0.09, 0.1]} material={mats.trim}>
            <boxGeometry args={[2.7, 0.18, 1.7]} />
          </mesh>
          <mesh position={[0, -0.25, 0.1]} material={mats.stone}>
            <boxGeometry args={[2.52, 0.14, 1.54]} />
          </mesh>
          {/* dentils under the cornice */}
          {Array.from({ length: 9 }, (_, i) => (
            <mesh key={i} position={[-1 + i * 0.25, -0.38, 0.78]} material={mats.trim}>
              <boxGeometry args={[0.13, 0.14, 0.12]} />
            </mesh>
          ))}
          {/* tower */}
          <mesh position={[0, -2.1, 0.02]} material={mats.stone}>
            <boxGeometry args={[2.1, 3.6, 1.4]} />
          </mesh>
        </group>

        {/* code panels hanging from webs */}
        <group ref={panels}>
          <mesh position={[-0.98, 1.72, -0.7]} rotation={[0, 0.3, 0]}>
            <planeGeometry args={[1.35, 0.886]} />
            <meshBasicMaterial map={code.editor.texture} transparent opacity={0.95} depthWrite={false} />
          </mesh>
          <mesh position={[1.0, 1.98, -0.7]} rotation={[0, -0.3, 0]}>
            <planeGeometry args={[1.1, 0.72]} />
            <meshBasicMaterial map={code.term.texture} transparent opacity={0.95} depthWrite={false} />
          </mesh>
          {[
            [-1.55, 3.66, -0.53],
            [-0.4, 3.66, -0.87],
            [0.54, 3.84, -0.85],
            [1.46, 3.84, -0.55],
          ].map(([px, py, pz]) => (
            <mesh key={px} position={[px, py, pz]} material={mats.web}>
              <cylinderGeometry args={[0.006, 0.006, 3, 6]} />
            </mesh>
          ))}
        </group>
      </group>
    </>
  );
};
