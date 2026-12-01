/**
 * 宿主「新会话」背景鲸鱼（PixelWhale）的美术与行为快照 —— **由 `node scripts/extract-whale.mjs` 生成，请勿手改**。
 *
 * 来源（逐字读取，不是重写）：
 * · D:/deepseek-harness/packages/client/ui-brand-official/src/client/home-whale/renderer.ts
 *   → ATLAS 帧几何、场景定位公式、淡入淡出、点半径与不透明度、DPR 上限
 * · D:/deepseek-harness/packages/client/ui-brand-official/src/client/home-whale/artwork.ts
 *   → activeOpacity / fontSize / frameRate / rippleDurationMs 与 16 条短语
 * · D:/deepseek-harness/packages/client/ui-brand-official/src/client/home-whale/code-fill.ts
 *   → 文字排布的 LCG 种子与常数、行距与抖动比例
 * · D:/deepseek-harness/packages/client/ui-brand-official/src/client/home-whale/PixelWhale.tsx
 *   → 「点空白才播」的控件黑名单
 * · D:/deepseek-harness/packages/client/ui-brand-official/src/client/home-whale/PixelWhale.module.css
 *   → 画布外观：不透明度、灰度滤镜、墨色 token、等宽字体
 * · D:/deepseek-harness/packages/client/ui-brand-official/src/client/assets/breach-atlas.webp（189208 字节）
 *
 * 用途：`tests/whale-artwork.test.mjs` 用它核对「移植版有没有跟宿主漂」。
 * 登录页实际用的是 `src/whale-browser.ts`（同一批参数的移植），构建时 atlas 以 data URL 注入。
 *
 * atlas sha256：6ab7c778b7085b0248525bd5640933eee2891c836ba33129a1bd6bbae80eaf63
 */

/** sprite 帧几何：137 格、每格 192×108、每行 12 列（单张静态 webp，逐帧由 JS 切片）。 */
export const WHALE_ATLAS = {"width":192,"height":108,"columns":12,"frames":137} as const
export const WHALE_ATLAS_SHA256 = "6ab7c778b7085b0248525bd5640933eee2891c836ba33129a1bd6bbae80eaf63"
export const WHALE_ATLAS_BYTES = 189208

/** 官方美术参数：这些值是设计的一部分，不是部署配置。 */
export const WHALE_ARTWORK = {"activeOpacity":0.65,"fontSize":7,"frameRate":24,"rippleDurationMs":5700} as const
export const WHALE_PHRASES = [
  "// Everything is a plugin",
  "ctx.plugin(Agent)",
  "await agent.run()",
  "ctx.on(\"turn/end\", next)",
  "const tools = ctx.tools",
  "await session.append(event)",
  "return next()",
  "ctx.effect(() => dispose)",
  "const { skills } = ctx",
  "yield tool.result",
  "type Context = Harness",
  "MCP.connect()",
  "useSession()",
  "const workspace = cwd",
  "await runtime.start()",
  "// Creator Mode",
] as const

/** 场景几何：鲸鱼在画布里的尺寸与落点公式里的常数。 */
export const WHALE_GEOMETRY = {"widthRatio":0.94,"minWidth":720,"heightRatio":1.6,"maxHeight":1120,"scale":1.12,"anchorY":0.43} as const

/** 画布外观：宿主 CSS 里的不透明度、灰度与墨色来源。 */
export const WHALE_LOOK = {"opacity":0.18,"filter":"grayscale(1)","color":"var(--dsw-alias-label-secondary)","codeInk":"var(--dsw-alias-label-primary)","fontFamily":"var(--ds-font-family-code)"} as const

/** 播放行为：帧率、点半径下限、淡入淡出曲线、随机种子与「空白」判定。 */
export const WHALE_BEHAVIOUR = {"reducedMotionQuery":"(prefers-reduced-motion: reduce)","lineAdvanceRatio":1.2,"alphaJitter":[0.65,0.35],"spacingRatio":[0.35,0.65],"seed":"0x9e3779b9","lcgMultiplier":"1664525","lcgIncrement":"1013904223","dotAlphaCutoff":0.015,"dprCap":2,"fadeEase":[15,10],"dotOpacityScale":0.8,"codeOpacityScale":1.5,"controlsSelector":"button, a, input, textarea, select, label, [contenteditable], [role=\"button\"], [role=\"dialog\"], [role=\"menu\"], [role=\"listbox\"], [data-composer-card]"} as const

/**
 * 宿主画布的两支墨色（alias 解析成实际 rgb）：点阵走 label-secondary，代码文字走 label-primary。
 * 登录页在宿主 shell 之外用不了 var()，只能照抄这份解析结果，所以它属于美术而不是配色偏好。
 */
export const WHALE_THEME = {"light":{"labelSecondary":"rgb(97, 102, 107)","labelPrimary":"rgb(15, 17, 21)"},"dark":{"labelSecondary":"rgb(207, 211, 214)","labelPrimary":"rgb(249, 250, 251)"}} as const

/** 代码文字填充用的字体栈（按它量字宽，换栈排版就不是同一团字）。 */
export const WHALE_CODE_FONT_STACK = "'SF Mono', 'JetBrains Mono', 'Fira Code', Consolas, 'Liberation Mono', Menlo, Courier, 'PingFang SC', 'Microsoft YaHei'"
