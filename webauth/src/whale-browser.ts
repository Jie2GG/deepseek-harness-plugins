/**
 * 登录页用的官方「新会话」背景鲸鱼 —— 逐字移植宿主 ui-brand-official 的 PixelWhale。
 *
 * 事实来源（数值与字符串一律照抄，改动只在文件末尾标注的两处）：
 * · packages/client/ui-brand-official/src/client/home-whale/renderer.ts → attachPixelWhale 与 ATLAS 几何
 * · …/home-whale/code-fill.ts                                          → createCodeFill（文字填充 + 遮罩）
 * · …/home-whale/artwork.ts                                            → WHALE_ARTWORK（16 条短语、7px、24fps、5700ms）
 * · …/home-whale/PixelWhale.tsx + PixelWhale.module.css                → 空白点击判定与 .18 灰度墨色（在登录页 CSS 里）
 *
 * 与宿主的差别只有三处，而且都不改播放机制本身：
 * 1) atlas 由构建脚本注入成 data URL（`__WHALE_ATLAS_URL__`），因为登录页是匿名页，
 *    不能依赖登录后的宿主 package assets 路由；
 * 2) 宿主要点空白处才播；登录页没有可点的"空白"，所以加载后自动播一次（`data-whale-autoplay="1"`）；
 * 3) 部署方要求"一直循环游动"，于是每次播放结束后隔一小段再播一次（`data-whale-loop="1"`）。
 *    循环只是**再调用一次宿主的 play()**：单次时长、点阵↔代码文字交替、淡入淡出、started 守卫、
 *    reduced-motion 拒绝这些机制全都还是宿主那套，没有自造第二种动画。
 *    两个开关都在 canvas 的 data 属性上，且**每次 tick 重新读**：验收脚本去掉属性就能当场停住循环，
 *    从而在同一张页面上把宿主的"单次播放"语义也量一遍，不必为测试再开一种构建。
 * 其余（播放、交替填充、淡入淡出、帧率上限、reduced-motion、可见性与尺寸联动）语义保持原样。
 *
 * 打成 IIFE（globalName: DshWhale），见 scripts/bundle-client.mjs。
 */

/** atlas 的帧几何：137 帧、每帧 192×108、每行 12 列（照抄 renderer.ts 第 5-6 行）。 */
const ATLAS = { width: 192, height: 108, columns: 12, frames: 137 } as const

/** 官方美术参数：这些值是设计的一部分，不是部署配置（照抄 artwork.ts）。 */
const WHALE_ARTWORK = {
  activeOpacity: 0.65,
  fontSize: 7,
  phrases: [
    '// Everything is a plugin', 'ctx.plugin(Agent)', 'await agent.run()',
    'ctx.on("turn/end", next)', 'const tools = ctx.tools', 'await session.append(event)',
    'return next()', 'ctx.effect(() => dispose)', 'const { skills } = ctx',
    'yield tool.result', 'type Context = Harness', 'MCP.connect()',
    'useSession()', 'const workspace = cwd', 'await runtime.start()', '// Creator Mode',
  ] as readonly string[],
  frameRate: 24,
  rippleDurationMs: 5700,
} as const

/** atlas 的 data URL，由 esbuild 的 define 在构建时注入。 */
declare const __WHALE_ATLAS_URL__: string

interface WhaleArtwork {
  readonly activeOpacity: number
  readonly fontSize: number
  readonly phrases: readonly string[]
  readonly frameRate: number
  readonly rippleDurationMs: number
}

/** 一只已挂载鲸鱼的控制口（与宿主 PixelWhaleHandle 同形）。 */
export interface PixelWhaleHandle {
  play: () => void
  redraw: () => void
  dispose: () => void
}

interface CodeFill {
  resize(canvas: HTMLCanvasElement, width: number): void
  paint(ctx: CanvasRenderingContext2D, pixels: Uint8ClampedArray, frame: number,
    left: number, top: number, width: number, level: number): void
  dispose(): void
}

const NO_WHALE: PixelWhaleHandle = { play: () => {}, redraw: () => {}, dispose: () => {} }

/**
 * 文字填充缓存：用同一批帧做 destination-in 遮罩，把等宽代码短语裁成鲸鱼形状。
 * 逐字移植 code-fill.ts，只有 `options` / `atlas` 的传参形状不变。
 */
