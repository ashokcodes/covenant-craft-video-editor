/** Stacks layers into one picture on the GPU, applying position, size, opacity, colour, background blur, masks and grain. */
import type { Matte } from './segment'
import { CURVE_STEPS, type Curves, MAX_MASKS, type Mask, bakeCurves, wheelColor } from '../model/grade'
import { type Lut, lutValues } from '../model/lut'
import { type ClipProps, type Layer, placePicture } from '../model/sequence'

export interface Picture {
  image: VideoFrame | ImageBitmap | OffscreenCanvas
  /** Size as it should be displayed, which fixes the aspect ratio. */
  width: number
  height: number
  props: ClipProps
  curves?: Curves
  masks?: Mask[]
  lut?: Lut
  /** Where the people are, when the background is to be blurred. */
  matte?: Matte
  /** Changes the grain from one frame to the next, the same way every time. */
  seed: number
  alpha: number
  blend: Layer['blend']
}

export interface Size {
  width: number
  height: number
  /** Output pixels per sequence pixel, less than one for reduced-size playback. */
  scale: number
}

const SHADER = /* wgsl */ `
struct Uniforms {
  rect: vec4f,
  // alpha, brightness, contrast, saturation
  adjust: vec4f,
  // exposure, temperature, tint, highlights
  light: vec4f,
  // shadows, whites, blacks, amount of the lookup table
  tone: vec4f,
  // amount, size, roughness, colour
  grain: vec4f,
  // frame number, output pixels per sequence pixel, points along the lookup table, whether there are curves
  frame: vec4f,
  // and the number of masks
  domainMin: vec4f,
  // and the picture's width over its height
  domainMax: vec4f,
  lift: vec4f,
  gamma: vec4f,
  gain: vec4f,
  // radius in texels of the shrunk picture, softness, shift, bloom
  blur: vec4f,
  masks: array<Mask, 4>,
}
struct Mask {
  // centre and size
  area: vec4f,
  // rotation, feather, whether a rectangle, whether inverted
  edge: vec4f,
  // exposure, temperature, tint, contrast
  adjust: vec4f,
  // saturation, whether it keeps its area sharp
  more: vec4f,
}
@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var smooth_: sampler;
@group(0) @binding(2) var picture: texture_2d<f32>;
@group(0) @binding(3) var table: texture_3d<f32>;
@group(0) @binding(4) var curves: texture_2d<f32>;
@group(0) @binding(5) var matte: texture_2d<f32>;
@group(0) @binding(6) var soft_: texture_2d<f32>;

struct Vertex { @builtin(position) position: vec4f, @location(0) uv: vec2f }

@vertex fn vertex(@builtin(vertex_index) i: u32) -> Vertex {
  let corner = vec2f(f32(i & 1u), f32(i >> 1u));
  return Vertex(vec4f(u.rect.x + corner.x * u.rect.z, u.rect.y - corner.y * u.rect.w, 0.0, 1.0), corner);
}

const LUMA = vec3f(0.2126, 0.7152, 0.0722);

// Exposure and white balance work on light, so they happen in roughly linear values.
fn balance(rgb: vec3f, light: vec3f) -> vec3f {
  if (all(light == vec3f(0.0))) { return rgb; }
  var gain = exp2(vec3f(0.5 * light.y, -0.4 * light.z, -0.5 * light.y));
  gain = gain / dot(gain, LUMA) * exp2(light.x);
  return pow(pow(max(rgb, vec3f(0.0)), vec3f(2.2)) * gain, vec3f(1.0 / 2.2));
}

// Each control moves its own part of the range, gently enough that tones never swap places.
fn tones(rgb: vec3f) -> vec3f {
  let l = clamp(dot(rgb, LUMA), 0.0, 1.0);
  let d = 1.0 - l;
  let shift = 0.9 * (u.tone.x * l * d * d * d + u.light.w * l * l * l * d)
    + 0.25 * (u.tone.y * l * l * l * l + u.tone.z * d * d * d * d);
  return rgb + shift;
}

// Lift moves the dark end, gain the bright end, and gamma bends what is between.
fn wheels(rgb: vec3f) -> vec3f {
  let lifted = rgb + u.lift.rgb * (1.0 - clamp(rgb, vec3f(0.0), vec3f(1.0)));
  let gained = lifted * u.gain.rgb;
  if (all(u.gamma.rgb == vec3f(1.0))) { return gained; }
  return pow(max(gained, vec3f(0.0)), u.gamma.rgb);
}

fn curveAt(x: f32) -> vec4f {
  let at = clamp(x, 0.0, 1.0) * 255.0;
  let low = u32(floor(at));
  return mix(textureLoad(curves, vec2u(low, 0u), 0), textureLoad(curves, vec2u(min(low + 1u, 255u), 0u), 0), fract(at));
}

fn hueTurn(c: vec3f) -> f32 {
  let high = max(c.r, max(c.g, c.b));
  let spread = high - min(c.r, min(c.g, c.b));
  if (spread <= 0.0) { return 0.0; }
  var h = (c.r - c.g) / spread + 4.0;
  if (high == c.r) { h = (c.g - c.b) / spread; } else if (high == c.g) { h = (c.b - c.r) / spread + 2.0; }
  return fract(h / 6.0);
}

fn curved(rgb: vec3f) -> vec3f {
  let out = vec3f(curveAt(rgb.r).r, curveAt(rgb.g).g, curveAt(rgb.b).b);
  let multiplier = curveAt(hueTurn(out)).a;
  return clamp(mix(vec3f(dot(out, LUMA)), out, multiplier), vec3f(0.0), vec3f(1.0));
}

// How much of a mask's adjustment reaches a place in the picture.
fn coverage(m: Mask, uv: vec2f) -> f32 {
  let stretch = vec2f(u.domainMax.w, 1.0);
  let d = (uv - m.area.xy) * stretch;
  let c = cos(m.edge.x);
  let s = sin(m.edge.x);
  let q = abs(vec2f(c * d.x + s * d.y, c * d.y - s * d.x)) / (m.area.zw * stretch * 0.5);
  var distance = length(q);
  if (m.edge.z > 0.5) { distance = max(q.x, q.y); }
  let soft = max(m.edge.y, 0.002);
  let inside = 1.0 - smoothstep(1.0 - soft, 1.0 + soft, distance);
  return select(inside, 1.0 - inside, m.edge.w > 0.5);
}

fn masked(rgb: vec3f, uv: vec2f) -> vec3f {
  var out = rgb;
  for (var i = 0u; i < u32(u.domainMin.w); i++) {
    let m = u.masks[i];
    var changed = (balance(out, m.adjust.xyz) - 0.5) * m.adjust.w + 0.5;
    changed = clamp(mix(vec3f(dot(changed, LUMA)), changed, m.more.x), vec3f(0.0), vec3f(1.0));
    out = mix(out, changed, coverage(m, uv));
  }
  return out;
}

// How sharp a place stays: where a person is, or inside a mask that asks for it.
fn subject(uv: vec2f) -> f32 {
  let found = textureSampleLevel(matte, smooth_, uv, 0.0).r;
  let edge = 0.5 - 0.4 * u.blur.z;
  let width = 0.03 + 0.45 * u.blur.y;
  var keep = smoothstep(edge - width, edge + width, found);
  for (var i = 0u; i < u32(u.domainMin.w); i++) {
    if (u.masks[i].more.y > 0.5) { keep = max(keep, coverage(u.masks[i], uv)); }
  }
  return keep;
}

struct Whole { @builtin(position) position: vec4f, @location(0) uv: vec2f }

@vertex fn whole(@builtin(vertex_index) i: u32) -> Whole {
  let corner = vec2f(f32(i & 1u), f32(i >> 1u));
  return Whole(vec4f(corner.x * 2.0 - 1.0, 1.0 - corner.y * 2.0, 0.0, 1.0), corner);
}

// Shrinks the background alone, so that people don't smear into it. Bright points weigh more, which turns them into discs.
@fragment fn prepare(v: Whole) -> @location(0) vec4f {
  let footprint = fwidth(v.uv);
  var sum = vec3f(0.0);
  for (var y = 0; y < 4; y++) {
    for (var x = 0; x < 4; x++) {
      let at = v.uv + (vec2f(f32(x), f32(y)) - 1.5) / 4.0 * footprint;
      sum += textureSampleLevel(picture, smooth_, at, 0.0).rgb;
    }
  }
  let rgb = sum / 16.0;
  let bright = smoothstep(0.65, 0.95, dot(rgb, LUMA));
  let weight = max(1.0 - subject(v.uv), 0.001) * (1.0 + 12.0 * u.blur.w * bright);
  return vec4f(rgb * weight, weight);
}

// Averages over a disc, as a lens does.
@fragment fn disc(v: Whole) -> @location(0) vec4f {
  let texel = 1.0 / vec2f(textureDimensions(soft_));
  var sum = vec4f(0.0);
  for (var i = 0; i < 96; i++) {
    let radius = sqrt((f32(i) + 0.5) / 96.0) * u.blur.x;
    let angle = f32(i) * 2.399963;
    sum += textureSampleLevel(soft_, smooth_, v.uv + vec2f(cos(angle), sin(angle)) * radius * texel, 0.0);
  }
  return vec4f(sum.rgb / max(sum.a, 0.0001), 1.0);
}

fn entry(p: vec3u) -> vec3f { return textureLoad(table, p, 0).rgb; }

// Blends the eight points around a colour, at full precision.
fn lookup(rgb: vec3f) -> vec3f {
  let last = u.frame.z - 1.0;
  let at = clamp((rgb - u.domainMin.xyz) / (u.domainMax.xyz - u.domainMin.xyz), vec3f(0.0), vec3f(1.0)) * last;
  let low = vec3u(floor(at));
  let high = min(low + 1u, vec3u(u32(last)));
  let f = fract(at);
  let near = mix(mix(entry(low), entry(vec3u(high.x, low.y, low.z)), f.x),
    mix(entry(vec3u(low.x, high.y, low.z)), entry(vec3u(high.x, high.y, low.z)), f.x), f.y);
  let far = mix(mix(entry(vec3u(low.x, low.y, high.z)), entry(vec3u(high.x, low.y, high.z)), f.x),
    mix(entry(vec3u(low.x, high.y, high.z)), entry(high), f.x), f.y);
  return mix(near, far, f.z);
}

// Three unrelated numbers from -1 to 1 for a grain position and frame.
fn random(p: vec2f, frame: f32) -> vec3f {
  var v = vec3u(vec3i(vec3f(p, frame)));
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> vec3u(16u);
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return vec3f(v >> vec3u(8u)) / 8388607.5 - 1.0;
}

// Placed in sequence pixels, so small previews and the export show the same grain.
fn grain(position: vec2f) -> vec3f {
  let p = position / u.frame.y / u.grain.y;
  let cell = floor(p);
  let f = smoothstep(vec2f(0.0), vec2f(1.0), fract(p));
  let soft = mix(mix(random(cell, u.frame.x), random(cell + vec2f(1.0, 0.0), u.frame.x), f.x),
    mix(random(cell + vec2f(0.0, 1.0), u.frame.x), random(cell + vec2f(1.0, 1.0), u.frame.x), f.x), f.y) * 1.5;
  let n = mix(soft, random(cell, u.frame.x), u.grain.z);
  return mix(vec3f(n.x), n, u.grain.w);
}

// Colours arrive and leave premultiplied.
@fragment fn fragment(v: Vertex) -> @location(0) vec4f {
  let texel = textureSample(picture, smooth_, v.uv);
  var source = texel.rgb / max(texel.a, 0.0001);
  if (u.blur.x > 0.0) { source = mix(textureSampleLevel(soft_, smooth_, v.uv, 0.0).rgb, source, subject(v.uv)); }
  var rgb = wheels(tones(balance(source, u.light.xyz)));
  rgb = (rgb - 0.5) * u.adjust.z + 0.5 + u.adjust.y;
  let grey = dot(rgb, LUMA);
  rgb = clamp(mix(vec3f(grey), rgb, u.adjust.w), vec3f(0.0), vec3f(1.0));
  if (u.frame.w > 0.5) { rgb = curved(rgb); }
  if (u.tone.w > 0.0) { rgb = mix(rgb, lookup(rgb), u.tone.w); }
  rgb = masked(rgb, v.uv);
  if (u.grain.x > 0.0) {
    // Film shows most grain in the midtones and least in black and white.
    let l = clamp(dot(rgb, LUMA), 0.0, 1.0);
    rgb = clamp(rgb + grain(v.position.xy) * u.grain.x * 0.2 * (0.25 + 3.0 * l * (1.0 - l)), vec3f(0.0), vec3f(1.0));
  }
  let alpha = texel.a * u.adjust.x;
  return vec4f(rgb * alpha, alpha);
}
`

