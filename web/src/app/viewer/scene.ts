import {
  Box3,
  BoxGeometry,
  type BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  EdgesGeometry,
  Euler,
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LineBasicMaterial,
  LineSegments,
  MathUtils,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { PlateObject } from '../api/types';
import { KIND, type PlateArea, type Toolpath } from './gcode';
import { Outlines } from './outlines';

/** Width, depth and height in millimeters. */
export type Size = [number, number, number];
export type Piece = Pick<PlateObject, 'copies' | 'rotation' | 'scale'> & { stl: ArrayBuffer };

/** For a printer that does not tell how large it is. */
const USUAL_PLATE: PlateArea = { x: [0, 220], y: [0, 220] };
const GRID_MM = 20;

/** Between two pieces, only to look at. */
const GAP = 4;

export type SceneColors = { part: string; bed: string; grid: string; highlight: string };

const LIGHT = /* glsl */ `
  float light(vec3 normal) {
    return 0.62 + 0.26 * abs(dot(normal, normalize(vec3(-0.35, -0.8, 0.5)))) + 0.16 * max(normal.z, 0.0);
  }`;

/** Draws every printed line as a small bar, all in one call. */
const LINE_VERTEX = /* glsl */ `
  attribute vec4 ends;
  attribute vec4 shape;
  uniform float topStart;
  uniform float swell;
  varying float vLight;
  varying float vTop;
  varying vec3 vFace;
  ${LIGHT}
  void main() {
    vec2 along = ends.zw - ends.xy;
    vec2 forward = along / max(length(along), 0.0001);
    vec3 side = vec3(-forward.y, forward.x, 0.0);
    // Narrower at the top, so that the next layer hides the top of this one at a wall.
    float wide = swell > 1.0 && position.z > 0.0 ? swell - 0.3 : swell;
    vec3 point = vec3(mix(ends.xy, ends.zw, position.x + 0.5), shape.x - shape.z * 0.5);
    point += side * position.y * shape.y * wide + vec3(0.0, 0.0, position.z * shape.z);
    point.xy += forward * position.x * shape.y * 0.5;
    vec3 turned = vec3(forward, 0.0) * normal.x + side * normal.y + vec3(0.0, 0.0, normal.z);
    vLight = light(turned) * (shape.w == 1.0 ? 0.93 : shape.w == 2.0 ? 0.75 : 1.0);
    vTop = float(gl_InstanceID) >= topStart ? 1.0 : 0.0;
    // The lines inside have no edges of their own, or they would hide the shape behind a net.
    vFace = shape.w == ${KIND.inside}.0 ? vec3(0.0, 0.0, 1.0) : turned;
    vec4 seen = modelViewMatrix * vec4(point, 1.0);
    // Where wide lines overlap, the top of one has to win against the side of the other.
    if (swell > 1.0 && normal.z < 0.5) seen.z *= 1.0002;
    gl_Position = projectionMatrix * seen;
  }`;

const MODEL_VERTEX = /* glsl */ `
  varying float vLight;
  varying float vTop;
  varying vec3 vFace;
  ${LIGHT}
  void main() {
    vLight = light(normal);
    vTop = 0.0;
    vFace = normal;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

const FRAGMENT = /* glsl */ `
  uniform vec3 part;
  uniform vec3 highlight;
  varying float vLight;
  varying float vTop;
  void main() {
    gl_FragColor = vec4(mix(part, highlight, vTop * 0.65) * vLight, 1.0);
    #include <colorspace_fragment>
  }`;

/** The direction of a face as a color, to find the edges. */
const FACES = /* glsl */ `
  varying vec3 vFace;
  void main() {
    gl_FragColor = vec4(normalize(vFace) * 0.5 + 0.5, 1.0);
  }`;

/** The build plate with a part on it. Draws only when something changes, which saves the battery. */
export class PartScene {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(35, 1, 1, 5000);
  private readonly controls: OrbitControls;
  private readonly uniforms = {
    part: { value: new Color() },
    highlight: { value: new Color() },
    topStart: { value: 0 },
    swell: { value: 1 },
  };
  /** Only drawn from above. From below, the grid alone leaves the underside of the part in view. */
  private readonly bedMaterial = new MeshBasicMaterial();
  private readonly gridMaterial = new LineBasicMaterial();
  private readonly plate = new Group();
  private readonly pauseMaterial = new MeshBasicMaterial({
    ...{ transparent: true, opacity: 0.4, depthWrite: false, side: DoubleSide },
  });
  private readonly pauseEdge = new LineBasicMaterial();
  private readonly pauses = new Group();
  private pauseHeights: number[] = [];
  /** Around the models. Empty when the layers are shown. */
  private readonly models = new Box3();
  private part?: Mesh<BufferGeometry, ShaderMaterial>;
  /** The same part once more, drawn only to find its edges. */
  private faces?: Mesh<BufferGeometry, ShaderMaterial>;
  private readonly outlines: Outlines;
  private withEdges = true;
  private layerEnds: Uint32Array = new Uint32Array();
  private frame = 0;
  private framed = false;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setClearColor(0x000000, 0);
    this.outlines = new Outlines(this.renderer);
    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.addEventListener('change', () => this.requestDraw());
    this.scene.add(this.plate, this.pauses);
    this.showPlate(USUAL_PLATE);
  }

  resize(width: number, height: number): void {
    if (!width || !height) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    // The layer slider covers the right edge, so the middle is a bit further left.
    this.camera.setViewOffset(width, height, 28, 0, width, height);
    this.requestDraw();
  }

  setColors({ part, bed, grid, highlight }: SceneColors): void {
    this.uniforms.part.value.set(part);
    // A black part would hide its own edges.
    const hsl = this.uniforms.part.value.getHSL({ h: 0, s: 0, l: 0 });
    if (hsl.l < 0.06) this.uniforms.part.value.setHSL(hsl.h, hsl.s, 0.06);
    this.uniforms.highlight.value.set(highlight);
    this.bedMaterial.color.set(bed);
    this.outlines.setColors(this.uniforms.part.value, this.bedMaterial.color);
    this.gridMaterial.color.set(grid);
    this.pauseMaterial.color.set(highlight);
    this.pauseEdge.color.set(highlight);
    this.requestDraw();
  }

  /** Whether every edge has a line. */
  setEdges(on: boolean): void {
    this.withEdges = on;
    this.requestDraw();
  }

  showToolpath(toolpath: Toolpath): void {
    const geometry = new InstancedBufferGeometry();
    const bar = new BoxGeometry();
    geometry.index = bar.index;
    geometry.setAttribute('position', bar.getAttribute('position'));
    geometry.setAttribute('normal', bar.getAttribute('normal'));
    geometry.setAttribute('ends', new InstancedBufferAttribute(toolpath.ends, 4));
    geometry.setAttribute('shape', new InstancedBufferAttribute(toolpath.shapes, 4));
    this.layerEnds = toolpath.layerEnds;
    this.showPlate(toolpath.plate ?? USUAL_PLATE);
    this.show(geometry, LINE_VERTEX);

    const min = new Vector3(Infinity, Infinity, 0);
    const max = new Vector3(-Infinity, -Infinity, 0);
    for (let i = 0; i < toolpath.ends.length; i += 4) {
      const [x, y, z] = [toolpath.ends[i], toolpath.ends[i + 1], toolpath.shapes[i]];
      if (x < min.x) min.x = x;
      if (y < min.y) min.y = y;
      if (x > max.x) max.x = x;
      if (y > max.y) max.y = y;
      if (z > max.z) max.z = z;
    }
    this.frameBox(min, max);
  }

  /** Shows the part as it is after `layer` layers, with the last of them marked. */
  setLayer(layer: number): void {
    const geometry = this.part?.geometry;
    if (!(geometry instanceof InstancedBufferGeometry)) return;
    geometry.instanceCount = this.layerEnds[layer - 1] ?? 0;
    const last = layer >= this.layerEnds.length;
    this.uniforms.topStart.value = last ? Infinity : (this.layerEnds[layer - 2] ?? 0);
    // Infinity is not reliable in shaders.
    if (last) this.uniforms.topStart.value = 1e9;
    this.requestDraw();
  }

  /**
   * Shows models next to each other and returns how large they are. Orca finds the real places when it
   * slices. Here they only have to be visible.
   */
  showModels(pieces: Piece[], plate = USUAL_PLATE): Size[] {
    this.showPlate(plate);
    const [middleX, middleY] = [plate.x, plate.y].map(([from, to]) => (from + to) / 2);
    const parts = pieces.map(({ stl, rotation, scale, copies }) => {
      const geometry = positionsOf(new STLLoader().parse(stl));
      const { x, y, z } = rotation;
      const turn = new Euler(...([x, y, z].map(MathUtils.degToRad) as Size), 'ZYX');
      geometry.applyMatrix4(
        new Matrix4().makeRotationFromEuler(turn).scale(new Vector3().setScalar(scale)),
      );
      geometry.computeBoundingBox();
      const { min, max } = geometry.boundingBox ?? { min: new Vector3(), max: new Vector3() };
      const size = max.clone().sub(min);
      geometry.translate(-(min.x + max.x) / 2, -(min.y + max.y) / 2, -min.z);
      return { geometry, size, copies };
    });
    const places = inRows(
      parts.flatMap(({ size, copies }) => Array<Vector3>(copies).fill(size)),
      plate.x[1] - plate.x[0],
    );
    const placed = parts.flatMap(({ geometry, copies }) =>
      Array.from({ length: copies }, () => {
        const [x, y] = places.shift() ?? [0, 0];
        return geometry.clone().translate(middleX + x, middleY + y, 0);
      }),
    );
    const all = placed.length === 1 ? placed[0] : mergeGeometries(placed);
    for (const geometry of [...parts.map((part) => part.geometry), ...placed]) {
      if (geometry !== all) geometry.dispose();
    }
    this.show(all, MODEL_VERTEX);
    all.computeBoundingBox();
    if (all.boundingBox) {
      this.models.copy(all.boundingBox);
      this.frameBox(all.boundingBox.min, all.boundingBox.max);
    }
    this.drawPauses();
    return parts.map(({ size }) => [size.x, size.y, size.z]);
  }

  /** Marks heights with a thin sheet through the models. */
  setPauses(heights: number[]): void {
    this.pauseHeights = heights;
    this.drawPauses();
  }

  clear(): void {
    this.models.makeEmpty();
    this.drawPauses();
    if (!this.part) return;
    this.scene.remove(this.part);
    this.part.geometry.dispose();
    this.part.material.dispose();
    this.faces?.material.dispose();
    this.part = undefined;
    this.faces = undefined;
    this.requestDraw();
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.clear();
    this.clearPlate();
    for (const material of [this.pauseMaterial, this.pauseEdge]) material.dispose();
    this.controls.dispose();
    this.outlines.dispose();
    this.renderer.dispose();
  }

  private show(geometry: BufferGeometry, vertexShader: string): void {
    this.clear();
    const material = new ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader,
      fragmentShader: FRAGMENT,
    });
    this.part = new Mesh(geometry, material);
    this.part.frustumCulled = false;
    this.scene.add(this.part);
    this.faces = new Mesh(
      geometry,
      new ShaderMaterial({
        // Wider lines close the tiny gaps between them, which are no edges.
        uniforms: { ...this.uniforms, swell: { value: 1.5 } },
        ...{ vertexShader, fragmentShader: FACES },
      }),
    );
    this.faces.frustumCulled = false;
  }

  private showPlate({ x: [left, right], y: [front, back] }: PlateArea): void {
    this.clearPlate();
    const plate = new Mesh(new PlaneGeometry(right - left, back - front), this.bedMaterial);
    plate.position.set((left + right) / 2, (front + back) / 2, -0.4);
    const points: number[] = [];
    // Just above the underside of the part, so the lines do not cross it when seen from below.
    const z = 0.05;
    for (let x = left; x <= right; x += GRID_MM) points.push(x, front, z, x, back, z);
    for (let y = front; y <= back; y += GRID_MM) points.push(left, y, z, right, y, z);
    const grid = new BufferGeometry();
    grid.setAttribute('position', new Float32BufferAttribute(points, 3) as BufferAttribute);
    this.plate.add(plate, new LineSegments(grid, this.gridMaterial));
  }

  private clearPlate(): void {
    empty(this.plate);
  }

  private drawPauses(): void {
    empty(this.pauses);
    this.requestDraw();
    if (this.models.isEmpty()) return;
    const { min, max } = this.models;
    const margin = Math.max(4, 0.08 * Math.max(max.x - min.x, max.y - min.y));
    const [width, depth] = [max.x - min.x + 2 * margin, max.y - min.y + 2 * margin];
    for (const height of this.pauseHeights) {
      const sheet = new PlaneGeometry(width, depth);
      const edge = new LineSegments(new EdgesGeometry(sheet), this.pauseEdge);
      const mark = [new Mesh(sheet, this.pauseMaterial), edge];
      for (const object of mark) {
        object.position.set((min.x + max.x) / 2, (min.y + max.y) / 2, height);
      }
      this.pauses.add(...mark);
    }
  }

  private frameBox(min: Vector3, max: Vector3): void {
    const center = min.clone().add(max).multiplyScalar(0.5);
    const size = Math.max(max.distanceTo(min), 30);
    const distance = (size / Math.min(1, this.camera.aspect)) * 2.3;
    const before = this.controls.target.clone();
    this.controls.target.copy(center);
    // Who turned the view already keeps it when the parts change.
    const from = this.framed
      ? this.camera.position.clone().sub(before)
      : new Vector3(-0.55, -0.95, 0.75);
    this.framed = true;
    this.camera.position.copy(center).add(from.setLength(distance));
    this.controls.update();
    this.requestDraw();
  }

  private requestDraw(): void {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => {
      this.renderer.render(this.scene, this.camera);
      if (this.faces && this.withEdges) this.outlines.draw(this.faces, this.camera);
    });
  }
}

function empty(group: Group): void {
  for (const child of group.children) (child as Mesh).geometry.dispose();
  group.clear();
}

/** Only what the shader needs, so that text and binary files go together. */
function positionsOf(loaded: BufferGeometry): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', loaded.getAttribute('position'));
  geometry.computeVertexNormals();
  return geometry;
}

/** The middle of every piece, in rows around the middle of the plate. */
function inRows(sizes: Vector3[], plateWidth: number): [number, number][] {
  const area = sizes.reduce((sum, { x, y }) => sum + (x + GAP) * (y + GAP), 0);
  const width = Math.min(plateWidth, Math.max(Math.sqrt(area) * 1.1, ...sizes.map(({ x }) => x)));
  const rows: { depth: number; width: number; pieces: number[] }[] = [];
  sizes.forEach(({ x, y }, i) => {
    let row = rows.at(-1);
    if (!row || row.width + GAP + x > width) {
      row = { depth: 0, width: -GAP, pieces: [] };
      rows.push(row);
    }
    row.pieces.push(i);
    row.width += GAP + x;
    row.depth = Math.max(row.depth, y);
  });
  const places: [number, number][] = [];
  let top = rows.reduce((sum, { depth }) => sum + depth + GAP, -GAP) / 2;
  for (const row of rows) {
    let left = -row.width / 2;
    for (const i of row.pieces) {
      places[i] = [left + sizes[i].x / 2, top - row.depth / 2];
      left += sizes[i].x + GAP;
    }
    top -= row.depth + GAP;
  }
  return places;
}
