import * as THREE from "three";

/*
 * The person in the "How it works" scene: a plain, faceless figure,
 * built here rather than downloaded. What it is drawn with, the stage
 * decides.
 *
 * The body is described as soft solids blended into one another (a
 * signed distance field), meshed once, and bound to sixteen bones by how
 * close each point of the skin is to each bone's own solids. Poses are
 * given as where the hips, the hands and the feet are; the elbows and
 * the knees are solved for.
 *
 * Model space: metres, y up, facing +z, feet on y = 0, 1.76 m tall.
 */

type V3 = [number, number, number];

/* ---------------------------- The body ---------------------------- */

// Joints at rest: standing, feet a little apart, arms held off the body.
// The right-hand side of every pair is this one mirrored in x.
const J = {
  hip: [0.092, 0.92, 0] as V3,
  knee: [0.112, 0.5, 0.012] as V3,
  ankle: [0.124, 0.09, -0.012] as V3,
  toe: [0.142, 0.035, 0.15] as V3,
  shoulder: [0.182, 1.405, -0.012] as V3,
  elbow: [0.352, 1.188, -0.02] as V3,
  wrist: [0.506, 0.992, 0.0] as V3,
  hand: [0.566, 0.916, 0.012] as V3,
  pelvis: [0, 0.94, 0] as V3,
  waist: [0, 1.06, 0] as V3,
  chest: [0, 1.2, 0] as V3,
  neck: [0, 1.46, -0.008] as V3,
  crown: [0, 1.76, 0.005] as V3,
};

const BONES = ["pelvis", "waist", "chest", "head", "uarm", "farm", "hand", "thigh", "shin", "foot"] as const;
type BoneName = (typeof BONES)[number];
const PAIRED: BoneName[] = ["uarm", "farm", "hand", "thigh", "shin", "foot"];

/** `k` is how softly a solid melts into what came before it; `lo` and `hi` are the heights it spans. */
type Solid = { bone: BoneName; k: number; lo: number; hi: number } & (
  | { kind: "cone"; a: V3; b: V3; ra: number; rb: number }
  | { kind: "ball"; c: V3; r: V3 }
);
const SOFT = 0.034;
const cone = (bone: BoneName, a: V3, b: V3, ra: number, rb: number, k = SOFT): Solid => ({
  bone, kind: "cone", a, b, ra, rb, k, lo: Math.min(a[1] - ra, b[1] - rb), hi: Math.max(a[1] + ra, b[1] + rb),
});
const ball = (bone: BoneName, c: V3, r: V3, k = SOFT): Solid => ({ bone, kind: "ball", c, r, k, lo: c[1] - r[1], hi: c[1] + r[1] });

const SOLIDS: Solid[] = [
  ball("pelvis", [0.04, 0.965, -0.006], [0.125, 0.115, 0.108]),
  ball("pelvis", [0.066, 0.93, -0.05], [0.08, 0.085, 0.075]),
  ball("waist", [0, 1.11, 0.002], [0.132, 0.15, 0.094]),
  ball("chest", [0.035, 1.29, -0.004], [0.142, 0.165, 0.108]),
  ball("chest", [0.066, 1.325, 0.034], [0.088, 0.075, 0.06]),
  cone("chest", [0.0, 1.47, -0.02], [0.15, 1.422, -0.016], 0.052, 0.046),
  cone("head", [0, 1.45, -0.012], [0, 1.58, 0.004], 0.054, 0.05),
  ball("head", [0, 1.655, 0.006], [0.079, 0.096, 0.091]),
  ball("head", [0, 1.602, 0.032], [0.054, 0.058, 0.058]),
  ball("uarm", [0.188, 1.396, -0.012], [0.054, 0.06, 0.055]),
  cone("uarm", J.shoulder, J.elbow, 0.053, 0.041),
  cone("farm", J.elbow, [0.41, 1.114, -0.014], 0.041, 0.042, 0.006),
  cone("farm", [0.41, 1.114, -0.014], J.wrist, 0.042, 0.027, 0.006),
  cone("hand", J.wrist, J.hand, 0.027, 0.031, 0.008),
  ball("hand", [0.547, 0.94, 0.02], [0.036, 0.05, 0.036]),
  cone("thigh", J.hip, J.knee, 0.094, 0.057),
  cone("shin", J.knee, J.ankle, 0.056, 0.037, 0.008),
  ball("shin", [0.118, 0.36, -0.02], [0.052, 0.13, 0.056], 0.02),
  cone("foot", [0.124, 0.05, -0.045], J.toe, 0.046, 0.037),
  ball("foot", [0.136, 0.035, 0.1], [0.05, 0.036, 0.1]),
];