/** Twelve rows of four numbers, then four rows for each mask. */
const UNIFORM_BYTES = (12 + MAX_MASKS * 4) * 16

/** A blur radius of 1 is this fraction of the picture's height. */
const MAX_BLUR = 0.04
/** The picture is shrunk until the disc is about this many texels across its radius. */
const BLUR_TEXELS = 12

/** How far to shrink a picture before blurring it, and the radius there. */
function blurPlan(height: number, blur: number) {
  const radius = blur * MAX_BLUR * height
  const shrink = Math.max(1, radius / BLUR_TEXELS)
  return { shrink, radius: radius / shrink }
}

/** The three wheels as the shader uses them: an offset, an exponent and a multiplier per channel. */
function wheelValues(p: ClipProps): number[] {
  const lift = wheelColor(p.liftHue, p.liftAmount).map((c) => 0.25 * c + 0.2 * p.liftLevel)
  const gamma = wheelColor(p.gammaHue, p.gammaAmount).map((c) => 2 ** -(0.8 * c + p.gammaLevel))
  const gain = wheelColor(p.gainHue, p.gainAmount).map((c) => 1 + 0.4 * c + 0.5 * p.gainLevel)
  return [...lift, 0, ...gamma, 0, ...gain, 0]
}

const maskValues = (m: Mask): number[] => [
  m.x, m.y, m.width, m.height,
  (m.rotation * Math.PI) / 180, m.feather, m.shape === 'rectangle' ? 1 : 0, m.invert ? 1 : 0,
  m.exposure, m.temperature, m.tint, m.contrast,
  m.saturation, m.sharp ? 1 : 0, 0, 0,
]