function createCodeFill(
  options: WhaleArtwork, atlas: { width: number; height: number; columns: number; frames: number },
): CodeFill | undefined {
  const lettering = document.createElement('canvas')
  const mask = document.createElement('canvas')
  const ink = lettering.getContext('2d')
  const matte = mask.getContext('2d')
  if (ink === null || matte === null) return undefined
  mask.width = atlas.width
  mask.height = atlas.height
  const alpha = matte.createImageData(atlas.width, atlas.height)
  const stride = atlas.width * atlas.columns

  function opacity(pixels: Uint8ClampedArray, frame: number, x: number, y: number): number {
    const offsetX = (frame % atlas.columns) * atlas.width
    const offsetY = Math.floor(frame / atlas.columns) * atlas.height
    return pixels[((offsetY + y) * stride + offsetX + x) * 4 + 1] as number
  }

  return {
    resize(canvas: HTMLCanvasElement, width: number): void {
      const height = width * atlas.height / atlas.width
      const dpr = Math.min(devicePixelRatio, 2)
      lettering.width = Math.ceil(width * dpr)
      lettering.height = Math.ceil(height * dpr)
      ink.setTransform(dpr, 0, 0, dpr, 0, 0)
      const style = getComputedStyle(canvas)
      ink.fillStyle = style.getPropertyValue('--home-whale-code-ink')
      ink.font = `500 ${options.fontSize}px ${style.fontFamily}`
      ink.textBaseline = 'middle'
      let seed = 0x9e3779b9
      const random = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
        return seed / 0x1_0000_0000
      }
      const words: { text: string; x: number; y: number; room: number; alpha: number }[] = []
      for (let y = options.fontSize; y < height; y += options.fontSize * 1.2) {
        for (let x = -random() * options.fontSize * 10; x < width;) {
          const text = options.phrases[Math.floor(random() * options.phrases.length)] as string
          const room = ink.measureText(text).width
          words.push({ text, x, y, room, alpha: 0.65 + random() * 0.35 })
          x += room + options.fontSize * (0.35 + random() * 0.65)
        }
      }
      for (const word of words) {
        ink.globalAlpha = word.alpha
        ink.fillText(word.text, word.x, word.y)
      }
      ink.globalAlpha = 1
    },

    paint(ctx: CanvasRenderingContext2D, pixels: Uint8ClampedArray, frame: number,
      left: number, top: number, width: number, level: number): void {
      for (let y = 0; y < atlas.height; y++) {
        for (let x = 0; x < atlas.width; x++) {
          alpha.data[(y * atlas.width + x) * 4 + 3] = opacity(pixels, frame, x, y)
        }
      }
      matte.putImageData(alpha, 0, 0)
      const height = width * atlas.height / atlas.width
      ctx.globalAlpha = level
      ctx.drawImage(lettering, left, top, width, height)
      ctx.globalAlpha = 1
      ctx.globalCompositeOperation = 'destination-in'
      ctx.drawImage(mask, left, top, width, height)
      ctx.globalCompositeOperation = 'source-over'
    },

    dispose(): void {
      lettering.width = lettering.height = mask.width = mask.height = 0
    },
  }
}

/**
 * 绑定一只不接管鼠标、初始全透明的背景鲸鱼（照抄 renderer.ts 的 attachPixelWhale）。
 * 缺 Canvas 2D 时返回空操作句柄，登录页照常可用；atlas 解码失败只停装饰并告警。
 */
