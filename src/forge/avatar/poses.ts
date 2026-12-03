import * as THREE from "three";

/**
 * Pose solver for the Spider-Man rig.
 *
 * Every bone of the exported skeleton rests at identity, so a bone's rotation in
 * model space is simply "how far it turned from the rest pose". Limbs are posed by
 * direction (which way the upper and lower segments point, in model space) and
 * baked once into local quaternions that the render loop only has to slerp.
 *
 * Model space: +y up, +z toward the viewer, +x is the character's left.
 */
type V3 = [number, number, number];
type Limb = { u: V3; f: V3 };
type Curl = { index?: number; middle?: number; ring?: number; pinky?: number; thumb?: number };

export type PoseSpec = {
  hips?: V3;
  spine?: V3;
  chest?: V3;
  neck?: V3;
  head?: V3;
  shoulderL?: V3;
  shoulderR?: V3;
  armL: Limb;
  armR: Limb;
  handL?: V3;
  handR?: V3;
  fingersL?: Curl;
  fingersR?: Curl;
  legL: Limb;
  legR: Limb;
  /** foot orientation in model space */
  footL?: V3;
  footR?: V3;
};

export type BakedPose = {
  q: Map<string, THREE.Quaternion>;
  /** lowest ankle in model units, relative to the rest origin */
  ankleY: number;
};

const RELAXED: Curl = { index: 0.15, middle: 0.22, ring: 0.28, pinky: 0.32, thumb: 0.05 };
const FIST: Curl = { index: 1.0, middle: 1.05, ring: 1.05, pinky: 1.0, thumb: 0.5 };
const THWIP: Curl = { index: -0.12, middle: 1.1, ring: 1.15, pinky: -0.12, thumb: -0.25 };
const OPEN: Curl = { index: -0.15, middle: -0.12, ring: -0.12, pinky: -0.15, thumb: -0.2 };
const GRIP: Curl = { index: 0.75, middle: 0.8, ring: 0.8, pinky: 0.8, thumb: 0.3 };

const STAND_LEGS = {
  legL: { u: [0.16, -1, 0.06], f: [0.1, -1, -0.16] } as Limb,
  legR: { u: [-0.16, -1, 0.1], f: [-0.1, -1, -0.12] } as Limb,
  footL: [0, 0.3, 0] as V3,
  footR: [0, -0.3, 0] as V3,
};

