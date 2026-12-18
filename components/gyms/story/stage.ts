import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { PALETTE, clamp01, easeInOut, loader, mergeModel } from "@/components/gyms/facility/kit";
import { createMannequin, type Foot, type Pose } from "@/components/gyms/story/mannequin";
import { TAG_BUTTON, TAG_FACE_PATH, TAG_PATH, TAG_VB_H, TAG_VB_W, normalizeHex } from "@/lib/gyms/tag";
import { darken } from "@/lib/content/orgs";
import type { TagDesign } from "@/components/gyms/RedprintTag";

/*
 * The "How it works" stage (WebGL, three.js): one leg extension, one tag,
 * one phone and one person, in three scenes that run into each other.
 *
 *   place  the tag comes down and lands on the machine
 *   tap    a phone taps it; the camera closes in on the phone
 *   sense  the camera pulls back; someone fades in on the seat, mid-set,
 *          and the tag answers with layers of light
 *
 * Every frame is worked out from (scene, seconds into it) and nothing
 * else, so any moment can be jumped to, and a slow machine drops frames
 * rather than falling behind. The page draws the phone's screen and the
 * callouts itself, in HTML, from what `onFrame` hands it.
 *
 * The machine is the one in the recording the phone plays.
 *
 * Axes are the model's: the seat faces +z, the weight stack is on +x, y is up.
 * The tag has a sensor in it, so it goes where it can see the person: on the
 * side of the weight tower that faces the seat, looking down -x.
 */

export type StoryScene = "place" | "tap" | "sense";
export const STORY_SCENES: StoryScene[] = ["place", "tap", "sense"];
/** Seconds each scene runs. */
const LENGTH: Record<StoryScene, number> = { place: 5.2, tap: 10, sense: 10.5 };
/** Moments the page's labels wait for, in seconds into their scene. */
export const CUE = { landed: 1.85, tapped: 1.95, sensed: 2.15 };
/** What reduced motion shows: one telling frame from each. */
const STILL: Record<StoryScene, number> = { place: 4.8, tap: 7, sense: 3.9 };

export type StoryFrame = {
  scene: StoryScene;
  t: number;
  /** How long this scene runs, in seconds. */
  length: number;
  /** 0 to 1: how much of the picture shows. Dips when the story cuts rather than flows. */
  veil: number;
  /** The top of the tag on the canvas, where its callout stands. */
  tag: [number, number];
  /** The phone's front face on the canvas: its top left, top right and bottom left corners. Null when there is no phone. */
  phone: [number, number][] | null;
};

export type StoryOptions = {
  canvas: HTMLCanvasElement;
  design: TagDesign;
  isDark: boolean;
  accent: string;
  reducedMotion: boolean;
  onFrame: (f: StoryFrame) => void;
  onReady: () => void;
  onFail: () => void;
};
export type Story = {
  go: (scene: StoryScene) => void;
  setTheme: (isDark: boolean, accent: string) => void;
  /** Hold the phone up for as long as its recording runs. */
  setWatch: (seconds: number) => void;
  setRunning: (on: boolean) => void;
  resize: () => void;
  /** Draw one exact moment. For tests. */
  seek: (scene: StoryScene, t: number) => void;
  dispose: () => void;
};

const DEG = Math.PI / 180;
const MODEL = "leg-extension-machine";
const MACHINE_NAME = "Leg Extension";
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

// The machine, measured off its model.
const PLACARD = { x: 0.112, y: 1.23, z: 0.305, w: 0.5, h: 0.44, d: 0.016 }; // a shield over the tower's open side, the one the seat is on
/** The way the placard and the tag on it face: at the seat. */
const FACE = new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), -90 * DEG);
/** A step in the tag's own frame: to its right, up, and out from its face. */
const off = (right: number, up: number, out: number) => V(right, up, out).applyQuaternion(FACE);
const KNEE = V(0, 0.56, 0.32); // the axle the lever turns on
const SEAT_X = -0.27;
/** At rest, from the seat's centre line: the ankles behind the roller, the wrists at the grips. */
const ANKLE_AT = V(0.1, 0.2, 0.425);
const WRIST_AT = V(0.272, 0.7, 0.1);

// Tag and phone are drawn about twice life size, so they read from across the gym.
const TAG_H = 0.19;
const TAG_U = TAG_H / TAG_VB_H; // metres to a tag viewBox unit
const TAG_AT = V(PLACARD.x, 1.18, PLACARD.z).add(off(0, 0, PLACARD.d / 2 + 0.001));
const PHONE_H = 0.36;
const PHONE_W = (PHONE_H * 9) / 19.5;
const PHONE_D = 0.02;

const span = (t: number, a: number, b: number) => clamp01((t - a) / (b - a));
const smooth = (t: number) => t * t * (3 - 2 * t);
const lerp = THREE.MathUtils.lerp;

/* ------------------------------ Waves ------------------------------ */

const WAVES = 8;
const WAVE_LIFE = 3;
const REACH = 2.5;
/** When each layer of light leaves the tag, counted from the moment it senses someone, and how strong it is. */
const LAYERS: [number, number][] = [
  [0, 1], [0.28, 0.8], [0.56, 0.62], [0.84, 0.46],
  ...[2.5, 4.8, 7.1].flatMap((at): [number, number][] => [[at, 0.72], [at + 0.3, 0.5]]),
];

const waveUniforms = () => ({
  uWaves: { value: Array.from({ length: WAVES }, () => new THREE.Vector2(0, 0)) }, // radius, strength
  uWaveAt: { value: TAG_AT.clone() },
  uWaveColour: { value: new THREE.Color() },
});
type WaveUniforms = ReturnType<typeof waveUniforms>;