function solidDistance(s: Solid, x: number, y: number, z: number): number {
  if (s.kind === "ball") {
    const dx = x - s.c[0];
    const dy = y - s.c[1];
    const dz = z - s.c[2];
    const k0 = Math.hypot(dx / s.r[0], dy / s.r[1], dz / s.r[2]);
    const k1 = Math.hypot(dx / (s.r[0] * s.r[0]), dy / (s.r[1] * s.r[1]), dz / (s.r[2] * s.r[2]));
    return k1 < 1e-6 ? -Math.min(...s.r) : (k0 * (k0 - 1)) / k1;
  }
  const bx = s.b[0] - s.a[0];
  const by = s.b[1] - s.a[1];
  const bz = s.b[2] - s.a[2];
  const px = x - s.a[0];
  const py = y - s.a[1];
  const pz = z - s.a[2];
  const t = Math.min(1, Math.max(0, (px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz)));
  return Math.hypot(px - bx * t, py - by * t, pz - bz * t) - (s.ra + (s.rb - s.ra) * t);
}

/** Distance to the body's surface, negative inside. The body is symmetric, so one half answers for both. */
function bodyDistance(x: number, y: number, z: number): number {
  const ax = Math.abs(x);
  let d = 10;
  for (const s of SOLIDS) {
    if (Math.max(s.lo - y, y - s.hi) > d + s.k) continue; // too far above or below to matter
    const e = solidDistance(s, ax, y, z);
    const h = Math.max(0, s.k - Math.abs(d - e)) / s.k;
    d = Math.min(d, e) - h * h * s.k * 0.25;
  }
  return Math.max(d, 0.004 - y); // flat soles
}

