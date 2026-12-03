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

/**
 * 登录页**品牌行**那只 mark：宿主侧边栏「deepSeek Harness」文字左边的官方鲸鱼，
 * 逐字取自 ui-primitives/src/client/FishLogo.tsx（viewBox 与轮廓 path）。
 * 与背景动画是两码事：那是 137 帧画布图集，这是一条实心轮廓，宿主两者都用同一形状。
 * 用 currentColor 而非 favicon.svg 的写死黑色，深色主题下才不会看不见。
 */
export const BRAND_MARK_VIEWBOX = {"width":23.16,"height":17.04} as const
export const BRAND_MARK_PATH = "M22.9168 1.43018C22.6713 1.31018 22.5658 1.53918 22.4223 1.65519C22.3733 1.69269 22.3318 1.74169 22.2903 1.78669C21.9317 2.1697 21.5127 2.42121 20.9657 2.39121C20.1657 2.34621 19.4827 2.59771 18.8787 3.20973C18.7502 2.45521 18.3236 2.0047 17.6746 1.71569C17.3351 1.56568 16.9916 1.41518 16.7536 1.08867C16.5876 0.856163 16.5421 0.597155 16.4591 0.341647C16.4061 0.187643 16.3536 0.0301382 16.1761 0.00363739C15.9836 -0.0263635 15.9081 0.135141 15.8326 0.270145C15.5306 0.822162 15.4136 1.43018 15.4251 2.0462C15.4516 3.43174 16.0366 4.53527 17.1991 5.3203C17.3311 5.4103 17.3651 5.5003 17.3236 5.63181C17.2441 5.90231 17.1501 6.16482 17.0671 6.43533C17.0141 6.60784 16.9351 6.64584 16.7501 6.57033C16.1121 6.30383 15.5611 5.90931 15.074 5.4328C14.2475 4.63328 13.5 3.75075 12.568 3.05973C12.349 2.89822 12.13 2.74822 11.9034 2.60522C10.9524 1.68169 12.028 0.923165 12.277 0.833162C12.5375 0.739159 12.3675 0.41615 11.5259 0.42015C10.6844 0.42365 9.91439 0.705658 8.93286 1.08117C8.78935 1.13767 8.63835 1.17867 8.48384 1.21267C7.59332 1.04367 6.66829 1.00617 5.70226 1.11517C3.88321 1.31768 2.43016 2.1777 1.36213 3.64575C0.0790928 5.4103 -0.222916 7.41536 0.146595 9.50642C0.535106 11.7105 1.66014 13.535 3.38869 14.9616C5.18125 16.4406 7.24581 17.1657 9.60138 17.0266C11.0319 16.9441 12.6245 16.7526 14.421 15.2321C14.874 15.4576 15.3496 15.5476 16.1381 15.6151C16.7456 15.6716 17.3306 15.5851 17.7836 15.4911C18.4931 15.3411 18.4441 14.6841 18.1876 14.5636C16.1081 13.595 16.5646 13.9891 16.1496 13.67C17.2061 12.42 18.8202 10.1979 19.3182 7.17235C19.3672 6.83834 19.4297 6.36783 19.4222 6.09732C19.4182 5.93231 19.4562 5.86831 19.6447 5.84931C20.1657 5.78931 20.6712 5.64681 21.1357 5.3913C22.4833 4.65528 23.0268 3.44624 23.1548 1.9972C23.1738 1.77569 23.1508 1.54668 22.9168 1.43018ZM11.1749 14.4736C9.15936 12.889 8.18184 12.3675 7.77832 12.39C7.40081 12.4125 7.46881 12.8445 7.55182 13.126C7.63882 13.404 7.75182 13.5955 7.91033 13.8396C8.01983 14.0011 8.09533 14.2411 7.80083 14.4216C7.15181 14.8231 6.02327 14.2866 5.97027 14.2601C4.65673 13.4865 3.5587 12.4655 2.78467 11.069C2.03715 9.72493 1.60314 8.28289 1.53164 6.74384C1.51264 6.37233 1.62214 6.24082 1.99215 6.17332C2.47916 6.08332 2.98118 6.06432 3.46769 6.13582C5.52476 6.43633 7.27581 7.35586 8.74385 8.8129C9.58188 9.64243 10.2159 10.634 10.8689 11.6025C11.5634 12.631 12.3105 13.611 13.262 14.4146C13.598 14.6961 13.866 14.9101 14.1225 15.0681C13.349 15.1546 12.058 15.1731 11.1749 14.4746L11.1749 14.4736ZM12.141 8.25988C12.141 8.09488 12.273 7.96338 12.439 7.96338C12.4765 7.96338 12.5105 7.97088 12.541 7.98188C12.5825 7.99688 12.6205 8.01938 12.6505 8.05338C12.7035 8.10588 12.7335 8.18088 12.7335 8.25988C12.7335 8.42489 12.6015 8.55639 12.4355 8.55639C12.2695 8.55639 12.141 8.42489 12.141 8.25988ZM15.1415 9.79893C14.949 9.87793 14.7565 9.94544 14.5715 9.95294C14.2845 9.96794 13.9715 9.85143 13.8015 9.70893C13.5375 9.48742 13.3485 9.36342 13.2695 8.97691C13.2355 8.8119 13.2545 8.55639 13.2845 8.40989C13.3525 8.09438 13.277 7.89187 13.0545 7.70787C12.8735 7.55786 12.643 7.51636 12.39 7.51636C12.2955 7.51636 12.209 7.47486 12.1445 7.44136C12.039 7.38886 11.9519 7.25735 12.035 7.09585C12.0615 7.04335 12.19 6.91584 12.22 6.89334C12.5635 6.69784 12.9595 6.76184 13.326 6.90834C13.6655 7.04735 13.9225 7.30236 14.292 7.66287C14.6695 8.09838 14.7375 8.21838 14.9525 8.54539C15.1225 8.8009 15.277 9.06341 15.3831 9.36392C15.4471 9.55142 15.3641 9.70493 15.1415 9.79893Z"
export const BRAND_MARK_PATH_SHA256 = "5bee701f39229e6dbb3950e8ed7fe69aedc6de462df916ace5e84563715abc47"