const WASH = /* glsl */ `
uniform vec2 uWaves[${WAVES}];
uniform vec3 uWaveAt;
uniform vec3 uWaveColour;
varying vec3 vWaveP;
// Light passing over a surface: a hard leading edge, a long soft tail behind it.
float waveWash() {
  float d = distance(vWaveP, uWaveAt);
  float sum = 0.0;
  for (int i = 0; i < ${WAVES}; i++) {
    float behind = uWaves[i].x - d;
    float band = behind > 0.0 ? exp(-behind / 0.13) : exp(behind / 0.012);
    sum += band * uWaves[i].y;
  }
  return clamp(sum, 0.0, 1.0);
}`;

/** Let the waves light a material up as they pass over it. */
function washed<M extends THREE.Material>(material: M, uniforms: WaveUniforms, amount: number, extra?: (s: THREE.WebGLProgramParametersWithUniforms) => void): M {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWaveP;")
      .replace("#include <project_vertex>", "#include <project_vertex>\nvWaveP = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${WASH}`)
      .replace("#include <tonemapping_fragment>", `gl_FragColor.rgb = mix(gl_FragColor.rgb, uWaveColour, waveWash() * ${amount.toFixed(2)});\n#include <tonemapping_fragment>`);
    extra?.(shader);
  };
  material.customProgramCacheKey = () => `wash:${amount}:${extra ? "dressed" : ""}`;
  return material;
}

// The waves in the air: shells of light, brightest at the rim, with a soft glow trailing
// inside it, torn into wisps that drift, and never quite round.
const NOISE = /* glsl */ `
float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}`;
const SHELL_VERT = /* glsl */ `
uniform float uTime;
uniform float uSeed;
varying vec3 vN;
varying vec3 vDir;
${NOISE}
void main() {
  vDir = normalize(position);
  vN = normalize(normalMatrix * normal);
  float swell = noise(vDir * 1.9 + vec3(uSeed * 5.0, uTime * 0.5, 0.0)) - 0.5;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position * (1.0 + 0.055 * swell), 1.0);
}`;
const SHELL_FRAG = /* glsl */ `
uniform vec3 uColour;
uniform float uStrength;
uniform float uTime;
uniform float uSeed;
varying vec3 vN;
varying vec3 vDir;
${NOISE}
void main() {
  float facing = abs(normalize(vN).z); // the camera has no perspective: straight at it is straight down z
  float edge = 1.0 - facing;
  float rim = pow(edge, 5.0);
  float trail = pow(edge, 1.7);
  // Wisps: noise bent by more noise, so it streams rather than blotches.
  vec3 p = vDir * 2.6 + vec3(uSeed * 7.0, uTime * 0.28, 0.0);
  vec3 bent = p + 1.3 * vec3(noise(p + 9.0), noise(p * 1.3 + 3.0), noise(p * 1.1));
  float wisp = noise(bent * 1.6) * 0.55 + noise(bent * 3.7) * 0.3 + noise(bent * 8.0) * 0.15;
  wisp = smoothstep(0.36, 0.74, wisp);
  float a = (rim * (0.5 + 0.7 * wisp) + trail * wisp * 0.42 + trail * 0.07 + 0.03 * wisp) * uStrength;
  gl_FragColor = vec4(uColour, clamp(a, 0.0, 1.0));
  #include <colorspace_fragment>
}`;

/* ------------------------------ Parts ------------------------------ */

/** The tag's outline as a shape, centred, in metres. Reads the same path the flat tag is drawn with. */
function tagShape(path: string) {
  const shape = new THREE.Shape();
  const at = (x: number, y: number): [number, number] => [(x - TAG_VB_W / 2) * TAG_U, (TAG_VB_H / 2 - y) * TAG_U];
  for (const [, cmd, args] of path.matchAll(/([MLQ])([^MLQZ]*)/g)) {
    const n = args.trim().split(/[\s,]+/).map(Number);
    if (cmd === "M") shape.moveTo(...at(n[0], n[1]));
    else if (cmd === "L") shape.lineTo(...at(n[0], n[1]));
    else shape.quadraticCurveTo(...at(n[0], n[1]), ...at(n[2], n[3]));
  }
  shape.closePath();
  return shape;
}

const loadImage = (src: string) =>
  new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });

/** The face of the tag, painted as RedprintTag draws it: the gym's colours, its logo, the Redprint mark. */
async function tagFace(design: TagDesign) {
  const [logo, mark] = await Promise.all([design.logoUrl ? loadImage(design.logoUrl) : null, loadImage("/logos/redprint-emblem.png")]);
  const c = document.createElement("canvas");
  c.width = TAG_VB_W;
  c.height = TAG_VB_H;
  const ctx = c.getContext("2d")!;
  const primary = normalizeHex(design.primary) ?? "#d83a3a";
  const g = ctx.createLinearGradient(0, 0, TAG_VB_W, TAG_VB_H);
  g.addColorStop(0, primary);
  g.addColorStop(1, normalizeHex(design.secondary ?? "") ?? darken(primary, 34));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.lineWidth = 12;
  ctx.strokeStyle = "rgba(0,0,0,0.35)";
  ctx.stroke(new Path2D(TAG_FACE_PATH));
  const ink = "#fff7f0";
  const draw = (img: HTMLImageElement | null, cx: number, cy: number, w: number, h: number, tint: boolean) => {
    if (!img) return;
    const k = Math.min(w / img.width, h / img.height);
    const [dw, dh] = [Math.round(img.width * k), Math.round(img.height * k)];
    const o = document.createElement("canvas");
    o.width = dw;
    o.height = dh;
    const octx = o.getContext("2d")!;
    octx.drawImage(img, 0, 0, dw, dh);
    if (tint) {
      octx.globalCompositeOperation = "source-in";
      octx.fillStyle = ink;
      octx.fillRect(0, 0, dw, dh);
    }
    ctx.drawImage(o, cx - dw / 2, cy - dh / 2);
  };
  draw(logo, TAG_VB_W / 2, TAG_VB_H * 0.53, TAG_VB_W * 0.52, TAG_VB_W * 0.42, design.logoTreatment === "white");
  draw(mark, TAG_VB_W / 2, TAG_VB_H * 0.83, TAG_VB_W * 0.095, TAG_VB_W * 0.095, true);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** A model part cut in two: the pieces (each a run of joined-up triangles) the test picks, and the rest. */
function split(geom: THREE.BufferGeometry, test: (centre: THREE.Vector3) => boolean) {
  const pos = geom.getAttribute("position");
  const ix = geom.index!;
  const root = Array.from({ length: pos.count }, (_, i) => i);
  const find = (i: number): number => {
    while (root[i] !== i) i = root[i] = root[root[i]];
    return i;
  };
  const at = new Map<string, number>();
  for (let i = 0; i < pos.count; i++) {
    const key = `${pos.getX(i).toFixed(4)},${pos.getY(i).toFixed(4)},${pos.getZ(i).toFixed(4)}`;
    const seen = at.get(key);
    if (seen === undefined) at.set(key, i);
    else root[find(i)] = find(seen);
  }
  for (let k = 0; k < ix.count; k += 3) {
    root[find(ix.getX(k))] = find(ix.getX(k + 1));
    root[find(ix.getX(k + 1))] = find(ix.getX(k + 2));
  }
  const boxes = new Map<number, THREE.Box3>();
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const r = find(i);
    if (!boxes.has(r)) boxes.set(r, new THREE.Box3());
    boxes.get(r)!.expandByPoint(v.fromBufferAttribute(pos, i));
  }
  const picked = new Map([...boxes].map(([r, box]) => [r, test(box.getCenter(new THREE.Vector3()))]));
  const lists: [number[], number[]] = [[], []];
  for (let k = 0; k < ix.count; k += 3) {
    lists[picked.get(find(ix.getX(k))) ? 0 : 1].push(ix.getX(k), ix.getX(k + 1), ix.getX(k + 2));
  }
  return lists.map((list) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", pos);
    g.setAttribute("normal", geom.getAttribute("normal"));
    g.setIndex(list);
    return g;
  });
}

/* ---------------------------- The person ---------------------------- */

/** They appear already on the seat, mid-set. In seconds into the scene. */
const APPEAR = [1.15, 2.05] as const;
const REP = 2.6;
const EXTEND = 64 * DEG; // how far the lever swings up
const extendAt = (t: number) => EXTEND * (0.5 - 0.5 * Math.cos((Math.max(0, t - 1.4) / REP) * Math.PI * 2));

function seated(swing: number): Pose {
  // The ankles go round the machine's axle with the roller, and the feet turn with the shins.
  const foot = (side: 1 | -1): Foot => {
    const at = ANKLE_AT.clone().setX(0).sub(KNEE).applyAxisAngle(V(1, 0, 0), -swing).add(KNEE);
    return { x: SEAT_X + ANKLE_AT.x * side, y: at.y, z: at.z, yaw: 0.06 * side, pitch: -0.12 - swing };
  };
  const hand = (side: 1 | -1) => V(SEAT_X + WRIST_AT.x * side, WRIST_AT.y, WRIST_AT.z);
  return { hips: V(SEAT_X, 0.65, -0.15), lean: -0.16, nod: 0.14, feet: [foot(1), foot(-1)], hands: [hand(1), hand(-1)], elbow: V(0.55, 0.1, -1), grip: 0.55 };
}

/* ------------------------------ The stage ------------------------------ */

type Shot = { target: THREE.Vector3; az: number; polar: number; height: number };

const axes = (az: number, polar: number) => {
  const dir = V(Math.sin(polar) * Math.sin(az), Math.cos(polar), Math.sin(polar) * Math.cos(az));
  const right = V(Math.cos(az), 0, -Math.sin(az));
  return { dir, right, up: new THREE.Vector3().crossVectors(dir, right) };
};

