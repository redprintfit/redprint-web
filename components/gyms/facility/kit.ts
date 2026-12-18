import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";

/*
 * What the page's 3D stages share: the equipment models' loader, the two
 * neutrals they are drawn in, and the easings. Only ever imported by a
 * stage, so it stays out of the page's own bundle.
 */

// Surfaces drawn in the darker neutral; everything else in the lighter one.
export const DARK_SURFACE = /rubber|pad|plate|grip|tread|belt|screen|cable|tire|kettlebell|dumbbell|ball|cradle|hole|rope|smoked|back_panel|dark/;

export const PALETTE = {
  light: { light: "#e9ebef", dark: "#7b8290", slab: "#ffffff", slabSide: "#e2e0db", edge: "#a8a29e", fixture: "#d6d3d1", line: "#a8a29e", grid: "#1c1917", sky: 0xffffff, ground: 0x9aa0a8, hemi: 1.9, sun: 1.5 },
  dark: { light: "#8b93a1", dark: "#454d5a", slab: "#0c0c0d", slabSide: "#1a1a1c", edge: "#52525b", fixture: "#3f3f46", line: "#52525b", grid: "#ffffff", sky: 0xffffff, ground: 0x111111, hemi: 1.4, sun: 1.1 },
};

export const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
export const clamp01 = (t: number) => Math.min(1, Math.max(0, t));

export const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

export type Merged = { light: THREE.BufferGeometry | null; dark: THREE.BufferGeometry | null };

/**
 * A model flattened to two geometries, its lighter and its darker
 * surfaces, in the model's own space. Every copy of a model is then one
 * instance of each, so the whole gym is a hundred-odd draw calls rather
 * than one per part of every machine.
 */
export function mergeModel(root: THREE.Object3D): Merged {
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
