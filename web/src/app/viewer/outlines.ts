import {
  Color,
  DepthTexture,
  FloatType,
  Mesh,
  NearestFilter,
  type Object3D,
  OrthographicCamera,
  type PerspectiveCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  SRGBColorSpace,
  Vector2,
  type WebGLRenderer,
  WebGLRenderTarget,
} from 'three';

/** How far apart the compared points are, in CSS pixels. About the width of a line. */
const REACH = 0.6;
/** The part is drawn this much larger to find its edges, which makes the lines smooth. */
const FINER = 2;

const VERTEX = /* glsl */ `
  varying vec2 at;
  void main() {
    at = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }`;

/**
 * Marks a pixel where the surface around it bends, or where something in front ends. Depth as it is stored is
 * linear on every flat face, also on a slanted one, so only a real step changes it unevenly.
 */
const FRAGMENT = /* glsl */ `
  uniform sampler2D faces;
  uniform sampler2D depths;
  uniform vec2 reach;
  /** The size of a pixel of these pictures. */
  uniform vec2 finer;
  uniform vec3 line;
  uniform float strength;
  /** Near and far plane, and how many millimeters a pixel covers at a distance of one. */
  uniform vec3 view;
  varying vec2 at;
  /** Whether the outer edge gets a line too. */
  uniform float rim;
  /** The direction of the surface, and whether anything is there. */
  vec4 face(vec2 place) {
    vec4 found = texture2D(faces, place);
    return vec4(found.xyz * 2.0 - 1.0, found.w);
  }
  float depth(vec2 place) { return texture2D(depths, place).r; }
  float distanceOf(float stored) { return view.x * view.y / (view.y - stored * (view.y - view.x)); }
  /** How much of a line and how much of the part is at a place. */
  vec2 edgeAt(vec2 place) {
    vec2 x = vec2(reach.x, 0.0);
    vec2 y = vec2(0.0, reach.y);
    vec4 here = face(place);
    vec4 left = face(place - x);
    vec4 right = face(place + x);
    vec4 below = face(place - y);
    vec4 above = face(place + y);
    float some = max(here.w, max(max(left.w, right.w), max(below.w, above.w)));
    if (some == 0.0) return vec2(0.0);
    float all = min(here.w, min(min(left.w, right.w), min(below.w, above.w)));
    if (all == 0.0) return vec2(rim, 1.0);
    float bend = max(length(left.xyz - right.xyz), length(below.xyz - above.xyz));
    float middle = depth(place);
    float away = distanceOf(middle);
    float uneven = max(
      abs(depth(place - x) + depth(place + x) - 2.0 * middle),
      abs(depth(place - y) + depth(place + y) - 2.0 * middle)
    ) * away * away / view.x;
    float smallest = max(0.5, away * view.z * 2.0);
    return vec2(max(smoothstep(0.3, 0.6, bend), smoothstep(smallest, smallest * 2.0, uneven)), 1.0);
  }
  void main() {
    vec2 sum = edgeAt(at + finer * vec2(-0.5, -0.5)) + edgeAt(at + finer * vec2(0.5, -0.5))
      + edgeAt(at + finer * vec2(-0.5, 0.5)) + edgeAt(at + finer * vec2(0.5, 0.5));
    if (sum.x == 0.0) discard;
    gl_FragColor = vec4(line, sum.x * 0.25 * strength);
    #include <colorspace_fragment>
  }`;

/** Draws a line along every edge of a part, found in the picture itself, so that it works for any shape. */
export class Outlines {
  private readonly target = new WebGLRenderTarget(1, 1, {
    ...{ minFilter: NearestFilter, magFilter: NearestFilter },
    depthTexture: new DepthTexture(1, 1, FloatType),
  });
  private readonly uniforms = {
    faces: { value: this.target.texture },
    depths: { value: this.target.depthTexture },
    reach: { value: new Vector2() },
    finer: { value: new Vector2() },
    rim: { value: 1 },
    line: { value: new Color() },
    strength: { value: 0 },
    view: { value: { x: 0, y: 0, z: 0 } },
  };
  private readonly sheet = new Mesh(
    new PlaneGeometry(2, 2),
    new ShaderMaterial({
      ...{ uniforms: this.uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT },
      ...{ transparent: true, depthTest: false, depthWrite: false },
    }),
  );
  private readonly flat = new Scene().add(this.sheet);
  private readonly flatCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);

  constructor(private readonly renderer: WebGLRenderer) {}

  /**
   * Dark lines on a light part, light ones on a dark part. The outer edge has one only where it stands out
   * from the plate. Otherwise it would make the part look frayed.
   */
  setColors(part: Color, bed: Color): void {
    const dark = lightness(part) < 0.4;
    const { line, strength, rim } = this.uniforms;
    line.value.copy(part).lerp(new Color(dark ? '#ffffff' : '#000000'), dark ? 0.5 : 0.8);
    strength.value = dark ? 0.6 : 0.7;
    rim.value = lightness(bed) < 0.5 === dark ? 1 : 0;
  }

  /** Goes on top of what the renderer has drawn. `faces` is the part with its directions as colors. */
  draw(faces: Object3D, camera: PerspectiveCamera): void {
    const { renderer, target, uniforms } = this;
    const size = renderer.getDrawingBufferSize(new Vector2());
    const largest = renderer.capabilities.maxTextureSize;
    const [width, height] = [size.x, size.y].map((side) => Math.min(side * FINER, largest));
    if (width !== target.width || height !== target.height) target.setSize(width, height);
    uniforms.finer.value.set(1 / width, 1 / height);
    const ratio = renderer.getPixelRatio();
    uniforms.reach.value.set((REACH * ratio) / size.x, (REACH * ratio) / size.y);
    const pixel = (2 * Math.tan((camera.fov * Math.PI) / 360) * ratio) / size.y;
    Object.assign(uniforms.view.value, { x: camera.near, y: camera.far, z: pixel });
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(faces, camera);
    renderer.setRenderTarget(null);
    renderer.autoClear = false;
    renderer.render(this.flat, this.flatCamera);
    renderer.autoClear = true;
  }

  dispose(): void {
    this.target.depthTexture?.dispose();
    this.target.dispose();
    this.sheet.geometry.dispose();
    this.sheet.material.dispose();
  }
}

/** As people see it, from 0 to 1. */
function lightness(color: Color): number {
  return color.getHSL({ h: 0, s: 0, l: 0 }, SRGBColorSpace).l;
}