export const POSES = {
  /** hero: relaxed, weight on one leg */
  stand: {
    hips: [0, 0.05, -0.03],
    spine: [0.02, 0, 0.02],
    chest: [-0.04, 0, 0.02],
    shoulderL: [0, 0, -0.05],
    shoulderR: [0, 0, 0.05],
    armL: { u: [0.3, -1, -0.12], f: [0.1, -1, 0.4] },
    armR: { u: [-0.3, -1, -0.12], f: [-0.1, -1, 0.4] },
    fingersL: FIST,
    fingersR: FIST,
    ...STAND_LEGS,
  },
  /** about: authored upright, the whole body is flipped over so he hangs head-down */
  hang: {
    hips: [0.12, 0, 0],
    spine: [0.12, 0, 0],
    chest: [0.08, 0, 0],
    neck: [-0.12, 0, 0],
    head: [-0.12, 0, 0],
    armL: { u: [0.5, -0.85, 0.3], f: [-0.62, -0.62, 0.62] },
    armR: { u: [-0.8, -0.35, 0.4], f: [-0.12, 0.5, 0.85] },
    fingersL: GRIP,
    fingersR: THWIP,
    legL: { u: [0.78, -0.5, 0.5], f: [-0.62, -0.78, -0.2] },
    legR: { u: [-0.78, -0.5, 0.5], f: [0.62, -0.78, -0.2] },
    footL: [0.7, 0.2, 0.35],
    footR: [0.7, -0.2, -0.35],
  },
  /** studio: perched on the ledge, one hand down */
  perch: {
    hips: [0.75, 0, 0],
    spine: [0.3, 0, 0],
    chest: [0.22, 0, 0],
    neck: [-0.5, 0, 0],
    head: [-0.5, 0, 0],
    armL: { u: [0.1, -1, 0.12], f: [-0.22, -1, 0.2] },
    armR: { u: [-0.82, -0.5, 0.3], f: [0.08, -0.3, 1] },
    handL: [-0.3, 0, 0],
    fingersL: OPEN,
    fingersR: RELAXED,
    legL: { u: [0.8, 0.22, 0.62], f: [-0.1, -0.95, -0.36] },
    legR: { u: [-0.8, 0.22, 0.62], f: [0.1, -0.95, -0.36] },
    footL: [0, 0.6, 0],
    footR: [0, -0.6, 0],
  },
  // ---- web-swinging ----
  /** coiled before a jump, right arm drawn back ready to fire */
  squat: {
    hips: [0.5, 0, 0],
    spine: [0.16, 0, 0],
    chest: [0.05, 0, 0],
    neck: [-0.35, 0, 0],
    head: [-0.4, 0, 0],
    armL: { u: [0.5, -0.85, -0.45], f: [0.25, -0.8, 0.45] },
    armR: { u: [-0.5, 0.1, 0.55], f: [-0.2, 0.95, 0.35] },
    fingersL: FIST,
    fingersR: THWIP,
    legL: { u: [0.4, -0.75, 0.75], f: [0.05, -0.85, -0.5] },
    legR: { u: [-0.4, -0.75, 0.75], f: [-0.05, -0.85, -0.5] },
    footL: [0, 0.35, 0],
    footR: [0, -0.35, 0],
  },
  /** stretched out along the web, pushing off */
  leap: {
    hips: [-0.1, 0.1, 0],
    spine: [-0.12, 0, 0],
    chest: [-0.12, 0, 0.06],
    neck: [-0.15, 0, 0],
    head: [-0.12, 0, 0],
    shoulderR: [0, 0, -0.3],
    armL: { u: [0.75, -0.6, -0.35], f: [0.6, -0.7, 0.3] },
    armR: { u: [-0.28, 1, 0.16], f: [0.06, 1, 0.22] },
    fingersL: OPEN,
    fingersR: GRIP,
    legL: { u: [0.16, -0.75, 0.65], f: [0.02, -0.75, -0.65] },
    legR: { u: [-0.14, -1, -0.12], f: [-0.08, -0.9, -0.45] },
    footL: [0.6, 0, 0],
    footR: [0.9, 0, 0],
  },
  /** riding the pendulum: knees up, one arm on the web */
  swing: {
    hips: [-0.18, 0.14, 0],
    spine: [0.14, 0, 0],
    chest: [-0.06, 0, 0.05],
    neck: [-0.1, 0, 0],
    head: [-0.1, 0, 0],
    shoulderR: [0, 0, -0.32],
    armL: { u: [0.8, -0.35, -0.2], f: [0.55, -0.2, 0.75] },
    armR: { u: [-0.24, 1, 0.14], f: [0.05, 1, 0.2] },
    fingersL: OPEN,
    fingersR: GRIP,
    legL: { u: [0.4, -0.25, 0.9], f: [0.05, -0.8, -0.55] },
    legR: { u: [-0.22, -0.8, 0.55], f: [-0.02, -0.65, -0.8] },
    footL: [0.6, 0, 0],
    footR: [0.8, 0, 0],
  },
  /** free fall, spread for balance and looking at the landing */
  fall: {
    hips: [0.25, 0, 0],
    spine: [0.1, 0, 0],
    chest: [0, 0, 0],
    neck: [-0.15, 0, 0],
    head: [0.05, 0, 0],
    shoulderL: [0, 0, 0.18],
    shoulderR: [0, 0, -0.18],
    armL: { u: [0.95, 0.35, -0.1], f: [0.5, 0.8, 0.35] },
    armR: { u: [-0.95, 0.35, -0.1], f: [-0.5, 0.8, 0.35] },
    fingersL: OPEN,
    fingersR: OPEN,
    legL: { u: [0.65, -0.55, 0.55], f: [0.05, -0.9, -0.4] },
    legR: { u: [-0.6, -0.35, 0.7], f: [-0.05, -0.85, -0.5] },
    footL: [0.35, 0.3, 0],
    footR: [0.35, -0.3, 0],
  },
  /** impact: deepest part of the landing */
  land: {
    hips: [0.82, 0, 0],
    spine: [0.3, 0, 0],
    chest: [0.25, 0, 0],
    neck: [-0.55, 0, 0],
    head: [-0.55, 0, 0],
    armL: { u: [0.5, -0.75, 0.35], f: [-0.5, -0.85, 0.1] },
    armR: { u: [-0.95, -0.05, -0.35], f: [-0.75, 0.4, -0.2] },
    handL: [-0.3, 0, 0],
    fingersL: OPEN,
    fingersR: OPEN,
    legL: { u: [0.82, 0.4, 0.5], f: [-0.12, -0.92, -0.42] },
    legR: { u: [-0.82, 0.4, 0.5], f: [0.12, -0.92, -0.42] },
    footL: [0, 0.6, 0],
    footR: [0, -0.6, 0],
  },
  /** reeling straight up a web */
  zip: {
    hips: [-0.06, 0, 0],
    spine: [-0.06, 0, 0],
    chest: [-0.05, 0, 0.05],
    neck: [-0.3, 0, 0],
    head: [-0.35, 0, 0],
    shoulderR: [0, 0, -0.35],
    armL: { u: [0.4, -0.95, -0.2], f: [0.2, -1, 0.3] },
    armR: { u: [-0.2, 1, 0.12], f: [0.05, 1, 0.18] },
    fingersL: FIST,
    fingersR: GRIP,
    legL: { u: [0.16, -0.95, 0.35], f: [0.02, -0.85, -0.5] },
    legR: { u: [-0.12, -1, 0.02], f: [-0.04, -0.97, -0.25] },
    footL: [0.9, 0, 0],
    footR: [0.9, 0, 0],
  },
  /** companion: dangling upright from a web held in the left hand */
  dangle: {
    hips: [-0.05, -0.12, 0],
    spine: [0.1, 0, 0],
    chest: [-0.04, 0, -0.05],
    neck: [-0.05, 0, 0],
    head: [-0.05, 0, 0],
    shoulderL: [0, 0, 0.32],
    armL: { u: [0.24, 1, 0.14], f: [-0.05, 1, 0.2] },
    armR: { u: [-0.6, -0.75, -0.1], f: [-0.4, -0.7, 0.55] },
    fingersL: GRIP,
    fingersR: RELAXED,
    legL: { u: [0.3, -0.6, 0.72], f: [0, -0.8, -0.6] },
    legR: { u: [-0.22, -0.95, 0.2], f: [-0.04, -0.85, -0.5] },
    footL: [0.6, 0, 0],
    footR: [0.8, 0, 0],
  },
  /** flat to the surface, right arm stretched ahead; crawlB is the mirror image */
  crawlA: {
    hips: [1.78, 0, 0.12],
    spine: [0.02, 0, 0.1],
    chest: [-0.06, 0, 0.08],
    neck: [-0.6, 0, 0],
    head: [-0.6, 0, 0],
    armL: { u: [0.7, 0.2, -0.6], f: [0.05, -0.8, 0.5] },
    armR: { u: [-0.3, -0.3, 0.9], f: [-0.02, -0.3, 0.95] },
    fingersL: OPEN,
    fingersR: OPEN,
    legL: { u: [0.6, -0.3, 0.62], f: [-0.08, -0.1, -1] },
    legR: { u: [-0.14, -0.1, -0.97], f: [-0.1, 0.06, -1] },
    footL: [2.15, 0, 0],
    footR: [2.3, 0, 0],
  },
  crawlB: {
    hips: [1.78, 0, -0.12],
    spine: [0.02, 0, -0.1],
    chest: [-0.06, 0, -0.08],
    neck: [-0.6, 0, 0],
    head: [-0.6, 0, 0],
    armR: { u: [-0.7, 0.2, -0.6], f: [-0.05, -0.8, 0.5] },
    armL: { u: [0.3, -0.3, 0.9], f: [0.02, -0.3, 0.95] },
    fingersL: OPEN,
    fingersR: OPEN,
    legR: { u: [-0.6, -0.3, 0.62], f: [0.08, -0.1, -1] },
    legL: { u: [0.14, -0.1, -0.97], f: [0.1, 0.06, -1] },
    footR: [2.15, 0, 0],
    footL: [2.3, 0, 0],
  },
  /** halfway between the two: limbs swing out to the sides so the body stays low */
  crawlMid: {
    hips: [1.74, 0, 0],
    spine: [0.02, 0, 0],
    chest: [-0.06, 0, 0],
    neck: [-0.6, 0, 0],
    head: [-0.6, 0, 0],
    armL: { u: [0.85, 0, 0.35], f: [0, -0.6, 0.75] },
    armR: { u: [-0.85, 0, 0.35], f: [0, -0.6, 0.75] },
    fingersL: OPEN,
    fingersR: OPEN,
    legL: { u: [0.8, -0.2, -0.15], f: [-0.2, -0.15, -1] },
    legR: { u: [-0.8, -0.2, -0.15], f: [0.2, -0.15, -1] },
    footL: [2.2, 0, 0],
    footR: [2.2, 0, 0],
  },
  // ---- signature poses, struck when nobody has clicked for a while ----
  /** fists on hips */
  heroic: {
    hips: [0, 0, 0],
    spine: [-0.06, 0, 0],
    chest: [-0.12, 0, 0],
    neck: [-0.04, 0, 0],
    armL: { u: [0.78, -0.6, -0.22], f: [-0.74, -0.5, 0.42] },
    armR: { u: [-0.78, -0.6, -0.22], f: [0.74, -0.5, 0.42] },
    fingersL: FIST,
    fingersR: FIST,
    legL: { u: [0.3, -1, 0.06], f: [0.2, -1, -0.12] },
    legR: { u: [-0.3, -1, 0.06], f: [-0.2, -1, -0.12] },
    footL: [0, 0.35, 0],
    footR: [0, -0.35, 0],
  },
  /** one web-shooter forward, the other cocked behind */
  strike: {
    hips: [0.1, 0.35, 0],
    spine: [0.1, 0.1, -0.06],
    chest: [0.05, 0.12, -0.06],
    neck: [-0.08, -0.25, 0],
    head: [-0.08, -0.28, 0.08],
    armL: { u: [0.8, 0.05, -0.5], f: [0.35, 0.8, 0.1] },
    armR: { u: [-0.7, -0.1, 0.75], f: [-0.5, 0.22, 0.9] },
    handR: [-0.35, 0, 0],
    fingersL: THWIP,
    fingersR: THWIP,
    legL: { u: [0.55, -0.85, 0.3], f: [0.15, -1, -0.35] },
    legR: { u: [-0.5, -0.9, 0.2], f: [-0.3, -1, -0.2] },
    footL: [0, 0.45, 0],
    footR: [0, -0.35, 0],
  },
  /** low, hands up, about to spring */
  ready: {
    hips: [0.4, -0.15, 0],
    spine: [0.22, 0, 0.05],
    chest: [0.1, 0, 0.05],
    neck: [-0.34, 0.05, 0],
    head: [-0.34, 0.08, -0.08],
    armL: { u: [0.82, -0.4, 0.4], f: [0.1, 0.25, 0.95] },
    armR: { u: [-0.9, -0.1, 0.1], f: [-0.2, 0.85, 0.5] },
    fingersL: OPEN,
    fingersR: THWIP,
    legL: { u: [0.65, -0.6, 0.6], f: [0.05, -0.95, -0.4] },
    legR: { u: [-0.6, -0.7, 0.5], f: [-0.15, -0.95, -0.4] },
    footL: [0, 0.5, 0],
    footR: [0, -0.5, 0],
  },
  /** suspended on two webs, knees out */
  poster: {
    hips: [0.1, 0, 0.06],
    spine: [0.14, 0, 0],
    chest: [0.08, 0, -0.05],
    neck: [-0.05, 0, 0],
    head: [0.02, 0, 0.06],
    shoulderL: [0, 0, 0.15],
    shoulderR: [0, 0, -0.15],
    armL: { u: [0.95, 0.15, 0.1], f: [0.75, 0.65, 0.25] },
    armR: { u: [-0.95, 0.15, 0.1], f: [-0.75, 0.65, 0.25] },
    fingersL: THWIP,
    fingersR: THWIP,
    legL: { u: [0.78, 0.12, 0.6], f: [-0.5, -0.82, -0.2] },
    legR: { u: [-0.75, -0.3, 0.6], f: [0.15, -0.85, -0.5] },
    footL: [0.5, 0.3, 0.2],
    footR: [0.6, -0.3, 0],
  },
  // ---- click reactions ----
  thwip: {
    hips: [0, 0.3, 0],
    spine: [0.04, 0.12, 0],
    chest: [0, 0.14, 0],
    neck: [0, -0.2, 0],
    head: [0, -0.25, 0],
    armL: { u: [0.55, -0.9, -0.35], f: [0.3, -0.75, 0.6] },
    armR: { u: [-0.62, -0.12, 0.8], f: [-0.45, 0.3, 0.85] },
    handR: [-0.35, 0, 0],
    fingersL: FIST,
    fingersR: THWIP,
    ...STAND_LEGS,
  },
  sense: {
    hips: [0.06, 0, 0],
    spine: [0.12, 0, 0],
    chest: [0.06, 0, 0],
    armL: { u: [0.5, -0.9, 0.02], f: [0.22, 0.1, 0.95] },
    armR: { u: [-0.5, -0.9, 0.02], f: [-0.22, 0.1, 0.95] },
    fingersL: OPEN,
    fingersR: OPEN,
    ...STAND_LEGS,
  },
  wave: {
    hips: [0, -0.04, 0.02],
    spine: [0, 0, 0.05],
    chest: [-0.04, 0, 0.04],
    head: [0, 0, 0.12],
    shoulderR: [0, 0, -0.12],
    armL: { u: [0.3, -1, -0.12], f: [0.1, -1, 0.4] },
    armR: { u: [-0.85, -0.42, 0.25], f: [-0.28, 1, 0.3] },
    fingersL: FIST,
    fingersR: OPEN,
    ...STAND_LEGS,
  },
  tuck: {
    hips: [0.2, 0, 0],
    spine: [0.35, 0, 0],
    chest: [0.25, 0, 0],
    head: [0.25, 0, 0],
    armL: { u: [0.4, -0.7, 0.6], f: [-0.1, -0.75, 0.65] },
    armR: { u: [-0.4, -0.7, 0.6], f: [0.1, -0.75, 0.65] },
    fingersL: GRIP,
    fingersR: GRIP,
    legL: { u: [0.25, 0.25, 0.95], f: [0.05, -0.9, -0.45] },
    legR: { u: [-0.25, 0.25, 0.95], f: [-0.05, -0.9, -0.45] },
    footL: [0.6, 0, 0],
    footR: [0.6, 0, 0],
  },
} satisfies Record<string, PoseSpec>;