export function attachPixelWhale(
  canvas: HTMLCanvasElement, options: WhaleArtwork, atlasUrl: string,
): PixelWhaleHandle {
  const context = canvas.getContext('2d')
  if (context === null) return NO_WHALE
  const ctx = context
  const image = new Image()
  const media = matchMedia('(prefers-reduced-motion: reduce)')
  let pixels: Uint8ClampedArray | undefined
  let started: number | undefined
  let loading = false
  let disposed = false
  let failed = false
  let visible = true
  let frame = 0
  let layoutFrame = 0
  let last = -Infinity
  let width = 0
  let height = 0
  let sceneWidth = 0
  let left = 0
  let top = 0
  let fill: 'pixels' | 'code' = 'code'
  let code: ReturnType<typeof createCodeFill> | undefined

  const moving = () => !media.matches
  const drawable = () => !disposed && !document.hidden && visible && width > 0 && height > 0

  function clear(): void {
    ctx.clearRect(0, 0, width, height)
  }

  function stop(): void {
    cancelAnimationFrame(frame)
    frame = 0
    started = undefined
    clear()
  }

  function fail(error: unknown): void {
    if (disposed) return
    failed = true
    stop()
    console.warn('Home whale animation is unavailable; home remains usable. Reload the page to retry.', error)
  }

  function paint(now: number): void {
    clear()
    if (pixels === undefined || started === undefined) return
    const progress = (now - started) / options.rippleDurationMs
    if (progress >= 1) {
      started = undefined
      return
    }
    const index = Math.floor(progress * ATLAS.frames)
    const offsetX = (index % ATLAS.columns) * ATLAS.width
    const offsetY = Math.floor(index / ATLAS.columns) * ATLAS.height
    const stride = ATLAS.width * ATLAS.columns
    const cell = sceneWidth / ATLAS.width
    const fade = Math.min(1, progress * 15, (1 - progress) * 10)
    if (fill === 'code' && code !== undefined) {
      code.paint(ctx, pixels, index, left, top, sceneWidth, Math.min(1, options.activeOpacity * 1.5) * fade)
      return
    }
    for (let y = 0; y < ATLAS.height; y++) {
      for (let x = 0; x < ATLAS.width; x++) {
        const offset = ((offsetY + y) * stride + offsetX + x) * 4
        const alpha = (pixels[offset + 1] as number) / 255
        if (alpha < 0.015) continue
        ctx.globalAlpha = alpha * options.activeOpacity * fade * 0.8
        ctx.beginPath()
        ctx.arc(left + (x + 0.5) * cell, top + (y + 0.5) * cell, (pixels[offset] as number) / 255 * cell, 0, Math.PI * 2)
        ctx.fill()
      }
    }
    ctx.globalAlpha = 1
  }

  function tick(now: number): void {
    frame = 0
    if (!drawable()) return
    if (!moving()) { stop(); return }
    if (now - last + 0.5 >= 1000 / options.frameRate) {
      paint(now)
      last = now
    }
    if (started !== undefined) frame = requestAnimationFrame(tick)
  }

  function resume(): void {
    cancelAnimationFrame(frame)
    frame = 0
    if (disposed) return
    if (!moving()) { stop(); return }
    if (!drawable()) return
    paint(performance.now())
    last = performance.now()
    if (started !== undefined) frame = requestAnimationFrame(tick)
  }

  function resize(): void {
    width = canvas.clientWidth
    height = canvas.clientHeight
    const dpr = Math.min(devicePixelRatio, 2)
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.fillStyle = getComputedStyle(canvas).color
    sceneWidth = Math.min(Math.max(width * 0.94, 720), height * 1.6, 1120) * 1.12
    const sceneHeight = sceneWidth * ATLAS.height / ATLAS.width
    left = (width - sceneWidth) / 2
    top = height * 0.43 - sceneHeight / 2
    if (code !== undefined && sceneWidth > 0) code.resize(canvas, sceneWidth)
    resume()
  }

  // 布局重绘会把整张文字画布重排一遍，所以尺寸/主题的连续变化合并成一帧
  function scheduleResize(): void {
    if (disposed || layoutFrame !== 0) return
    layoutFrame = requestAnimationFrame(() => {
      layoutFrame = 0
      resize()
    })
  }

  function begin(): void {
    if (!moving() || !drawable()) return
    if (fill === 'pixels') {
      code ??= createCodeFill(options, ATLAS)
      if (code === undefined) { fail(new Error('Home whale code Canvas context is unavailable')); return }
      code.resize(canvas, sceneWidth)
    }
    fill = fill === 'pixels' ? 'code' : 'pixels'
    started = performance.now()
    resume()
  }

  image.onload = () => {
    if (disposed) return
    const source = document.createElement('canvas')
    source.width = image.naturalWidth
    source.height = image.naturalHeight
    try {
      if (source.width !== ATLAS.width * ATLAS.columns
        || source.height !== ATLAS.height * Math.ceil(ATLAS.frames / ATLAS.columns)) {
        throw new Error('Home whale atlas dimensions do not match its frame geometry')
      }
      const reader = source.getContext('2d')
      if (reader === null) { fail(new Error('Home whale atlas Canvas context is unavailable')); return }
      reader.drawImage(image, 0, 0)
      pixels = reader.getImageData(0, 0, source.width, source.height).data
    } catch (error) {
      fail(error)
      return
    } finally {
      source.width = source.height = 0
      image.removeAttribute('src')
    }
    begin()
  }
  image.onerror = () => { fail(new Error('Home whale atlas could not be decoded')) }

  function play(): void {
    if (failed || !moving() || !drawable() || started !== undefined) return
    if (pixels !== undefined) { begin(); return }
    if (loading) return
    loading = true
    image.src = atlasUrl
  }

  const sizeObserver = new ResizeObserver(scheduleResize)
  const visibilityObserver = new IntersectionObserver(([entry]) => {
    visible = entry?.isIntersecting ?? false
    resume()
  })
  sizeObserver.observe(canvas)
  visibilityObserver.observe(canvas)
  document.addEventListener('visibilitychange', resume)
  media.addEventListener('change', resume)
  resize()
  const dispose = (): void => {
    disposed = true
    stop()
    cancelAnimationFrame(layoutFrame)
    layoutFrame = 0
    image.onload = image.onerror = null
    image.removeAttribute('src')
    pixels = undefined
    code?.dispose()
    code = undefined
    sizeObserver.disconnect()
    visibilityObserver.disconnect()
    document.removeEventListener('visibilitychange', resume)
    media.removeEventListener('change', resume)
  }
  return { play, redraw: scheduleResize, dispose }
}