interface Gpu {
  device: GPUDevice
  canvas: OffscreenCanvas
  context: GPUCanvasContext
  pipelines: Record<Layer['blend'], GPURenderPipeline>
  sampler: GPUSampler
  /** One uniform buffer per layer position. */
  buffers: GPUBuffer[]
  /** Spare textures by size. */
  textures: Map<string, GPUTexture[]>
  /** Lookup tables already uploaded, by id. */
  tables: Map<string, GPUTexture>
  /** Bound when a layer has no table. */
  noTable: GPUTexture
  /** One table of curves per layer position, rewritten as needed. */
  curves: GPUTexture[]
  /** The two passes that blur a background. */
  passes: { prepare: GPURenderPipeline; disc: GPURenderPipeline }
  /** Textures for blurring, by layer position. */
  blurs: { matte?: GPUTexture; shrunk?: GPUTexture; soft?: GPUTexture }[]
  /** Bound where a pass has nothing to read. */
  blank: GPUTexture
}

/** Reuses a texture if it is the right size, otherwise replaces it. */
function sized(device: GPUDevice, old: GPUTexture | undefined, width: number, height: number, format: GPUTextureFormat, usage: number) {
  if (old && old.width === width && old.height === height) return old
  old?.destroy()
  return device.createTexture({ size: [width, height], format, usage })
}