/** Surface nets: one vertex per cell the surface crosses, pulled onto the surface. */
function meshBody() {
  const CELL = 0.0185;
  const n: V3 = [70, 99, 24];
  const lo: V3 = [(-(n[0] - 1) * CELL) / 2, -0.03, -0.21]; // centred, so one half of the field mirrors the other
  const at = (i: number, j: number, k: number) => i + n[0] * (j + n[1] * k);
  const field = new Float32Array(n[0] * n[1] * n[2]);
  for (let k = 0; k < n[2]; k++)
    for (let j = 0; j < n[1]; j++)
      for (let i = 0; i < n[0] / 2; i++) {
        const d = bodyDistance(lo[0] + i * CELL, lo[1] + j * CELL, lo[2] + k * CELL);
        field[at(i, j, k)] = field[at(n[0] - 1 - i, j, k)] = d;
      }

  const index = new Int32Array(field.length).fill(-1);
  const pos: number[] = [];
  const corner: V3[] = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
  const edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  for (let k = 0; k < n[2] - 1; k++)
    for (let j = 0; j < n[1] - 1; j++)
      for (let i = 0; i < n[0] - 1; i++) {
        const v = corner.map((c) => field[at(i + c[0], j + c[1], k + c[2])]);
        let sx = 0;
        let sy = 0;
        let sz = 0;
        let hits = 0;
        edges.forEach(([a, b]) => {
          if (v[a] < 0 === v[b] < 0) return;
          const t = v[a] / (v[a] - v[b]);
          sx += corner[a][0] + (corner[b][0] - corner[a][0]) * t;
          sy += corner[a][1] + (corner[b][1] - corner[a][1]) * t;
          sz += corner[a][2] + (corner[b][2] - corner[a][2]) * t;
          hits++;
        });
        if (!hits) continue;
        index[at(i, j, k)] = pos.length / 3;
        pos.push(lo[0] + (i + sx / hits) * CELL, lo[1] + (j + sy / hits) * CELL, lo[2] + (k + sz / hits) * CELL);
      }

  const tri: number[] = [];
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (flip) tri.push(a, c, b, b, c, d);
    else tri.push(a, b, c, b, d, c);
  };
  for (let k = 1; k < n[2] - 1; k++)
    for (let j = 1; j < n[1] - 1; j++)
      for (let i = 1; i < n[0] - 1; i++) {
        const here = field[at(i, j, k)] < 0;
        if (here !== field[at(i + 1, j, k)] < 0)
          quad(index[at(i, j - 1, k - 1)], index[at(i, j, k - 1)], index[at(i, j - 1, k)], index[at(i, j, k)], !here);
        if (here !== field[at(i, j + 1, k)] < 0)
          quad(index[at(i - 1, j, k - 1)], index[at(i - 1, j, k)], index[at(i, j, k - 1)], index[at(i, j, k)], !here);
        if (here !== field[at(i, j, k + 1)] < 0)
          quad(index[at(i - 1, j - 1, k)], index[at(i, j - 1, k)], index[at(i - 1, j, k)], index[at(i, j, k)], !here);
      }

  // Normals from the field itself, so the skin shades smooth at any mesh size.
  const nor: number[] = [];
  const E = 0.006;
  for (let q = 0; q < pos.length; q += 3) {
    const [x, y, z] = [pos[q], pos[q + 1], pos[q + 2]];
    const nx = bodyDistance(x + E, y, z) - bodyDistance(x - E, y, z);
    const ny = bodyDistance(x, y + E, z) - bodyDistance(x, y - E, z);
    const nz = bodyDistance(x, y, z + E) - bodyDistance(x, y, z - E);
    const l = Math.hypot(nx, ny, nz) || 1;
    nor.push(nx / l, ny / l, nz / l);
  }
  return { pos, nor, tri };
}

/* ---------------------------- The rig ---------------------------- */

/** Bone order in the skeleton: the middle of the body, then the left limbs, then the right. */
const boneIndex = (name: BoneName, side: 1 | -1) => {
  const i = BONES.indexOf(name);
  return i < 4 ? i : side === 1 ? i : i + PAIRED.length;
};
const BONE_COUNT = BONES.length + PAIRED.length;

function skinWeights(pos: number[]) {
  const idx = new Uint16Array((pos.length / 3) * 4);
  const wgt = new Float32Array((pos.length / 3) * 4);
  for (let v = 0; v < pos.length / 3; v++) {
    const x = pos[v * 3];
    const [y, z] = [pos[v * 3 + 1], pos[v * 3 + 2]];
    const near = new Map<number, number>();
    ([1, -1] as const).forEach((side) => {
      SOLIDS.forEach((s) => {
        const paired = PAIRED.includes(s.bone);
        if (paired && x * side < -0.015) return; // a limb never pulls on the other side's skin
        const b = boneIndex(s.bone, side);
        const d = solidDistance(s, paired ? x * side : Math.abs(x), y, z);
        near.set(b, Math.min(near.get(b) ?? 10, d));
      });
    });
    const best = Math.min(...near.values());
    const top = [...near].map(([b, d]) => [b, Math.exp(-(d - best) / 0.02)] as const).sort((p, q) => q[1] - p[1]).slice(0, 4);
    const sum = top.reduce((t, [, w]) => t + w, 0);
    top.forEach(([b, w], i) => {
      idx[v * 4 + i] = b;
      wgt[v * 4 + i] = w / sum;
    });
  }
  return { idx, wgt };
}

/** A bone's frame: origin at `a`, y along the bone, z as near `front` as that allows. */
function frame(out: THREE.Matrix4, a: THREE.Vector3, b: THREE.Vector3, front: THREE.Vector3) {
  const y = b.clone().sub(a).normalize();
  const x = new THREE.Vector3().crossVectors(y, front);
  if (x.lengthSq() < 1e-8) x.set(1, 0, 0);
  x.normalize();
  const z = new THREE.Vector3().crossVectors(x, y);
  return out.makeBasis(x, y, z).setPosition(a);
}

