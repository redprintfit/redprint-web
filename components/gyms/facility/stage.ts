import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { MODELS, type Facility, type Floor, type Machine } from "@/lib/gyms/facility/sample";
import { floorDensity, rampBytes } from "@/lib/gyms/facility/heat";

/*
 * The floor showcase's 3D stage (WebGL, three.js). Loaded as its own
 * chunk, only when the section is about to scroll into view.
 *
 * It draws what the web app's Equipment page draws (gym_website,
 * modules/Equipment/FacilityGL.js): floor slabs a storey apart, the
 * real equipment models, the usage heat under them, a glow under each
 * machine with a problem. Where the app's view is turned by hand and
 * redrawn on demand, this one is directed: it runs a loop of three
 * shots ("heat", "machine", "status") and tweens the camera, the heat
 * and the machines between them. The page lays its labels over the
 * canvas itself, from the projector handed to `onFrame`.
 *
 * World axes: x = plan x, z = plan y (down the plan), y up.
 */

export const STORY = 34;
export const STEM = 2.4;
const SLAB = 0.5;
const ISO_POLAR = Math.acos(1 / Math.sqrt(3));
const DEG = Math.PI / 180;

export type SceneId = "heat" | "machine" | "status";
export type Projector = (x: number, y: number, z: number) => [number, number];

export type StageOptions = {
  canvas: HTMLCanvasElement;
  facility: Facility;
  /** The machine the "machine" shot closes in on. */
  focus: Machine;
  isDark: boolean;
  accent: string;
  reducedMotion: boolean;
  /** CSS px on each side the model keeps clear: the docked panel, the labels, the legend. */
  inset: () => { l: number; r: number; t: number; b: number };
  /** After every drawn frame: place the page's labels. `clock` only runs while the stage does. */
  onFrame: (project: Projector, clock: number) => void;
  onReady: () => void;
  onFail: () => void;
};

export type Stage = {
  setScene: (id: SceneId, immediate?: boolean) => void;
  setTheme: (isDark: boolean, accent: string) => void;
  setRunning: (on: boolean) => void;
  resize: () => void;
  /** Advance by `dt` seconds and draw, outside the frame loop. */
  step: (dt: number) => void;
  dispose: () => void;
};

export const floorY = (floor: Floor) => (floor.level - 1) * STORY;
export const machineHeight = (m: Machine) => (MODELS[m.modelId]?.size || [1, 1, 1.4])[2];

// Surfaces drawn in the darker neutral; everything else in the lighter one.
const DARK_SURFACE = /rubber|pad|plate|grip|tread|belt|screen|cable|tire|kettlebell|dumbbell|ball|cradle|hole|rope|smoked|back_panel|dark/;

const PALETTE = {
  light: { light: "#e9ebef", dark: "#7b8290", slab: "#ffffff", slabSide: "#e2e0db", edge: "#a8a29e", fixture: "#d6d3d1", line: "#a8a29e", grid: "#1c1917", sky: 0xffffff, ground: 0x9aa0a8, hemi: 1.9, sun: 1.5 },
  dark: { light: "#8b93a1", dark: "#454d5a", slab: "#0c0c0d", slabSide: "#1a1a1c", edge: "#52525b", fixture: "#3f3f46", line: "#52525b", grid: "#ffffff", sky: 0xffffff, ground: 0x111111, hemi: 1.4, sun: 1.1 },
};
const TONE = {
  out_of_order: { dark: "#FF4D4D", light: "#DC2626" },
  open_issue: { dark: "#F5B544", light: "#D97706" },
  tag_alert: { dark: "#9CA3AF", light: "#6B7280" },
  in_service: { dark: "#34D399", light: "#16A34A" },
};

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const easeOutBack = (t: number) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));