function tableTexture(device: GPUDevice, size: number, values?: Float32Array): GPUTexture {
  const texture = device.createTexture({
    size: [size, size, size],
    dimension: '3d',
    format: 'rgba32float',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  })
  if (values) {
    const texels = new Float32Array(size ** 3 * 4)
    for (let i = 0; i < size ** 3; i++) texels.set(values.subarray(i * 3, i * 3 + 3), i * 4)
    device.queue.writeTexture({ texture }, texels, { bytesPerRow: size * 16, rowsPerImage: size }, [size, size, size])
  }
  return texture
}

async function createGpu(): Promise<Gpu | null> {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' })
  if (!adapter) return null
  const device = await adapter.requestDevice()
  const canvas = new OffscreenCanvas(2, 2)
  const context = canvas.getContext('webgpu')
  if (!context) return null
  const format = navigator.gpu.getPreferredCanvasFormat()
  context.configure({ device, format, alphaMode: 'opaque' })
  const module = device.createShaderModule({ code: SHADER })
  const layout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: {} },
      { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'unfilterable-float', viewDimension: '3d' } },
      { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'unfilterable-float' } },
      { binding: 5, visibility: GPUShaderStage.FRAGMENT, texture: {} },
      { binding: 6, visibility: GPUShaderStage.FRAGMENT, texture: {} },
    ],
  })
  const pipeline = (destination: GPUBlendFactor) => {
    const blend: GPUBlendComponent = { srcFactor: 'one', dstFactor: destination }
    return device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
      vertex: { module, entryPoint: 'vertex' },
      fragment: { module, entryPoint: 'fragment', targets: [{ format, blend: { color: blend, alpha: blend } }] },
      primitive: { topology: 'triangle-strip' },
    })
  }
  const pass = (entryPoint: string) =>
    device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
      vertex: { module, entryPoint: 'whole' },
      fragment: { module, entryPoint, targets: [{ format: 'rgba16float' }] },
      primitive: { topology: 'triangle-strip' },
    })
  return {
    device,
    canvas,
    context,
    passes: { prepare: pass('prepare'), disc: pass('disc') },
    blurs: [],
    blank: device.createTexture({ size: [1, 1], format: 'r8unorm', usage: GPUTextureUsage.TEXTURE_BINDING }),
    pipelines: { over: pipeline('one-minus-src-alpha'), add: pipeline('one') },
    sampler: device.createSampler({ magFilter: 'linear', minFilter: 'linear' }),
    buffers: [],
    textures: new Map(),
    tables: new Map(),
    noTable: tableTexture(device, 2),
    curves: [],
  }
}

