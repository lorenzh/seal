import {
  BoxGeometry,
  type BufferAttribute,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LineBasicMaterial,
  LineSegments,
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
import type { Toolpath } from './gcode';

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
  varying float vLight;
  varying float vTop;
  ${LIGHT}
  void main() {
    vec2 along = ends.zw - ends.xy;
    vec2 forward = along / max(length(along), 0.0001);
    vec3 side = vec3(-forward.y, forward.x, 0.0);
    vec3 point = vec3(mix(ends.xy, ends.zw, position.x + 0.5), shape.x - shape.z * 0.5);
    point += side * position.y * shape.y + vec3(0.0, 0.0, position.z * shape.z);
    point.xy += forward * position.x * shape.y * 0.5;
    vec3 turned = vec3(forward, 0.0) * normal.x + side * normal.y + vec3(0.0, 0.0, normal.z);
    vLight = light(turned) * (shape.w == 1.0 ? 0.93 : shape.w == 2.0 ? 0.75 : 1.0);
    vTop = float(gl_InstanceID) >= topStart ? 1.0 : 0.0;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(point, 1.0);
  }`;

const MODEL_VERTEX = /* glsl */ `
  varying float vLight;
  varying float vTop;
  ${LIGHT}
  void main() {
    vLight = light(normal);
    vTop = 0.0;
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
  };
  /** Only drawn from above. From below, the grid alone leaves the underside of the part in view. */
  private readonly bedMaterial = new MeshBasicMaterial();
  private readonly gridMaterial = new LineBasicMaterial();
  private readonly plate = new Group();
  private part?: Mesh<BufferGeometry, ShaderMaterial>;
  private layerEnds: Uint32Array = new Uint32Array();
  private frame = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.addEventListener('change', () => this.requestDraw());
    this.scene.add(this.plate);
    this.showPlate(220, 220);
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
    this.gridMaterial.color.set(grid);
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
    this.showPlate(toolpath.bed.width, toolpath.bed.depth);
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

  showModel(stl: ArrayBuffer): void {
    const geometry = new STLLoader().parse(stl);
    geometry.computeBoundingBox();
    const box = geometry.boundingBox;
    if (!box) return;
    this.showPlate(220, 220);
    // Orca puts the part in the middle of the plate as well.
    const center = box.getCenter(new Vector3());
    geometry.translate(110 - center.x, 110 - center.y, -box.min.z);
    this.show(geometry, MODEL_VERTEX);
    geometry.computeBoundingBox();
    if (geometry.boundingBox) this.frameBox(geometry.boundingBox.min, geometry.boundingBox.max);
  }

  clear(): void {
    if (!this.part) return;
    this.scene.remove(this.part);
    this.part.geometry.dispose();
    this.part.material.dispose();
    this.part = undefined;
    this.requestDraw();
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.clear();
    this.clearPlate();
    this.controls.dispose();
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
  }

  private showPlate(width: number, depth: number): void {
    this.clearPlate();
    const plate = new Mesh(new PlaneGeometry(width, depth), this.bedMaterial);
    plate.position.set(width / 2, depth / 2, -0.4);
    const points: number[] = [];
    // Just above the underside of the part, so the lines do not cross it when seen from below.
    const z = 0.05;
    for (let x = 0; x <= width; x += 20) points.push(x, 0, z, x, depth, z);
    for (let y = 0; y <= depth; y += 20) points.push(0, y, z, width, y, z);
    const grid = new BufferGeometry();
    grid.setAttribute('position', new Float32BufferAttribute(points, 3) as BufferAttribute);
    this.plate.add(plate, new LineSegments(grid, this.gridMaterial));
  }

  private clearPlate(): void {
    for (const child of this.plate.children) (child as Mesh).geometry.dispose();
    this.plate.clear();
  }

  private frameBox(min: Vector3, max: Vector3): void {
    const center = min.clone().add(max).multiplyScalar(0.5);
    const size = Math.max(max.distanceTo(min), 30);
    const distance = (size / Math.min(1, this.camera.aspect)) * 2.3;
    this.controls.target.copy(center);
    this.camera.position.copy(center).add(new Vector3(-0.55, -0.95, 0.75).setLength(distance));
    this.controls.update();
    this.requestDraw();
  }

  private requestDraw(): void {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.renderer.render(this.scene, this.camera));
  }
}