export type PoseName = keyof typeof POSES;

const FINGERS = ["index", "middle", "ring", "pinky", "thumb"] as const;
const vec = (a: V3) => new THREE.Vector3(...a);
const euler = (a: V3) => new THREE.Quaternion().setFromEuler(new THREE.Euler(a[0], a[1], a[2], "YXZ"));

/** Orthonormal frame with x along the segment and z along the joint's hinge. */
const frame = (dir: THREE.Vector3, hinge: THREE.Vector3) => {
  const x = dir.clone().normalize();
  const z = hinge.clone().addScaledVector(x, -hinge.dot(x)).normalize();
  const y = z.clone().cross(x);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
};

/** Bakes every pose against the skeleton's rest offsets. */
export const bakePoses = (bones: Map<string, THREE.Bone>): Record<PoseName, BakedPose> => {
  // rest positions in model space (all rest rotations are identity, so offsets just add up)
  const rest = new Map<string, THREE.Vector3>();
  bones.forEach((bone, name) => {
    const p = new THREE.Vector3();
    for (let b: THREE.Object3D | null = bone; b && (b as THREE.Bone).isBone; b = b.parent) p.add(b.position);
    rest.set(name, p);
  });
  const dir = (a: string, b: string) => rest.get(b)!.clone().sub(rest.get(a)!).normalize();

  const bake = (spec: PoseSpec): BakedPose => {
    const model = new Map<string, THREE.Quaternion>(); // model-space targets
    const local = new Map<string, THREE.Quaternion>(); // parent-relative rotations

    const limb = (names: [string, string, string], l: Limb) => {
      const restU = dir(names[0], names[1]);
      const restF = dir(names[1], names[2]);
      const restN = restU.clone().cross(restF);
      const n = vec(l.u).cross(vec(l.f));
      model.set(names[0], frame(vec(l.u), n).multiply(frame(restU, restN).invert()));
      model.set(names[1], frame(vec(l.f), n).multiply(frame(restF, restN).invert()));
    };

    (["hips", "spine", "chest", "neck", "head", "shoulderL", "shoulderR", "handL", "handR"] as const).forEach((k) => {
      const e = spec[k];
      if (e) local.set(k, euler(e));
    });
    (["L", "R"] as const).forEach((s) => {
      limb([`upperArm${s}`, `foreArm${s}`, `hand${s}`], spec[`arm${s}`]);
      limb([`thigh${s}`, `shin${s}`, `foot${s}`], spec[`leg${s}`]);
      const foot = spec[`foot${s}`];
      if (foot) model.set(`foot${s}`, euler(foot));
      const curl = spec[`fingers${s}`] ?? RELAXED;
      FINGERS.forEach((f) => {
        // fingers are slightly bent at rest, which gives each one its own flex axis
        const axis = dir(`${f}1${s}`, `${f}2${s}`).cross(dir(`${f}2${s}`, `${f}3${s}`)).normalize();
        [1, 2, 3].forEach((i) =>
          local.set(`${f}${i}${s}`, new THREE.Quaternion().setFromAxisAngle(axis, (curl[f] ?? 0) * (i === 3 ? 0.7 : 1)))
        );
      });
    });

    // resolve parents first: model targets become local, everything else inherits
    const world = new Map<string, THREE.Quaternion>();
    const pos = new Map<string, THREE.Vector3>();
    const q = new Map<string, THREE.Quaternion>();
    const resolve = (name: string) => {
      if (world.has(name)) return;
      const bone = bones.get(name)!;
      const parent = bone.parent && bones.has(bone.parent.name) ? bone.parent.name : null;
      if (parent) resolve(parent);
      const pq = parent ? world.get(parent)! : new THREE.Quaternion();
      const target = model.get(name);
      const lq = target ? pq.clone().invert().multiply(target) : (local.get(name) ?? new THREE.Quaternion()).clone();
      q.set(name, lq.normalize());
      world.set(name, pq.clone().multiply(lq));
      const offset = bone.position.clone().applyQuaternion(pq);
      pos.set(name, parent ? offset.add(pos.get(parent)!) : offset);
    };
    bones.forEach((_, name) => resolve(name));
    return { q, ankleY: Math.min(pos.get("footL")!.y, pos.get("footR")!.y) };
  };

  return Object.fromEntries(
    (Object.keys(POSES) as PoseName[]).map((k) => [k, bake(POSES[k] as PoseSpec)])
  ) as Record<PoseName, BakedPose>;
};