/** The middle joint of a two-bone limb, bent toward `pole`. The far end is pulled in if it is out of reach. */
function bend(a: THREE.Vector3, end: THREE.Vector3, l1: number, l2: number, pole: THREE.Vector3) {
  const dir = end.clone().sub(a);
  const d = Math.min(dir.length(), (l1 + l2) * 0.999);
  dir.normalize();
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const out = pole.clone().addScaledVector(dir, -pole.dot(dir)).normalize();
  const mid = a.clone().addScaledVector(dir, along).addScaledVector(out, Math.sqrt(Math.max(0, l1 * l1 - along * along)));
  return { mid, end: a.clone().addScaledVector(dir, d), out };
}

/** An ankle in the scene; which way the foot points, and how far the toes tip down (negative is up). */
export type Foot = { x: number; y: number; z: number; yaw: number; pitch: number };
export type Pose = {
  /** The hips, in the scene. */
  hips: THREE.Vector3;
  /** The whole spine leaning forward (positive) or back, in radians, and the head against it. */
  lean: number;
  nod: number;
  /** [left, right]. Ankles and wrists, in the scene. */
  feet: [Foot, Foot];
  hands: [THREE.Vector3, THREE.Vector3];
  /** Which way the elbows point, in the body's own axes, for the left side. */
  elbow: THREE.Vector3;
  /** 0: the hand carries on from the forearm. 1: it is closed round a grip, knuckles forward. */
  grip: number;
};

const v3 = (p: V3, side: 1 | -1 = 1) => new THREE.Vector3(p[0] * side, p[1], p[2]);
const SIDES = [1, -1] as const;
const length = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const THIGH = length(J.hip, J.knee);
const SHIN = length(J.knee, J.ankle);
const UPPER = length(J.shoulder, J.elbow);
const FORE = length(J.elbow, J.wrist);

export type Mannequin = {
  /** The figure, and under it the same figure drawn to the depth buffer alone, so that a see-through one shows only its near side. */
  group: THREE.Group;
  pose: (p: Pose) => void;
  dispose: () => void;
};

