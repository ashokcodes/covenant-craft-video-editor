/** Stacks layers into one picture on the GPU, applying position, size, opacity and colour. */
import type { ClipProps, Layer } from '../model/sequence'

export interface Picture {
  image: VideoFrame | ImageBitmap | OffscreenCanvas
  /** Size as it should be displayed, which fixes the aspect ratio. */
  width: number
  height: number
  props: ClipProps
  alpha: number
  blend: Layer['blend']
}

export interface Size {
  width: number
  height: number
  /** Output pixels per sequence pixel, less than one for reduced-size playback. */
  scale: number
}

/** Where a picture lands in the output: fitted inside the frame, then scaled and moved. */
function place({ width, height, scale }: Size, picture: Picture) {
  const fit = Math.min(width / picture.width, height / picture.height) * picture.props.scale
  const w = picture.width * fit
  const h = picture.height * fit
  return { x: (width - w) / 2 + picture.props.x * scale, y: (height - h) / 2 + picture.props.y * scale, w, h }
}

const SHADER = /* wgsl */ `
struct Uniforms { rect: vec4f, adjust: vec4f }
@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var smooth_: sampler;
@group(0) @binding(2) var picture: texture_2d<f32>;

struct Vertex { @builtin(position) position: vec4f, @location(0) uv: vec2f }

@vertex fn vertex(@builtin(vertex_index) i: u32) -> Vertex {
  let corner = vec2f(f32(i & 1u), f32(i >> 1u));
  return Vertex(vec4f(u.rect.x + corner.x * u.rect.z, u.rect.y - corner.y * u.rect.w, 0.0, 1.0), corner);
}

// adjust holds alpha, brightness, contrast and saturation. Colours arrive and leave premultiplied.
@fragment fn fragment(v: Vertex) -> @location(0) vec4f {
  let texel = textureSample(picture, smooth_, v.uv);
  var rgb = texel.rgb / max(texel.a, 0.0001);
  rgb = (rgb - 0.5) * u.adjust.z + 0.5 + u.adjust.y;
  let grey = dot(rgb, vec3f(0.2126, 0.7152, 0.0722));
  rgb = clamp(mix(vec3f(grey), rgb, u.adjust.w), vec3f(0.0), vec3f(1.0));
  let alpha = texel.a * u.adjust.x;
  return vec4f(rgb * alpha, alpha);
}
`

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
    ],
  })
  const pipeline = (destination: GPUBlendFactor) => {
    const blend: GPUBlendComponent = { srcFactor: 'one', dstFactor: destination }
    return device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
      vertex: { module },
      fragment: { module, targets: [{ format, blend: { color: blend, alpha: blend } }] },
      primitive: { topology: 'triangle-strip' },
    })
  }
  return {
    device,
    canvas,
    context,
    pipelines: { over: pipeline('one-minus-src-alpha'), add: pipeline('one') },
    sampler: device.createSampler({ magFilter: 'linear', minFilter: 'linear' }),
    buffers: [],
    textures: new Map(),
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
  const pass = encoder.beginRenderPass({
    colorAttachments: [
      { view: gpu.context.getCurrentTexture().createView(), clearValue: [0, 0, 0, 1], loadOp: 'clear', storeOp: 'store' },
    ],
  })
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
    const buffer = (gpu.buffers[i] ??= device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }))
    const { x, y, w, h } = place(size, picture)
    const { brightness, contrast, saturation } = picture.props
    device.queue.writeBuffer(
      buffer,
      0,
      new Float32Array([
        (x / size.width) * 2 - 1,
        1 - (y / size.height) * 2,
        (w / size.width) * 2,
        (h / size.height) * 2,
        picture.alpha,
        brightness,
        contrast,
        saturation,
      ]),
    )
    pass.setPipeline(gpu.pipelines[picture.blend])
    pass.setBindGroup(
      0,
      device.createBindGroup({
        layout: gpu.pipelines[picture.blend].getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer } },
          { binding: 1, resource: gpu.sampler },
          { binding: 2, resource: texture.createView() },
        ],
      }),
    )
    pass.draw(4)
  })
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

/** Used when there is no GPU. Colour adjustments are only approximated. */
function renderCanvas(size: Size, pictures: Picture[]): ImageBitmap {
  const canvas = new OffscreenCanvas(size.width, size.height)
  const context = canvas.getContext('2d')!
  context.fillStyle = '#000'
  context.fillRect(0, 0, size.width, size.height)
  for (const picture of pictures) {
    const { x, y, w, h } = place(size, picture)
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