const HEAT_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
// Density goes through the ramp here, per pixel, so the heat can grow:
// at a low gain the whole floor is the ramp's faint blue, and the busy
// spots climb through yellow to red as it rises.
const HEAT_FRAG = /* glsl */ `
uniform sampler2D uDensity;
uniform sampler2D uRamp;
uniform float uGain;
varying vec2 vUv;
void main() {
  float d = clamp(texture2D(uDensity, vUv).r * uGain, 0.0, 1.0);
  vec4 c = texture2D(uRamp, vec2(d * (255.0 / 256.0) + 0.5 / 256.0, 0.5));
  gl_FragColor = vec4(c.rgb, c.a);
  #include <colorspace_fragment>
}`;

type Merged = { light: THREE.BufferGeometry | null; dark: THREE.BufferGeometry | null };

/**
 * A model flattened to two geometries, its lighter and its darker
 * surfaces, in the model's own space. Every copy of a model is then one
 * instance of each, so the whole gym is a hundred-odd draw calls rather
 * than one per part of every machine.
 */
function mergeModel(root: THREE.Object3D): Merged {
  root.updateMatrixWorld(true);
  const bucket = () => ({ p: [] as number[], n: [] as number[], i: [] as number[] });
  const acc = { light: bucket(), dark: bucket() };
  const v = new THREE.Vector3();
  const nm = new THREE.Matrix3();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    const b = DARK_SURFACE.test(mat?.name || "") ? acc.dark : acc.light;
    const g = mesh.geometry;
    if (!g.getAttribute("normal")) g.computeVertexNormals();
    const pos = g.getAttribute("position");
    const nor = g.getAttribute("normal");
    const base = b.p.length / 3;
    nm.getNormalMatrix(mesh.matrixWorld);
    for (let k = 0; k < pos.count; k++) {
      v.fromBufferAttribute(pos, k).applyMatrix4(mesh.matrixWorld);
      b.p.push(v.x, v.y, v.z);
      v.fromBufferAttribute(nor, k).applyMatrix3(nm).normalize();
      b.n.push(v.x, v.y, v.z);
    }
    const flip = mesh.matrixWorld.determinant() < 0; // a mirrored part: keep its faces outward
    const count = g.index ? g.index.count : pos.count;
    for (let k = 0; k + 2 < count; k += 3) {
      const a = g.index ? g.index.getX(k) : k;
      const c = g.index ? g.index.getX(k + 1) : k + 1;
      const d = g.index ? g.index.getX(k + 2) : k + 2;
      if (flip) b.i.push(base + a, base + d, base + c);
      else b.i.push(base + a, base + c, base + d);
    }
  });
  const make = (b: ReturnType<typeof bucket>) => {
    if (!b.p.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(b.p, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(b.n, 3));
    g.setIndex(b.i);
    return g;
  };
  return { light: make(acc.light), dark: make(acc.dark) };
}

/*
 * Each model is fetched and flattened once for the page, however many
 * stages draw it (the showcase, and the small one in the features
 * grid). The geometries are shared: every renderer keeps its own GPU
 * copy, so a stage that goes away takes only its own with it. They are
 * never disposed here.
 */
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const merged = new Map<string, Promise<Merged | null>>();
function loadMerged(modelId: string): Promise<Merged | null> {
  let hit = merged.get(modelId);
  if (!hit) {
    hit = loader.loadAsync(`/equipment-models/models/${modelId}.glb`).then(
      (gltf) => mergeModel(gltf.scene),
      (err) => {
        console.error(`[floor showcase] model ${modelId} failed to load:`, err);
        merged.delete(modelId); // let a later stage try again
        return null;
      },
    );
    merged.set(modelId, hit);
  }
  return hit;
}

function slabMesh(floor: Floor, y: number) {
  const shape = new THREE.Shape(floor.outline.map(([x, z]) => new THREE.Vector2(x, -z)));
  const geom = new THREE.ExtrudeGeometry(shape, { depth: SLAB, bevelEnabled: false });
  geom.rotateX(-Math.PI / 2);
  geom.translate(0, y - SLAB, 0);
  return geom;
}