function renderGpu(gpu: Gpu, size: Size, pictures: Picture[]): ImageBitmap {
  const { device, canvas } = gpu
  if (canvas.width !== size.width || canvas.height !== size.height) {
    canvas.width = size.width
    canvas.height = size.height
  }
  const used: [string, GPUTexture][] = []
  const encoder = device.createCommandEncoder()
  const draws: { blend: Layer['blend']; group: GPUBindGroup }[] = []
  pictures.forEach((picture, i) => {
    const { width, height } = picture
    const key = `${width}x${height}`
    const texture =
      gpu.textures.get(key)?.pop() ??
      device.createTexture({
        size: [width, height],
        format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
      })
    used.push([key, texture])
    device.queue.copyExternalImageToTexture({ source: picture.image }, { texture, premultipliedAlpha: true }, [width, height])
    const buffer = (gpu.buffers[i] ??= device.createBuffer({ size: UNIFORM_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }))
    const { x, y, w, h } = placePicture(size, picture, picture.props)
    const { props, lut } = picture
    let table = gpu.noTable
    if (lut) {
      table = gpu.tables.get(lut.id) ?? tableTexture(device, lut.size, lutValues(lut))
      gpu.tables.set(lut.id, table)
    }
    const curves = (gpu.curves[i] ??= device.createTexture({
      size: [CURVE_STEPS, 1],
      format: 'rgba32float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    }))
    if (picture.curves) {
      device.queue.writeTexture({ texture: curves }, bakeCurves(picture.curves), { bytesPerRow: CURVE_STEPS * 16 }, [CURVE_STEPS, 1])
    }
    const masks = picture.masks?.slice(0, MAX_MASKS) ?? []
    const matte = props.blur > 0 ? picture.matte : undefined
    const plan = blurPlan(height, matte ? props.blur : 0)
    device.queue.writeBuffer(
      buffer,
      0,
      new Float32Array([
        (x / size.width) * 2 - 1,
        1 - (y / size.height) * 2,
        (w / size.width) * 2,
        (h / size.height) * 2,
        picture.alpha,
        props.brightness,
        props.contrast,
        props.saturation,
        props.exposure,
        props.temperature,
        props.tint,
        props.highlights,
        props.shadows,
        props.whites,
        props.blacks,
        lut ? props.lutAmount : 0,
        props.grain,
        props.grainSize,
        props.grainRoughness,
        props.grainColor,
        picture.seed,
        size.scale,
        lut?.size ?? 2,
        picture.curves ? 1 : 0,
        ...(lut?.domainMin ?? [0, 0, 0]),
        masks.length,
        ...(lut?.domainMax ?? [1, 1, 1]),
        width / height,
        ...wheelValues(props),
        plan.radius,
        props.blurSoftness,
        props.blurShift,
        props.blurBloom,
        ...masks.flatMap(maskValues),
      ]),
    )
    const bind = (pipeline: GPURenderPipeline, found: GPUTexture, soft: GPUTexture) =>
      device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer } },
          { binding: 1, resource: gpu.sampler },
          { binding: 2, resource: texture.createView() },
          { binding: 3, resource: table.createView() },
          { binding: 4, resource: curves.createView() },
          { binding: 5, resource: found.createView() },
          { binding: 6, resource: soft.createView() },
        ],
      })
    let found = gpu.blank
    let soft = gpu.blank
    if (matte) {
      const held = (gpu.blurs[i] ??= {})
      found = held.matte = sized(device, held.matte, matte.width, matte.height, 'r8unorm', GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST)
      device.queue.writeTexture({ texture: found }, matte.data, { bytesPerRow: matte.width }, [matte.width, matte.height])
      const w = Math.max(1, Math.round(width / plan.shrink))
      const h = Math.max(1, Math.round(height / plan.shrink))
      const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT
      const shrunk = (held.shrunk = sized(device, held.shrunk, w, h, 'rgba16float', usage))
      soft = held.soft = sized(device, held.soft, w, h, 'rgba16float', usage)
      for (const [pipeline, from, to] of [[gpu.passes.prepare, gpu.blank, shrunk], [gpu.passes.disc, shrunk, soft]] as const) {
        const blurring = encoder.beginRenderPass({ colorAttachments: [{ view: to.createView(), loadOp: 'clear', storeOp: 'store' }] })
        blurring.setPipeline(pipeline)
        blurring.setBindGroup(0, bind(pipeline, found, from))
        blurring.draw(4)
        blurring.end()
      }
    }
    draws.push({ blend: picture.blend, group: bind(gpu.pipelines[picture.blend], found, soft) })
  })
  const pass = encoder.beginRenderPass({
    colorAttachments: [
      { view: gpu.context.getCurrentTexture().createView(), clearValue: [0, 0, 0, 1], loadOp: 'clear', storeOp: 'store' },
    ],
  })
  for (const { blend, group } of draws) {
    pass.setPipeline(gpu.pipelines[blend])
    pass.setBindGroup(0, group)
    pass.draw(4)
  }
  pass.end()
  device.queue.submit([encoder.finish()])
  for (const [key, texture] of used) {
    const spare = gpu.textures.get(key) ?? []
    // A few of each size are enough; the rest are freed.
    if (spare.length < 4) gpu.textures.set(key, [...spare, texture])
    else texture.destroy()
  }
  return canvas.transferToImageBitmap()
}