/** 两次播放之间的间隔：让画面先彻底清空、留一段呼吸，才像"浮出水面—沉下去"而不是无缝抖帧。 */
const LOOP_GAP_MS = 1400

/**
 * 登录页装配：canvas 铺在卡片之后，点空白处播一次（宿主的 isBlankClick 语义），
 * 并按 data 属性决定要不要自动播 / 循环播。
 *
 * 宿主的触发条件是「点在 hero 的空白处」（PixelWhale.tsx 的 isBlankClick + CONTROLS 选择器）。
 * 登录页没有 hero，就用同样的黑名单判定：控件与卡片内部的点击不算空白。
 */
function boot(): void {
  const canvas = document.querySelector('canvas.whale')
  if (canvas === null || !(canvas instanceof HTMLCanvasElement)) return
  const whale = attachPixelWhale(canvas, WHALE_ARTWORK, __WHALE_ATLAS_URL__)
  const flag = (name: string) => canvas.dataset[name] === '1'
  const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches
  // 照抄 PixelWhale.tsx 第 13 行的控件黑名单：这些元素上的点击属于控件，不算空白
  const CONTROLS = 'button, a, input, textarea, select, label, [contenteditable], [role="button"], [role="dialog"], [role="menu"], [role="listbox"], [data-composer-card]'
  document.addEventListener('click', (event) => {
    if (event.button !== 0) return
    const target = event.target
    if (!(target instanceof Element)) return
    if (target.closest(CONTROLS) !== null) return
    if (target.closest('.card') !== null) return
    const selection = window.getSelection()
    if (selection !== null && !selection.isCollapsed) return
    whale.play()
  })
  // 自动播 + 循环：都在播放结束后隔一段再 play()，而不是改 renderer 的播放机制。
  // 每次 tick 重读 data 属性，所以验收脚本把属性一删，循环当场停住。
  function scheduleNext(delayMs: number): void {
    window.setTimeout(() => {
      if (!flag('whaleLoop') || reducedMotion()) return
      whale.play()
      scheduleNext(WHALE_ARTWORK.rippleDurationMs + LOOP_GAP_MS)
    }, delayMs)
  }
  function start(): void {
    if (reducedMotion()) return
    whale.play()
    if (flag('whaleLoop')) scheduleNext(WHALE_ARTWORK.rippleDurationMs + LOOP_GAP_MS)
  }
  if (flag('whaleAutoplay')) {
    if (document.readyState === 'complete') requestAnimationFrame(start)
    else window.addEventListener('load', () => requestAnimationFrame(start))
  }
}

if (typeof document !== 'undefined') boot()