export function createMannequin(material: THREE.Material): Mannequin {
  const { pos, nor, tri } = meshBody();
  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geom.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  const { idx, wgt } = skinWeights(pos);
  geom.setAttribute("skinIndex", new THREE.BufferAttribute(idx, 4));
  geom.setAttribute("skinWeight", new THREE.BufferAttribute(wgt, 4));
  geom.setIndex(tri);

  // The bones are a flat list, each placed outright; nothing here inherits from anything.
  const bones = Array.from({ length: BONE_COUNT }, () => {
    const b = new THREE.Bone();
    b.matrixAutoUpdate = false;
    return b;
  });
  const set = (name: BoneName, side: 1 | -1, a: THREE.Vector3, b: THREE.Vector3, front: THREE.Vector3) =>
    frame(bones[boneIndex(name, side)].matrix, a, b, front);

  const Z = new THREE.Vector3(0, 0, 1);
  const spine: [BoneName, V3, V3][] = [
    ["pelvis", J.pelvis, J.waist],
    ["waist", J.waist, J.chest],
    ["chest", J.chest, J.neck],
    ["head", J.neck, J.crown],
  ];
  // The rest pose, which the skin is bound in. Elbows fold with the back of the arm outward, knees forward.
  spine.forEach(([name, a, b]) => set(name, 1, v3(a), v3(b), Z));
  SIDES.forEach((s) => {
    const armFront = new THREE.Vector3(0, 0, 1);
    set("uarm", s, v3(J.shoulder, s), v3(J.elbow, s), armFront);
    set("farm", s, v3(J.elbow, s), v3(J.wrist, s), armFront);
    set("hand", s, v3(J.wrist, s), v3(J.hand, s), armFront);
    set("thigh", s, v3(J.hip, s), v3(J.knee, s), Z);
    set("shin", s, v3(J.knee, s), v3(J.ankle, s), Z);
    set("foot", s, v3(J.ankle, s), v3(J.toe, s), new THREE.Vector3(0, 1, 0));
  });
  const inverses = bones.map((b) => b.matrix.clone().invert());

  const mesh = new THREE.SkinnedMesh(geom, material);
  const depthOnly = new THREE.MeshBasicMaterial({ colorWrite: false, transparent: true });
  const under = new THREE.SkinnedMesh(geom, depthOnly);
  const group = new THREE.Group();
  const skeleton = new THREE.Skeleton(bones, inverses);
  [under, mesh].forEach((m, i) => {
    m.frustumCulled = false;
    m.renderOrder = 1 + i; // both after everything solid
    m.bind(skeleton, new THREE.Matrix4());
    group.add(m);
  });
  group.add(...bones);

  const pose: Mannequin["pose"] = (p) => {
    const spineTurn = new THREE.Quaternion().setFromEuler(new THREE.Euler(p.lean, 0, 0));
    const headTurn = new THREE.Quaternion().setFromEuler(new THREE.Euler(p.lean + p.nod, 0, 0));
    /** A point of the body above the hips, with the spine leaning. */
    const onSpine = (at: V3) => v3(at).sub(v3(J.pelvis)).applyQuaternion(spineTurn).add(p.hips);
    const fwd = (q: THREE.Quaternion) => new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    set("pelvis", 1, p.hips, onSpine(J.waist), fwd(spineTurn));
    set("waist", 1, onSpine(J.waist), onSpine(J.chest), fwd(spineTurn));
    set("chest", 1, onSpine(J.chest), onSpine(J.neck), fwd(spineTurn));
    set("head", 1, onSpine(J.neck), v3(J.crown).sub(v3(J.neck)).applyQuaternion(headTurn).add(onSpine(J.neck)), fwd(headTurn));
    SIDES.forEach((s, i) => {
      // Leg: the knee bends toward where the foot and the body point between them.
      const hip = onSpine([J.hip[0] * s, J.hip[1], J.hip[2]]);
      const f = p.feet[i];
      const facing = new THREE.Vector3(Math.sin(f.yaw), 0, Math.cos(f.yaw)).add(new THREE.Vector3(0, 0.15, 1)).normalize();
      const leg = bend(hip, new THREE.Vector3(f.x, f.y, f.z), THIGH, SHIN, facing);
      set("thigh", s, hip, leg.mid, leg.out);
      set("shin", s, leg.mid, leg.end, leg.out);
      const toe = v3(J.toe, s).sub(v3(J.ankle, s)).applyEuler(new THREE.Euler(f.pitch, f.yaw, 0, "YXZ")).add(leg.end);
      set("foot", s, leg.end, toe, new THREE.Vector3(0, 1, 0).applyAxisAngle(new THREE.Vector3(1, 0, 0), f.pitch));

      // Arm.
      const shoulder = onSpine([J.shoulder[0] * s, J.shoulder[1], J.shoulder[2]]);
      const pole = new THREE.Vector3(p.elbow.x * s, p.elbow.y, p.elbow.z).applyQuaternion(spineTurn).normalize();
      const arm = bend(shoulder, p.hands[i], UPPER, FORE, pole);
      const front = arm.out.clone().negate(); // the inside of the elbow
      set("uarm", s, shoulder, arm.mid, front);
      set("farm", s, arm.mid, arm.end, front);
      const along = arm.end.clone().sub(arm.mid).normalize();
      const knuckles = new THREE.Vector3(0, 0.35, 1).normalize().applyQuaternion(spineTurn);
      const dir = along.lerp(knuckles, p.grip).normalize();
      set("hand", s, arm.end, arm.end.clone().add(dir), front);
    });
    group.updateMatrixWorld(true);
  };

  return {
    group,
    pose,
    dispose() {
      geom.dispose();
      depthOnly.dispose();
      skeleton.dispose();
    },
  };
}