/** Used when there is no GPU. Basic colour adjustments are only approximated; the rest, lookup tables, masks, background blur and grain are left out. */
function renderCanvas(size: Size, pictures: Picture[]): ImageBitmap {
  const canvas = new OffscreenCanvas(size.width, size.height)
  const context = canvas.getContext('2d')!
  context.fillStyle = '#000'
  context.fillRect(0, 0, size.width, size.height)
  for (const picture of pictures) {
    const { x, y, w, h } = placePicture(size, picture, picture.props)
    const { brightness, contrast, saturation } = picture.props
    context.globalAlpha = picture.alpha
    context.globalCompositeOperation = picture.blend === 'add' ? 'lighter' : 'source-over'
    context.filter = `brightness(${1 + brightness}) contrast(${contrast}) saturate(${saturation})`
    context.drawImage(picture.image, x, y, w, h)
  }
  return canvas.transferToImageBitmap()
}

let gpu: Promise<Gpu | null> | null = null

/** Resolves once there is something to render with. The returned function never waits. */
export async function compositor(): Promise<(size: Size, pictures: Picture[]) => ImageBitmap> {
  if (!gpu) {
    const created = createGpu().catch(() => null)
    gpu = created
    // A lost device is replaced on the next call.
    void created.then((g) => g?.device.lost.then(() => (gpu = null)))
  }
  const ready = await gpu
  return ready ? (size, pictures) => renderGpu(ready, size, pictures) : renderCanvas
}