/** A line every metre, a stronger one every five, cut to the floor's outline. */
function gridLines(floor: Floor, y: number) {
  const pts = floor.outline;
  const minor: number[] = [];
  const major: number[] = [];
  const crossings = (at: number, axis: "x" | "z") => {
    const hits: number[] = [];
    pts.forEach(([x1, z1], i) => {
      const [x2, z2] = pts[(i + 1) % pts.length];
      const [a1, b1, a2, b2] = axis === "x" ? [x1, z1, x2, z2] : [z1, x1, z2, x2];
      if (a1 <= at !== a2 <= at) hits.push(b1 + ((at - a1) * (b2 - b1)) / (a2 - a1));
    });
    return hits.sort((p, q) => p - q);
  };
  (["x", "z"] as const).forEach((axis) => {
    const values = pts.map((p) => (axis === "x" ? p[0] : p[1]));
    for (let k = Math.ceil(Math.min(...values)); k <= Math.floor(Math.max(...values)); k++) {
      // Nudged off the whole metre so a line never lies along a wall and gets counted as crossing it twice.
      const hits = crossings(k + 1e-4, axis);
      const out = k % 5 === 0 ? major : minor;
      for (let i = 0; i + 1 < hits.length; i += 2) {
        if (axis === "x") out.push(k, y, hits[i], k, y, hits[i + 1]);
        else out.push(hits[i], y, k, hits[i + 1], y, k);
      }
    }
  });
  return { minor, major };
}

let glowTexture: THREE.CanvasTexture | null = null;
function glow() {
  if (glowTexture) return glowTexture;
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.4, "rgba(255,255,255,0.75)");
  g.addColorStop(0.75, "rgba(255,255,255,0.18)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  glowTexture = new THREE.CanvasTexture(c);
  glowTexture.colorSpace = THREE.SRGBColorSpace;
  return glowTexture;
}

type Shot = { target: THREE.Vector3; az: number; polar: number; height: number; drift: number };