export function createStory(opts: StoryOptions): Story | null {
  const { canvas } = opts;
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  } catch (err) {
    console.error("[how it works] WebGL unavailable:", err);
    opts.onFail();
    return null;
  }
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0x000000, 0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 60);
  const disposables: { dispose: () => void }[] = [];
  const own = <T extends { dispose: () => void }>(x: T) => (disposables.push(x), x);
  const waves = waveUniforms();

  // Lights. The sun casts the one shadow.
  const hemi = new THREE.HemisphereLight();
  const sun = new THREE.DirectionalLight(0xffffff, 1);
  sun.position.set(-2.6, 6, 4.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -3.4, right: 3.4, top: 3, bottom: -3, near: 0.5, far: 16 });
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.012;
  sun.shadow.radius = 5;
  scene.add(hemi, sun);

  // The floor: the floor model's slab and metre grid, running on past every edge of the picture.
  const FLOOR = { x: 0, z: 0, w: 48, d: 48 };
  const slabTop = own(washed(new THREE.MeshBasicMaterial(), waves, 0.5));
  const slab = new THREE.Mesh(own(new THREE.PlaneGeometry(FLOOR.w, FLOOR.d)), slabTop);
  slab.rotation.x = -Math.PI / 2;
  slab.position.set(FLOOR.x, 0, FLOOR.z);
  scene.add(slab);
  const gridMinor = own(new THREE.LineBasicMaterial({ transparent: true, opacity: 0.07, depthWrite: false }));
  const gridMajor = own(new THREE.LineBasicMaterial({ transparent: true, opacity: 0.16, depthWrite: false }));
  [gridMinor, gridMajor].forEach((material, major) => {
    const p: number[] = [];
    const [x0, x1, z0, z1] = [FLOOR.x - FLOOR.w / 2, FLOOR.x + FLOOR.w / 2, FLOOR.z - FLOOR.d / 2, FLOOR.z + FLOOR.d / 2];
    const on = (k: number) => (k % 4 === 0) === Boolean(major);
    for (let k = Math.ceil(x0 * 4); k <= x1 * 4; k++) if (on(k)) p.push(k / 4, 0.002, z0, k / 4, 0.002, z1);
    for (let k = Math.ceil(z0 * 4); k <= z1 * 4; k++) if (on(k)) p.push(x0, 0.002, k / 4, x1, 0.002, k / 4);
    const g = own(new THREE.BufferGeometry());
    g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
    scene.add(new THREE.LineSegments(g, material));
  });
  const shadowMat = own(new THREE.ShadowMaterial({ depthWrite: false }));
  const shade = new THREE.Mesh(own(new THREE.PlaneGeometry(FLOOR.w, FLOOR.d)), shadowMat);
  shade.rotation.x = -Math.PI / 2;
  shade.position.set(FLOOR.x, 0.003, FLOOR.z);
  shade.receiveShadow = true;
  scene.add(shade);

  // The machine, with its lever and the lifted part of its stack loose.
  const matLight = own(washed(new THREE.MeshLambertMaterial(), waves, 0.85));
  const matDark = own(washed(new THREE.MeshLambertMaterial(), waves, 0.85));
  const machine = new THREE.Group();
  const lever = new THREE.Group();
  const stack = new THREE.Group();
  lever.position.copy(KNEE);
  machine.add(lever, stack);
  scene.add(machine);
  const solid = (geom: THREE.BufferGeometry, material: THREE.Material) => {
    const m = new THREE.Mesh(own(geom), material);
    m.castShadow = m.receiveShadow = true;
    return m;
  };
  const loadMachine = loader.loadAsync(`/equipment-models/models/${MODEL}.glb`).then((gltf) => {
    if (disposed) return;
    gltf.scene.updateMatrixWorld(true);
    [...gltf.scene.children].forEach((part) => {
      const model = mergeModel(part);
      // The rods and the stack stand in front of a panel: both go in the darker neutral, to show against it.
      const inside = /^(guide_rods|weight_stack)/.test(part.name);
      ([[model.light, inside ? matDark : matLight], [model.dark, matDark]] as const).forEach(([geom, material]) => {
        if (!geom) return;
        const moves = /^(moving_arm|pads)/.test(part.name) ? (c: THREE.Vector3) => c.y < 0.45 : /^weight_stack/.test(part.name) ? (c: THREE.Vector3) => c.y > 0.55 : null;
        if (!moves) {
          machine.add(solid(geom, material));
          return;
        }
        const [loose, fixed] = split(geom, moves);
        if (fixed.index!.count) machine.add(solid(fixed, material));
        if (!loose.index!.count) return;
        const mesh = solid(loose, material);
        if (part.name.startsWith("weight_stack")) stack.add(mesh);
        else {
          mesh.position.copy(KNEE).negate();
          lever.add(mesh);
        }
      });
    });
  });

  // The placard on the weight tower, where a machine carries its instructions: here, its tag. It faces the seat.
  const placardMat = own(washed(new THREE.MeshLambertMaterial(), waves, 0.85));
  const placard = solid(new RoundedBoxGeometry(PLACARD.w, PLACARD.h, PLACARD.d, 3, 0.008), placardMat);
  placard.position.set(PLACARD.x, PLACARD.y, PLACARD.z);
  placard.quaternion.copy(FACE);
  const titleCanvas = document.createElement("canvas");
  titleCanvas.width = 512;
  titleCanvas.height = 96;
  const titleTex = own(new THREE.CanvasTexture(titleCanvas));
  titleTex.colorSpace = THREE.SRGBColorSpace;
  titleTex.anisotropy = 8;
  const title = new THREE.Mesh(own(new THREE.PlaneGeometry(0.28, 0.0525)), own(new THREE.MeshBasicMaterial({ map: titleTex, transparent: true })));
  title.position.copy(placard.position).add(off(0, PLACARD.h / 2 - 0.06, PLACARD.d / 2 + 0.002));
  title.quaternion.copy(FACE);
  machine.add(placard, title);

  // The tag: a dark case, the face set in it, the button.
  const tag = new THREE.Group();
  const DEPTH = 0.016;
  const BEVEL = 0.005;
  const caseMat = own(washed(new THREE.MeshPhongMaterial({ color: "#3a3c42", specular: "#8a8f99", shininess: 40 }), waves, 0.4));
  const caseGeom = own(new THREE.ExtrudeGeometry(tagShape(TAG_PATH), { depth: DEPTH - 2 * BEVEL, bevelEnabled: true, bevelThickness: BEVEL, bevelSize: BEVEL * 0.8, bevelOffset: -BEVEL * 0.8, bevelSegments: 5, curveSegments: 14 }));
  caseGeom.translate(0, 0, BEVEL);
  const caseMesh = new THREE.Mesh(caseGeom, caseMat);
  caseMesh.castShadow = true;
  const faceGeom = own(new THREE.ShapeGeometry(tagShape(TAG_FACE_PATH), 14));
  const fp = faceGeom.getAttribute("position");
  const uv: number[] = [];
  for (let i = 0; i < fp.count; i++) uv.push(fp.getX(i) / (TAG_VB_W * TAG_U) + 0.5, fp.getY(i) / TAG_H + 0.5);
  faceGeom.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  const faceMat = own(washed(new THREE.MeshPhongMaterial({ specular: "#555555", shininess: 22 }), waves, 0.3));
  const face = new THREE.Mesh(faceGeom, faceMat);
  face.position.z = DEPTH + 0.0004;
  face.receiveShadow = true;
  const button = new THREE.Mesh(own(new THREE.SphereGeometry(TAG_BUTTON.r * TAG_U, 32, 20)), own(new THREE.MeshPhongMaterial({ color: "#17171a", specular: "#ffffff", shininess: 70 })));
  button.scale.z = 0.62;
  button.position.set(0, (TAG_VB_H / 2 - TAG_BUTTON.cy) * TAG_U, DEPTH);
  button.castShadow = true;
  tag.add(caseMesh, face, button);
  scene.add(tag);
  const loadFace = tagFace(opts.design).then((tex) => {
    if (disposed) return tex.dispose();
    faceMat.map = faceMat.emissiveMap = own(tex); // lit a little from within, so the colours hold in the dark
    faceMat.needsUpdate = true;
  });

  // Rings on the placard: when the tag lands, and when the phone reads it.
  const ringGeom = own(new THREE.RingGeometry(0.965, 1, 96));
  const rings = [0, 1, 2].map(() => {
    const material = own(new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    const mesh = new THREE.Mesh(ringGeom, material);
    mesh.position.copy(TAG_AT).add(off(0, 0, 0.004));
    mesh.quaternion.copy(FACE);
    mesh.renderOrder = 3;
    scene.add(mesh);
    return { mesh, material };
  });

  // The phone's body. Its screen is the page's own HTML, laid over the front face.
  const phone = new THREE.Group();
  const phoneShape = new THREE.Shape();
  const pr = (PHONE_W * 44) / 260;
  const [hw, hh] = [PHONE_W / 2, PHONE_H / 2];
  phoneShape.moveTo(-hw + pr, -hh).lineTo(hw - pr, -hh).absarc(hw - pr, -hh + pr, pr, -Math.PI / 2, 0, false);
  phoneShape.lineTo(hw, hh - pr).absarc(hw - pr, hh - pr, pr, 0, Math.PI / 2, false);
  phoneShape.lineTo(-hw + pr, hh).absarc(-hw + pr, hh - pr, pr, Math.PI / 2, Math.PI, false);
  phoneShape.lineTo(-hw, -hh + pr).absarc(-hw + pr, -hh + pr, pr, Math.PI, Math.PI * 1.5, false);
  const phoneGeom = own(new THREE.ExtrudeGeometry(phoneShape, { depth: PHONE_D - 0.006, bevelEnabled: true, bevelThickness: 0.003, bevelSize: 0.0025, bevelOffset: -0.0025, bevelSegments: 4, curveSegments: 16 }));
  phoneGeom.translate(0, 0, -PHONE_D + 0.003);
  const phoneMesh = new THREE.Mesh(phoneGeom, own(new THREE.MeshPhongMaterial({ color: "#2a2b30", specular: "#9aa0aa", shininess: 60 })));
  phoneMesh.castShadow = true;
  phone.add(phoneMesh);
  scene.add(phone);

  // The person: a figure of glass, clear in the middle and bright at the edges. It stands for anyone.
  const figure = { uShow: { value: 0 }, uFigure: { value: new THREE.Color() }, uFill: { value: 0.17 } };
  const figureMat = own(
    washed(new THREE.MeshLambertMaterial({ transparent: true, depthWrite: false }), waves, 0.5, (shader) => {
      Object.assign(shader.uniforms, figure);
      shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nuniform vec3 uFigure;\nuniform float uShow, uFill;").replace(
        "#include <opaque_fragment>",
        /* glsl */ `float edge = 1.0 - abs(normalize(vNormal).z);
        gl_FragColor = vec4(uFigure, (uFill + (1.0 - uFill) * pow(edge, 1.6)) * uShow);`,
      );
    }),
  );
  const man = createMannequin(figureMat);
  disposables.push(man);
  scene.add(man.group);

  // The light: a shell for every wave that can be out at once, and a glow at the tag.
  const shellGeom = own(new THREE.SphereGeometry(1, 112, 72));
  const shells = Array.from({ length: WAVES }, (_, i) => {
    const material = own(
      new THREE.ShaderMaterial({
        uniforms: { uColour: waves.uWaveColour, uStrength: { value: 0 }, uTime: { value: 0 }, uSeed: { value: i } },
        vertexShader: SHELL_VERT,
        fragmentShader: SHELL_FRAG,
        transparent: true,
        depthWrite: false,
      }),
    );
    const mesh = new THREE.Mesh(shellGeom, material);
    mesh.position.copy(TAG_AT);
    mesh.renderOrder = 5;
    scene.add(mesh);
    return { mesh, material };
  });
  const gc = document.createElement("canvas");
  gc.width = gc.height = 128;
  const gctx = gc.getContext("2d")!;
  const gg = gctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  ([[0, 1], [0.18, 0.62], [0.45, 0.2], [1, 0]] as const).forEach(([at, a]) => gg.addColorStop(at, `rgba(255,255,255,${a})`));
  gctx.fillStyle = gg;
  gctx.fillRect(0, 0, 128, 128);
  const glowMat = own(new THREE.SpriteMaterial({ map: own(new THREE.CanvasTexture(gc)), transparent: true, depthWrite: false, depthTest: false }));
  const glow = new THREE.Sprite(glowMat);
  glow.position.copy(TAG_AT).add(off(0, 0, 0.03));
  glow.renderOrder = 6;
  scene.add(glow);

  let isDark = opts.isDark;
  let accentNow = opts.accent;
  const applyTheme = (dark: boolean, accent: string) => {
    isDark = dark;
    const c = PALETTE[dark ? "dark" : "light"];
    hemi.color.set(c.sky);
    hemi.groundColor.set(c.ground);
    hemi.intensity = c.hemi;
    sun.intensity = c.sun * 1.25;
    slabTop.color.set(c.slab);
    gridMinor.color.set(c.grid);
    gridMajor.color.set(c.grid);
    shadowMat.opacity = dark ? 0.55 : 0.16;
    matLight.color.set(c.light);
    matDark.color.set(c.dark);
    placardMat.color.set(dark ? "#2b3038" : "#f7f8fa");
    figure.uFigure.value.set(dark ? "#eaf1ff" : "#17181b"); // made of the same light as the waves
    figure.uFill.value = dark ? 0.17 : 0.3; // on white it needs more body to it
    accentNow = accent;
    faceMat.emissive.set(dark ? "#8c8c8c" : "#3a3a3a");
    rings.forEach((r) => r.material.color.set(accent));
    // Silver-white light on black. On white it is the reverse: black.
    waves.uWaveColour.value.set(dark ? "#e3edff" : "#0b0b0c");
    glowMat.color.set(dark ? "#ffffff" : "#0b0b0c");
    const blending = dark ? THREE.AdditiveBlending : THREE.NormalBlending;
    shells.forEach((s) => (s.material.blending = blending));
    glowMat.blending = blending;
    const ctx = titleCanvas.getContext("2d")!;
    ctx.clearRect(0, 0, 512, 96);
    ctx.fillStyle = dark ? "rgba(255,255,255,0.82)" : "rgba(18,16,15,0.8)";
    ctx.font = `800 58px ${getComputedStyle(document.body).fontFamily || "sans-serif"}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(MACHINE_NAME, 256, 50);
    titleTex.needsUpdate = true;
  };
  applyTheme(opts.isDark, opts.accent);

  /* Camera. Shots are worked out for the canvas as it is now. */
  let W = 1;
  let H = 1;
  /** The shot that holds all the points, with `pad` px kept clear all round and `top` more above. */
  const fit = (points: THREE.Vector3[], az: number, polar: number, pad: number, top: number): Shot => {
    const { right, up } = axes(az, polar);
    const r = points.map((p) => p.dot(right));
    const u = points.map((p) => p.dot(up));
    const [r0, r1, u0, u1] = [Math.min(...r), Math.max(...r), Math.min(...u), Math.max(...u)];
    const unit = Math.max((u1 - u0) / Math.max(80, H - pad * 2 - top), (r1 - r0) / Math.max(80, W - pad * 2));
    return {
      target: new THREE.Vector3().addScaledVector(right, (r0 + r1) / 2).addScaledVector(up, (u0 + u1) / 2 + (top / 2) * unit),
      az,
      polar,
      height: unit * H,
    };
  };
  const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) =>
    [x0, x1].flatMap((x) => [y0, y1].flatMap((y) => [z0, z1].map((z) => V(x, y, z))));
  const MACHINE = box(-0.63, 0.63, 0, 1.62, -0.63, 0.7);
  const close = (target: THREE.Vector3, size: number, az: number, polar: number, fill: number): Shot => ({
    target,
    az,
    polar,
    height: Math.max(size / fill, ((size * 0.9) / 0.66) * (H / W)),
  });
  /** From one shot to another. Zooms hold onto the smaller of the two, so it never slides out of frame. */
  const blend = (a: Shot, b: Shot, k: number): Shot => {
    const height = a.height * (b.height / a.height) ** k;
    const near = Math.abs(a.height - b.height) < 0.05 * a.height ? k : (height - a.height) / (b.height - a.height);
    return { target: a.target.clone().lerp(b.target, near), az: lerp(a.az, b.az, k), polar: lerp(a.polar, b.polar, k), height };
  };

  // Where the tag starts: above the machine and out past the seat, nothing but floor behind it.
  const FLOAT = V(-1.15, 2.6, 0.75);
  const TAP_AT = TAG_AT.clone().add(off(0.035, -0.165, 0.062));
  // Where the phone is held to watch: out past the seat, clear of the machine.
  const VIEW_AT = TAG_AT.clone().add(off(0.06, -0.12, 1.05));
  const turned = (x: number, y: number, z: number) => FACE.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(x * DEG, y * DEG, z * DEG)));
  const tapTurn = turned(-11, -5, -7);
  const fromTurn = turned(-35, -48, -26);

  const homeShot = (az: number) => fit(MACHINE, az, 62 * DEG, 22, 26);
  const phoneShot = (): Shot => {
    const fill = Math.min(0.9, (H - 48) / H);
    const [az, polar] = [-77 * DEG, 78 * DEG];
    const height = Math.max(PHONE_H / fill, ((PHONE_W / 0.72) * H) / W);
    // On a narrow stage the phone stands left of centre, to leave room beside it for its note.
    const aside = W < 480 ? (40 / H) * height : 0;
    return { target: VIEW_AT.clone().addScaledVector(axes(az, polar).right, aside), az, polar, height };
  };
  const cameraAt = (id: StoryScene, t: number): Shot => {
    if (id === "place") {
      const k = easeInOut(span(t, 0.35, 2));
      const orbit = lerp(-40, -60, easeInOut(span(t, 0.2, LENGTH.place))) * DEG;
      return blend(close(tagAt(id, t).pos, TAG_H, orbit, 70 * DEG, 0.44), homeShot(orbit), k);
    }
    if (id === "tap") {
      const start = homeShot(-60 * DEG);
      const near = close(TAG_AT.clone().add(off(0.05, -0.08, 0)), 0.5, -66 * DEG, 70 * DEG, 0.52);
      const k1 = easeInOut(span(t, 0, 1.75));
      const k2 = easeInOut(span(t, 2.25, 3.9));
      return k2 > 0 ? blend(blend(start, near, k1), phoneShot(), k2) : blend(start, near, k1);
    }
    const wide = fit(MACHINE, lerp(-64, -48, smooth(span(t, 0, LENGTH.sense))) * DEG, 63 * DEG, 22, 32);
    return blend(phoneShot(), wide, easeInOut(span(t, 0.2, 1.9)));
  };

  const tagAt = (id: StoryScene, t: number): { pos: THREE.Vector3; turn: THREE.Quaternion; squash: number } => {
    const still = FACE.clone();
    if (id !== "place") return { pos: TAG_AT.clone(), turn: still, squash: 1 };
    const down = easeInOut(span(t, 0.35, 1.55));
    const push = span(t, 1.5, CUE.landed) ** 2;
    const pos = FLOAT.clone().lerp(TAG_AT.clone().add(off(0, 0, 0.34)), down).lerp(TAG_AT, push);
    // Turned to the camera, with a slight swing, then square to the placard.
    const facing = new THREE.Quaternion().setFromEuler(new THREE.Euler(-14 * DEG, (-30 - 14 * t) * DEG, 4 * DEG));
    const squash = 1 - 0.3 * Math.exp(-((t - CUE.landed) ** 2) / 0.004);
    return { pos, turn: facing.slerp(still, easeInOut(span(t, 0.5, 1.55))), squash };
  };

  const phoneAt = (id: StoryScene, t: number, shot: Shot): { pos: THREE.Vector3; turn: THREE.Quaternion } | null => {
    const { dir, right, up } = axes(shot.az, shot.polar);
    const facing = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, dir));
    if (id === "tap") {
      const start = TAG_AT.clone().add(off(1.27, -0.93, 1.47));
      const hover = TAP_AT.clone().add(off(0.05, -0.05, 0.24));
      const inK = smooth(span(t, 0.15, 1.5));
      const pos = start.lerp(hover, 1 - (1 - inK) ** 1.6);
      const turn = fromTurn.clone().slerp(tapTurn, inK);
      const touch = smooth(span(t, 1.5, CUE.tapped)) - 0.45 * smooth(span(t, 2.05, 2.5));
      pos.lerp(TAP_AT, touch);
      const out = easeInOut(span(t, 2.2, 3.7));
      return { pos: pos.lerp(VIEW_AT, out), turn: turn.slerp(facing, out) };
    }
    if (id === "sense" && t < 0.75) return { pos: VIEW_AT.clone().addScaledVector(up, -0.95 * span(t, 0, 0.75) ** 2), turn: facing };
    return null;
  };

  const lengths = { ...LENGTH };
  let sceneId: StoryScene = "place";
  let t = 0;
  let clock = 0;
  let veil = 0;
  let next: StoryScene | null = null; // where to cut to once the veil is down
  let ready = false;
  let disposed = false;

  const update = () => {
    const shot = cameraAt(sceneId, t);

    const tg = tagAt(sceneId, t);
    tag.position.copy(tg.pos);
    tag.quaternion.copy(tg.turn);
    tag.scale.set(1, 1, tg.squash);

    const ph = phoneAt(sceneId, t, shot);
    phone.visible = ph !== null;
    if (ph) {
      phone.position.copy(ph.pos);
      phone.quaternion.copy(ph.turn);
    }

    // Rings: one when the tag lands, two when the phone reads it.
    rings.forEach(({ mesh, material }, i) => {
      const at = sceneId === "place" ? CUE.landed + i * 0.16 : sceneId === "tap" ? CUE.tapped - 0.05 + i * 0.2 : 1e9;
      const k = span(t, at, at + 1);
      const on = k > 0 && k < 1;
      mesh.visible = on;
      if (!on) return;
      mesh.scale.setScalar(lerp(0.09, 0.36 - i * 0.05, 1 - (1 - k) ** 3));
      material.opacity = 0.9 * (1 - k) ** 1.6;
    });

    // The person, the lever they push, the weight that lifts.
    const here = sceneId === "sense" && t > APPEAR[0];
    man.group.visible = here;
    const swing = sceneId === "sense" ? extendAt(t) : 0;
    if (here) {
      man.pose(seated(swing));
      figure.uShow.value = smooth(span(t, ...APPEAR));
    }
    lever.rotation.x = -swing;
    stack.position.y = (swing / EXTEND) * 0.22;

    // The light.
    const since = sceneId === "sense" ? t - CUE.sensed : -1;
    const out = LAYERS.filter(([at]) => since > at && since < at + WAVE_LIFE).slice(-WAVES);
    for (let i = 0; i < WAVES; i++) {
      const layer = out[i];
      const { mesh, material } = shells[i];
      mesh.visible = Boolean(layer);
      if (!layer) {
        waves.uWaves.value[i].set(0, 0);
        continue;
      }
      const age = (since - layer[0]) / WAVE_LIFE;
      const radius = 0.06 + REACH * (1 - (1 - age) ** 2.2);
      const strength = layer[1] * (1 - age) ** 1.5 * Math.min(1, age * 14);
      waves.uWaves.value[i].set(radius, strength * 0.85);
      mesh.scale.setScalar(radius);
      material.uniforms.uStrength.value = strength * (isDark ? 1 : 0.8);
      material.uniforms.uTime.value = clock;
      material.uniforms.uSeed.value = layer[0];
    }
    // The glow swells as each burst leaves.
    const flash = since < 0 ? 0 : LAYERS.reduce((sum, [at, k]) => (since >= at ? sum + k * Math.exp(-(since - at) * 2.6) : sum), 0);
    glow.visible = since >= 0;
    glowMat.opacity = Math.min(1, 0.22 + 0.7 * flash) * Math.min(1, since * 8) * (isDark ? 1 : 0.75);
    glow.scale.setScalar(0.42 + 0.5 * Math.min(1.4, flash));

    const { dir } = axes(shot.az, shot.polar);
    camera.position.copy(shot.target).addScaledVector(dir, 20);
    camera.up.set(0, 1, 0);
    camera.lookAt(shot.target);
    const half = shot.height / 2;
    camera.top = half;
    camera.bottom = -half;
    camera.left = (-half * W) / H;
    camera.right = (half * W) / H;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  };

  const scratch = new THREE.Vector3();
  const project = (x: number, y: number, z: number): [number, number] => {
    scratch.set(x, y, z).project(camera);
    return [((scratch.x + 1) / 2) * W, ((1 - scratch.y) / 2) * H];
  };
  const corner = (x: number, y: number) => {
    const p = V(x * hw, y * hh, 0.0005).applyQuaternion(phone.quaternion).add(phone.position);
    return project(p.x, p.y, p.z);
  };
  const draw = () => {
    update();
    renderer.render(scene, camera);
    opts.onFrame({ scene: sceneId, t, length: lengths[sceneId], veil: ready ? veil : 0, tag: project(TAG_AT.x, TAG_AT.y + TAG_H * 0.44, TAG_AT.z), phone: phone.visible ? [corner(-1, 1), corner(1, 1), corner(-1, -1)] : null });
  };

  Promise.all([loadMachine, loadFace, document.fonts?.ready]).then(
    () => {
      if (disposed) return;
      ready = true;
      applyTheme(isDark, accentNow); // the placard's lettering, now its font is in
      opts.onReady();
      draw();
    },
    (err) => {
      console.error("[how it works] the machine failed to load:", err);
      if (!disposed) opts.onFail();
    },
  );

  const VEIL = 0.32;
  const advance = (dt: number) => {
    if (!ready) return;
    clock += dt;
    if (next) {
      veil = Math.max(0, veil - dt / VEIL);
      if (veil > 0) return void (t += dt);
      sceneId = next;
      next = null;
      t = opts.reducedMotion ? STILL[sceneId] : 0;
      return;
    }
    veil = Math.min(1, veil + dt / VEIL);
    if (!opts.reducedMotion) t = Math.min(lengths[sceneId], t + dt);
  };
  if (opts.reducedMotion) t = STILL.place;

  let raf = 0;
  let last = 0;
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    const dt = last ? Math.min(0.25, (now - last) / 1000) : 0;
    last = now;
    advance(dt);
    draw();
  };
  const lost = (e: Event) => {
    e.preventDefault();
    cancelAnimationFrame(raf);
    opts.onFail();
  };
  canvas.addEventListener("webglcontextlost", lost);

  const story: Story = {
    go(id) {
      // Each scene starts where the one before it ends, so going forward by one needs no cut.
      const flows = STORY_SCENES.indexOf(id) === STORY_SCENES.indexOf(sceneId) + 1 && t >= lengths[sceneId] - 0.01;
      if (flows && !next) {
        sceneId = id;
        t = 0;
      } else next = id;
    },
    setTheme(dark, accent) {
      applyTheme(dark, accent);
      // Blending is compiled in.
      shells.forEach((s) => (s.material.needsUpdate = true));
      glowMat.needsUpdate = true;
    },
    setWatch(seconds) {
      lengths.tap = CUE.tapped + Math.min(30, Math.max(4, seconds));
    },
    setRunning(on) {
      cancelAnimationFrame(raf);
      raf = 0;
      last = 0;
      if (on) raf = requestAnimationFrame(frame);
    },
    resize() {
      W = Math.max(1, canvas.clientWidth);
      H = Math.max(1, canvas.clientHeight);
      const dpr = window.devicePixelRatio || 1;
      renderer.setPixelRatio(Math.min(dpr, W * H * dpr * dpr > 3.2e6 ? 1.5 : 2));
      renderer.setSize(W, H, false);
      draw();
    },
    seek(id, at) {
      sceneId = id;
      next = null;
      t = at;
      clock = at;
      veil = 1;
      draw();
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      canvas.removeEventListener("webglcontextlost", lost);
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
  story.resize();
  return story;
}