export function createStage(opts: StageOptions): Stage | null {
  const { canvas, facility, focus } = opts;
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  } catch (err) {
    console.error("[floor showcase] WebGL unavailable:", err);
    opts.onFail();
    return null;
  }
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -2000, 2000);
  let isDark = opts.isDark;
  let colours = PALETTE[isDark ? "dark" : "light"];
  const floors = [...facility.floors].sort((a, b) => a.level - b.level);
  const floorById = new Map(floors.map((f) => [f.id, f]));
  const yOfMachine = (m: Machine) => floorY(floorById.get(m.floorId)!);
  const disposables: { dispose: () => void }[] = [];
  const own = <T extends { dispose: () => void }>(x: T) => (disposables.push(x), x);

  // Lights.
  const hemi = new THREE.HemisphereLight(colours.sky, colours.ground, colours.hemi);
  const sun = new THREE.DirectionalLight(0xffffff, colours.sun);
  sun.position.set(-2, 6, 4);
  scene.add(hemi, sun);

  // Floors: slab, grid, fixtures, the dotted drop lines from the upper floor's corners.
  const slabTop = own(new THREE.MeshBasicMaterial({ color: colours.slab, side: THREE.DoubleSide }));
  const slabSide = own(new THREE.MeshBasicMaterial({ color: colours.slabSide, side: THREE.DoubleSide }));
  const edgeMat = own(new THREE.LineBasicMaterial({ color: colours.edge }));
  const gridMinor = own(new THREE.LineBasicMaterial({ color: colours.grid, transparent: true, opacity: 0.06, depthWrite: false }));
  const gridMajor = own(new THREE.LineBasicMaterial({ color: colours.grid, transparent: true, opacity: 0.15, depthWrite: false }));
  const fixtureMat = own(new THREE.MeshLambertMaterial({ color: colours.fixture }));
  const doorMat = own(new THREE.MeshBasicMaterial({ color: isDark ? "#d4d4d8" : "#3f3f46" }));
  const dropMat = own(new THREE.LineDashedMaterial({ color: colours.line, dashSize: 0.3, gapSize: 0.45 }));
  const rampTex = own(new THREE.DataTexture(rampBytes(256), 256, 1, THREE.RGBAFormat));
  rampTex.colorSpace = THREE.SRGBColorSpace;
  rampTex.magFilter = rampTex.minFilter = THREE.LinearFilter;
  rampTex.needsUpdate = true;
  const heatMats: THREE.ShaderMaterial[] = [];

  floors.forEach((f) => {
    const y = floorY(f);
    const geom = own(slabMesh(f, y));
    scene.add(new THREE.Mesh(geom, [slabTop, slabSide]));
    scene.add(new THREE.LineSegments(own(new THREE.EdgesGeometry(geom)), edgeMat));
    const { minor, major } = gridLines(f, y + 0.005);
    ([[minor, gridMinor], [major, gridMajor]] as const).forEach(([positions, material]) => {
      const g = own(new THREE.BufferGeometry());
      g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      const lines = new THREE.LineSegments(g, material);
      lines.renderOrder = -2;
      scene.add(lines);
    });
    f.fixtures.forEach((fx) => {
      if (fx.kind === "entrance") {
        const dx = fx.to[0] - fx.from[0];
        const dz = fx.to[1] - fx.from[1];
        const bar = new THREE.Mesh(own(new THREE.BoxGeometry(Math.hypot(dx, dz), 0.06, 0.32)), doorMat);
        bar.position.set((fx.from[0] + fx.to[0]) / 2, y + 0.03, (fx.from[1] + fx.to[1]) / 2);
        bar.rotation.y = -Math.atan2(dz, dx);
        scene.add(bar);
      } else if (fx.kind === "stairs") {
        const STEPS = 12;
        const run = fx.d / STEPS;
        for (let i = 0; i < STEPS; i++) {
          const h = (2.2 * (i + 1)) / STEPS;
          const g = own(new THREE.BoxGeometry(fx.w, h, run));
          const step = new THREE.Mesh(g, fixtureMat);
          step.position.set(fx.x, y + h / 2, fx.y + fx.d / 2 - run * (i + 0.5));
          scene.add(step);
          const outline = new THREE.LineSegments(own(new THREE.EdgesGeometry(g)), edgeMat);
          outline.position.copy(step.position);
          scene.add(outline);
        }
      } else {
        const box = new THREE.Mesh(own(new THREE.BoxGeometry(fx.w, 1.05, fx.d)), fixtureMat);
        box.position.set(fx.x, y + 1.05 / 2, fx.y);
        scene.add(box);
      }
    });
    if (f !== floors[0]) {
      f.outline.forEach(([x, z]) => {
        const g = own(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x, y - SLAB, z), new THREE.Vector3(x, floorY(floors[0]), z)]));
        const line = new THREE.Line(g, dropMat);
        line.computeLineDistances();
        scene.add(line);
      });
    }

    // The heat. Half floats, so the long feathered edge has no steps in it.
    const density = floorDensity(f, facility.machines.filter((m) => m.floorId === f.id));
    const half = new Uint16Array(density.W * density.H);
    for (let row = 0; row < density.H; row++) {
      for (let x = 0; x < density.W; x++) {
        half[(density.H - 1 - row) * density.W + x] = THREE.DataUtils.toHalfFloat(density.data[row * density.W + x]);
      }
    }
    const tex = own(new THREE.DataTexture(half, density.W, density.H, THREE.RedFormat, THREE.HalfFloatType));
    tex.magFilter = tex.minFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    const mat = own(
      new THREE.ShaderMaterial({
        uniforms: { uDensity: { value: tex }, uRamp: { value: rampTex }, uGain: { value: 0 } },
        vertexShader: HEAT_VERT,
        fragmentShader: HEAT_FRAG,
        transparent: true,
        depthWrite: false,
      }),
    );
    heatMats.push(mat);
    const plane = new THREE.Mesh(own(new THREE.PlaneGeometry(density.w, density.h)), mat);
    plane.rotation.x = -Math.PI / 2;
    plane.position.set(density.w / 2, y + 0.03, density.h / 2);
    plane.renderOrder = -1; // before the machines: they are see-through over it
    scene.add(plane);
  });

  // Machines.
  const matLight = own(new THREE.MeshLambertMaterial({ color: colours.light, transparent: true }));
  const matDark = own(new THREE.MeshLambertMaterial({ color: colours.dark, transparent: true }));
  const heroLight = own(new THREE.MeshLambertMaterial({ color: opts.accent }));
  const heroDark = own(new THREE.MeshLambertMaterial({ color: colours.dark }));
  type Batch = { meshes: THREE.InstancedMesh[]; machines: Machine[] };
  const batches: Batch[] = [];
  const hero = new THREE.Group();
  hero.visible = false;
  scene.add(hero);
  // The ring round the chosen machine, and a second one that keeps pinging outward.
  const ringMat = own(new THREE.MeshBasicMaterial({ color: opts.accent, transparent: true, depthWrite: false, opacity: 0.95, side: THREE.DoubleSide }));
  const pingMat = own(new THREE.MeshBasicMaterial({ color: opts.accent, transparent: true, depthWrite: false, opacity: 0, side: THREE.DoubleSide }));
  const ringGeom = own(new THREE.RingGeometry(0.47, 0.5, 72));
  const focusSize = MODELS[focus.modelId]?.size || [1, 1, 1.4];
  const focusSpan = Math.max(focusSize[0], focusSize[1]) + 1.6;
  const ring = new THREE.Mesh(ringGeom, ringMat);
  const ping = new THREE.Mesh(ringGeom, pingMat);
  [ring, ping].forEach((r) => {
    r.rotation.x = -Math.PI / 2;
    r.position.set(focus.x, yOfMachine(focus) + 0.05, focus.y);
    r.renderOrder = 2;
    r.visible = false;
    scene.add(r);
  });
  ring.scale.setScalar(focusSpan);

  // Machines pop in outward from the front door, the upper floor a beat after the lower.
  const door = floors[0].fixtures.find((fx) => fx.kind === "entrance");
  const doorAt = door && door.kind === "entrance" ? [(door.from[0] + door.to[0]) / 2, (door.from[1] + door.to[1]) / 2] : [0, 0];
  const far = Math.max(...facility.machines.map((m) => Math.hypot(m.x - doorAt[0], m.y - doorAt[1])));
  const delayOf = (m: Machine) => 0.9 * (Math.hypot(m.x - doorAt[0], m.y - doorAt[1]) / far) + (floorById.get(m.floorId)!.level - 1) * 0.35;
  const INTRO = 2.0; // seconds until the last machine has landed

  let disposed = false;
  let ready = false;
  let readyAt = 0;
  const byModel = new Map<string, Machine[]>();
  facility.machines.forEach((m) => byModel.set(m.modelId, [...(byModel.get(m.modelId) || []), m]));
  Promise.all(
    [...byModel].map(([modelId, machines]) =>
      loadMerged(modelId).then((model) => {
          if (disposed || !model) return;
          const batch: Batch = { meshes: [], machines };
          ([[model.light, matLight], [model.dark, matDark]] as const).forEach(([geom, material]) => {
            if (!geom) return;
            const mesh = new THREE.InstancedMesh(geom, material, machines.length);
            mesh.frustumCulled = false; // one bounding sphere can't speak for copies all over the floor
            mesh.count = 0; // nothing until the intro places them
            scene.add(mesh);
            batch.meshes.push(mesh);
          });
          batches.push(batch);
          if (modelId === focus.modelId) {
            if (model.light) hero.add(new THREE.Mesh(model.light, heroLight));
            if (model.dark) hero.add(new THREE.Mesh(model.dark, heroDark));
            hero.position.set(focus.x, yOfMachine(focus), focus.y);
            hero.rotation.y = -(focus.rotation * DEG);
          }
        }),
    ),
  ).then(() => {
    if (disposed) return;
    ready = true;
    readyAt = clock;
    opts.onReady();
  });

  // A glow on the floor under every machine with something wrong.
  const alerts = facility.machines.filter((m) => m.condition !== "in_service");
  const halos = alerts.map((m) => {
    const size = MODELS[m.modelId]?.size || [1, 1, 1.4];
    const span = Math.max(size[0], size[1]) + 1.4;
    const material = own(new THREE.MeshBasicMaterial({ map: glow(), color: TONE[m.condition][isDark ? "dark" : "light"], transparent: true, depthWrite: false, opacity: 0 }));
    const mesh = new THREE.Mesh(own(new THREE.PlaneGeometry(span, span)), material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(m.x, yOfMachine(m) + 0.04, m.y);
    mesh.renderOrder = 1;
    scene.add(mesh);
    return { m, material, mesh };
  });

  // Camera: three shots, each framed to the canvas as it is now.
  let W = 1;
  let H = 1;
  const basis = (az: number, polar: number) => {
    const dir = new THREE.Vector3(Math.sin(polar) * Math.sin(az), Math.cos(polar), Math.sin(polar) * Math.cos(az));
    const right = new THREE.Vector3(Math.cos(az), 0, -Math.sin(az));
    const up = new THREE.Vector3().crossVectors(dir, right);
    return { dir, right, up };
  };
  // What the wide shots frame: every corner of every floor, at the floor and at head height,
  // rather than one box round the lot (which is mostly air for an L-shaped floor under a
  // smaller mezzanine, and would leave the model small in the canvas).
  const HEADROOM = 2.4;
  const wholePoints: THREE.Vector3[] = [];
  floors.forEach((f) =>
    f.outline.forEach(([x, z]) => wholePoints.push(new THREE.Vector3(x, floorY(f), z), new THREE.Vector3(x, floorY(f) + HEADROOM, z))),
  );
  const fit = (points: THREE.Vector3[], az: number, polar: number, pad: number, drift: number): Shot => {
    const { right, up } = basis(az, polar);
    let minR = Infinity;
    let maxR = -Infinity;
    let minU = Infinity;
    let maxU = -Infinity;
    points.forEach((p) => {
      const r = p.dot(right);
      const v = p.dot(up);
      minR = Math.min(minR, r);
      maxR = Math.max(maxR, r);
      minU = Math.min(minU, v);
      maxU = Math.max(maxU, v);
    });
    // Any point that projects to the middle of those extents will do as the target.
    const target = new THREE.Vector3().addScaledVector(right, (minR + maxR) / 2).addScaledVector(up, (minU + maxU) / 2);
    // World units to a pixel, so the points fit what the insets leave; `height` is the whole canvas's.
    const { l, r, t, b } = opts.inset();
    const u = Math.max((maxU - minU) / Math.max(80, H - t - b), (maxR - minR) / Math.max(80, W - l - r)) * (1 + pad);
    return { target, az, polar, height: u * H, drift };
  };
  const shotFor = (id: SceneId): Shot => {
    const still = opts.reducedMotion ? 0 : 1;
    if (id === "machine") {
      const y = yOfMachine(focus);
      const r = 6.5;
      const round = [-1, 1].flatMap((sx) => [-1, 1].flatMap((sz) => [0, 3].map((dy) => new THREE.Vector3(focus.x + sx * r, y + dy, focus.y + sz * r))));
      return fit(round, 22 * DEG, 58 * DEG, 0, 10 * DEG * still);
    }
    if (id === "status") return fit(wholePoints, 58 * DEG, 52 * DEG, 0.03, 4 * DEG * still);
    return fit(wholePoints, 45 * DEG, ISO_POLAR, 0.03, 5 * DEG * still);
  };

  let sceneId: SceneId = "heat";
  let from = shotFor(sceneId);
  let to = from;
  let tweenAt = -100;
  const TWEEN = 1.9;
  // Eased toward their goals every frame, so a change of scene mid-move never jumps.
  let heatK = 0; // the heat's gain
  let statusK = 0; // the status glows
  let heroK = 0; // the chosen machine's highlight
  let clock = 0;
  let introDone = false;
  let heroShown = false;

  const matrix = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const yAxis = new THREE.Vector3(0, 1, 0);
  const place = (batch: Batch, i: number, scale: number) => {
    const m = batch.machines[i];
    quat.setFromAxisAngle(yAxis, -(m.rotation * DEG));
    matrix.compose(new THREE.Vector3(m.x, yOfMachine(m), m.y), quat, new THREE.Vector3(scale, scale, scale));
    batch.meshes.forEach((mesh) => mesh.setMatrixAt(i, matrix));
  };
  const placeAll = (t: number) => {
    batches.forEach((batch) => {
      batch.machines.forEach((m, i) => {
        const k = opts.reducedMotion ? 1 : clamp01((t - delayOf(m)) / 0.55);
        const hidden = heroShown && m.id === focus.id;
        place(batch, i, hidden ? 0.0001 : k <= 0 ? 0.0001 : easeOutBack(k));
      });
      batch.meshes.forEach((mesh) => {
        mesh.count = batch.machines.length;
        mesh.instanceMatrix.needsUpdate = true;
      });
    });
  };

  const update = (dt: number) => {
    clock += dt;
    const since = ready ? clock - readyAt : -1;

    // Machines landing, then once more to settle them exactly.
    if (ready && !introDone) {
      placeAll(since);
      if (since > INTRO || opts.reducedMotion) introDone = true;
    }

    // The heat waits for the machines; the highlight and the glows follow the scene.
    const heatGoal = ready && since > INTRO * 0.6 && sceneId !== "status" ? 1 : 0;
    const ease = (cur: number, goal: number, rate: number) => (opts.reducedMotion ? goal : cur + (goal - cur) * (1 - Math.exp(-dt * rate)));
    heatK = ease(heatK, heatGoal, heatGoal ? 1.5 : 3.2);
    statusK = ease(statusK, sceneId === "status" && introDone ? 1 : 0, 2.4);
    heroK = ease(heroK, sceneId === "machine" && introDone ? 1 : 0, 3);
    const breathe = opts.reducedMotion ? 1 : 1 + 0.035 * Math.sin(clock * 1.7);
    heatMats.forEach((mat) => (mat.uniforms.uGain.value = heatK * breathe));
    // See-through over the heat, solid once it has gone.
    matLight.opacity = matDark.opacity = 1 - 0.62 * clamp01(heatK);

    const showHero = heroK > 0.5 && hero.children.length > 0;
    if (showHero !== heroShown) {
      heroShown = showHero;
      hero.visible = ring.visible = ping.visible = showHero;
      if (introDone) placeAll(INTRO + 1);
    }
    if (heroShown) {
      const p = (clock * 0.55) % 1;
      ping.scale.setScalar(focusSpan * (1 + 0.9 * p));
      pingMat.opacity = 0.7 * (1 - p) ** 2;
    }

    halos.forEach(({ m, material }, i) => {
      const k = clamp01(statusK * 1.8 - i * 0.07);
      const pulse = m.condition === "out_of_order" && !opts.reducedMotion ? 0.82 + 0.18 * Math.sin(clock * 3.2 + i) : 1;
      material.opacity = (isDark ? 0.85 : 0.7) * k * pulse;
    });

    // Camera.
    const k = opts.reducedMotion ? 1 : easeInOut(clamp01((clock - tweenAt) / TWEEN));
    const az = from.az + (to.az - from.az) * k + (from.drift + (to.drift - from.drift) * k) * Math.sin(clock * 0.32);
    const polar = from.polar + (to.polar - from.polar) * k;
    const height = from.height + (to.height - from.height) * k;
    const target = from.target.clone().lerp(to.target, k);
    const { dir } = basis(az, polar);
    camera.position.copy(target).addScaledVector(dir, 400);
    camera.up.set(0, 1, 0);
    camera.lookAt(target);
    // The target sits in the middle of what the insets leave, not of the canvas.
    const u = height / H;
    const inset = opts.inset();
    const cx = inset.l + (W - inset.l - inset.r) / 2;
    const cy = inset.t + (H - inset.t - inset.b) / 2;
    camera.left = -cx * u;
    camera.right = (W - cx) * u;
    camera.top = cy * u;
    camera.bottom = -(H - cy) * u;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  };

  const scratch = new THREE.Vector3();
  const project: Projector = (x, y, z) => {
    scratch.set(x, y, z).project(camera);
    return [((scratch.x + 1) / 2) * W, ((1 - scratch.y) / 2) * H];
  };
  const draw = () => {
    renderer.render(scene, camera);
    opts.onFrame(project, clock);
  };

  let raf = 0;
  let last = 0;
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    // Capped only against a tab coming back from the background. A low cap would run the
    // stage in slow motion on a slow machine while the page's own labels kept real time.
    const dt = last ? Math.min(0.25, (now - last) / 1000) : 0;
    last = now;
    update(dt);
    draw();
  };

  const stage: Stage = {
    setScene(id, immediate) {
      if (id === sceneId && !immediate) return;
      // Start from wherever the camera is now, mid-move or not.
      const k = easeInOut(clamp01((clock - tweenAt) / TWEEN));
      from = {
        target: from.target.clone().lerp(to.target, k),
        az: from.az + (to.az - from.az) * k,
        polar: from.polar + (to.polar - from.polar) * k,
        height: from.height + (to.height - from.height) * k,
        drift: from.drift + (to.drift - from.drift) * k,
      };
      sceneId = id;
      to = shotFor(id);
      tweenAt = immediate ? -100 : clock;
      if (immediate) from = to;
    },
    setTheme(dark, accent) {
      isDark = dark;
      colours = PALETTE[dark ? "dark" : "light"];
      hemi.groundColor.set(colours.ground);
      hemi.intensity = colours.hemi;
      sun.intensity = colours.sun;
      slabTop.color.set(colours.slab);
      slabSide.color.set(colours.slabSide);
      edgeMat.color.set(colours.edge);
      gridMinor.color.set(colours.grid);
      gridMajor.color.set(colours.grid);
      fixtureMat.color.set(colours.fixture);
      doorMat.color.set(dark ? "#d4d4d8" : "#3f3f46");
      dropMat.color.set(colours.line);
      matLight.color.set(colours.light);
      matDark.color.set(colours.dark);
      heroDark.color.set(colours.dark);
      heroLight.color.set(accent);
      ringMat.color.set(accent);
      pingMat.color.set(accent);
      halos.forEach(({ m, material }) => material.color.set(TONE[m.condition][dark ? "dark" : "light"]));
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
      // Re-frame both ends of any move in flight to the new canvas.
      const moving = clock - tweenAt < TWEEN;
      to = shotFor(sceneId);
      if (!moving) from = to;
      update(0);
      draw();
    },
    step(dt) {
      update(dt);
      draw();
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      canvas.removeEventListener("webglcontextlost", lost);
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
      // Hand the GPU memory back now rather than whenever the canvas is collected:
      // a page can only hold a few WebGL contexts.
      renderer.forceContextLoss();
    },
  };

  const lost = (e: Event) => {
    e.preventDefault();
    cancelAnimationFrame(raf);
    opts.onFail();
  };
  canvas.addEventListener("webglcontextlost", lost);

  stage.resize();
  return stage;
}
