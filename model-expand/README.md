# 模型增强（Model Expand）

中文名**模型增强**、英文名 **Model Expand** 的 DeepSeek Harness（DSH）插件：给 DSH 的**模型层**做增强——
模型清单、模型选择、单次模型调用在 HTTP 层的行为，这些想在宿主之外加强的事。

已落地的第一项功能是 **进程级 fetch 超时覆盖**，并配一个**模型设置页里的编辑入口**：
把 Node 全局 fetch 的两个 HTTP 计时器抬起来（默认各 30 分钟），让慢模型不再被五分钟那道默认墙砍断；
这两项在 **设置 → 模型** 页「添加模型提供商」下面那一行的一个框里改——填一个数同时改掉两个计时器，
**保存当场生效、不用重启**。
机制移植自上游 [`dsh-fetch-timeouts`](https://github.com/d3vmeh/dsh-fetch-timeouts)（MIT，v0.1.1，
只有宿主半区），界面那一层与就地生效是本仓库自己加的；来源与逐项改动见文末「许可证与致谢」。

> **短名为什么带 `-expand`**：插件行按 `id` 认身份，与宿主已有行撞名会在组合时把宿主那一行顶掉。
> `model-expand` 已与 DSH 0.2.3-alpha.3 / alpha.4 两份检出里的 `packages/bundle/base/cordis.patch.yml`
> 与 `packages/bundle/web-app/cordis.patch.yml` 核对过：宿主那边与模型相关的行 id 是
> `agent-default-model`、`ui-model-selection`、`ui-settings-models`、`subagent-model-selection-settings`，
> 既没有 `model` 也没有 `model-expand`，所以这一行不顶掉谁。
> 上游同类插件的行 id 是 `fetch-timeouts`，与本行**不同名**：两个 bundle 同时装会叠两层包装
> （各改各的配置文档，后装的那一份在外层），要换过来就卸掉上游那个。
> 界面里显示的名字来自 `locale/*.json` 的 `meta.title`，与短名无关。

## 功能

### 宿主半区：进程级 fetch 超时

- **抬高两个 HTTP 计时器**：`headersTimeoutMs`（允许多久收到响应头）与 `bodyTimeoutMs`
（允许响应体两个分块之间静默多久），默认各 **30 分钟**；填 `0` 或留空＝"没填"，
把覆盖一起清掉、各自回默认。
  Node 内置 `fetch` 默认给这两个各兜 300 秒，DSH 的模型适配器走的就是它，所以 Ollama、LM Studio
  这类"想了五分钟还没回话"的模型会被当场断成 `UND_ERR_HEADERS_TIMEOUT` / `UND_ERR_BODY_TIMEOUT`。
- **包一层，不顶掉宿主的路由**：DSH 0.2 在插件装载之前已经装了按 `HTTP_PROXY` / `HTTPS_PROXY` /
  `NO_PROXY` 逐请求选路的路由；本插件只改写 `dispatch` 一个入口，**请求自己写了超时就用它自己的**，
  选路、连接、关闭都还是宿主那一位的。设了 `NODE_USE_ENV_PROXY` 时才改用 undici 的
  `EnvHttpProxyAgent`（与 Node 自己的口径一致），此时宿主的路由规则会被 undici 的替掉。
- **配置一改就重装，不叠层**：`settings/document-updated` 只认本行 id；同一份数值不重新包装，
  退场时只在"当前全局还是我们这一层"才归还，卸载或停用不留半套配置。
- **启动与每次生效都有一行说明**：DSH 不把插件日志打到控制台（cordis 的 LoggerService 只留内存
  buffer，宿主装的诊断 collector 只收 warn/error），所以本插件自带一份 exporter，**只**把
  `model-expand:` 开头的行转成 stdout：

  ```text
  model-expand: headers 1800000 ms, body 1800000 ms (process-wide)
  ```

### 浏览器半区：模型设置页那一行

- 位置在 **设置 → 模型** 页提供商列表与「添加模型提供商」按钮**之后**——登记进宿主给外部插件的
  `settings.models.footer` 座位（上游注释写明它是 "after the provider rows and the add controls"），
  **按座位的自然位置渲染，不再用 flex `order` 改宿主那一页的兄弟顺序**
  （实测：列表底 348px、添加控件底 416px、本行 458–747px，见下方「开发」）。
  框下方还会列出这一保存会碰到的每一家自定义提供商。
- **一个框管四处**：框里那一个数一次写进本插件的 `headersTimeoutMs` 与 `bodyTimeoutMs`
  （两个字段各暂存一次，保存时由上游合成同一道 revision 护栏的一次 `mutate`，不会只改一半），
  再把**同一个数**写进每个自定义提供商的 `timeoutMs` 与 `streamIdleTimeoutMs`
  （宿主 pi-ai 行的 `config.providers.<id>`：`packages/llm/llm-pi-ai/src/config.ts:404` 整块是
  `.volatile()` 的字典，按路径就地写是允许的，见 `packages/settings/settings/src/schema.ts:74-79`）。
  两边按语义配对，不是同名硬凑：响应头 ↔ 提供商 `timeoutMs`（上游注释
  "HTTP/provider SDK timeout"），响应体 ↔ `streamIdleTimeoutMs`（上游注释
  "provider idle time while one stream read is outstanding"）。提供商的 baseURL、模型表、
  密钥引用一个都不碰。两个已存值原本不一致时，框旁把两个现值都念出来，说清保存会统一它们。
- **写提供商在界面这一侧**：配置变更事件是在宿主的 HMR 事务里同步发出的，而在事务里再写别人的
  配置会被直接拒（`packages/boot/hmr/src/index.ts:269` 的
  `HMR transactions cannot be nested`；真机先撞到，试过挪到定时器也不管用——那闸是
  AsyncLocalStorage 的）。页面那一笔是另起一发 remote 请求，本来就站在事务外面。
  代价说清：**手改 patch 文件不会扇到提供商**，只改本插件自己那两项；要统一就在界面保存一次。
  提供商文档被别人抢先改过时，带护栏那次会被拒，随后不带护栏补发一次，再不成才报"没写进去"。
- **`0` 与留空都等于"没填"**：四处一起清掉覆盖——本插件回 30 分钟，提供商那两项被删掉、
  退回 pi-ai 自己的默认（300 秒）。不是"关掉"：提供商的 `streamIdleTimeoutMs` 最小值是正数，
  写 0 会被上游校验拒掉，所以 0 只能按清除处理。
- 字段走宿主自己的配置文档通道（`configForms` → `remote.settings` → profile patch），
  暂存草稿、只有保存才写、离开页面丢弃、带 revision 护栏——全是上游 `SettingsFormModel` /
  `SettingsForm` / `SettingsValueField` 的现成语义，本插件只登记字段与话术。
- **保存当场生效**：界面写进去之后宿主日志立刻换成新数值，不用重启 DSH。
- 那一行下面会跟一句保存结果（已同步哪几家 / 已清除 / 提供商没写进去），走官方表单框现成的状态位。
- 负数与带小数当场拒收；profile 只读时那一框禁用并说明原因；只有提供商那份不可写时，
  本插件这两行照样存下，界面单独提示提供商没写进去。
- **配置只有一个来路**：本插件的宿主半区调了 `settings.configure({ auto: false })`，
  所以插件页那一行不再自动出现同一份表单（真机核对：插件页里搜 `headersTimeoutMs` 命中 0 处）。
- 停用或卸载：那一行连同样式整体消失，模型页回到原样。

### 明确不做的事

不改宿主已有的模型选择、不动 `agent-default-model` 那行、不引入第二个模型配置源，
也不改 `web_fetch`（它自己按请求建 agent，不走全局 dispatcher）。

## 环境要求

- DSH `>=0.2.3-alpha.3 <0.3.0`（`engines.dsh` 是唯一兼容性判据）。下限取**测试环境**那条线：
  `D:\dsh-test\deepseek-harness` 停在 `dsh-v0.2.3-alpha.3`（cordis 实装 4.2.0-alpha.2）；
  开发时在用的那台是 0.2.3-alpha.4（cordis 4.2.0-alpha.3），同一区间都覆盖。
- Node `>=22.19.0`（已写进 `engines.node`）：随包发布的 undici 8 要求这条线。
- **两个半区**：宿主半区 `lib/index.js` + `lib/dispatcher.js`；浏览器半区 `lib/client.js`
  （单文件经典脚本，一条 `window.__ModuleLoader__.load` 登记）。界面那一行只在带 web 客户端的装配里出现，
  且需要宿主装了 `@deepseek-ai/dsh-client-ui-settings`（提供 `configForms`）与
  `@deepseek-ai/dsh-client-locale`——这两样写进了 `package.json` 的 `dsh.client.inject`，
  缺了就没有那一格座位，宿主半区的超时覆盖照旧生效。
  扇出到提供商还要装配里有 `llm-pi-ai` 那一行（页面按命名空间 `llm-pi-ai` 读写它的
  `providers`）；没有这一行时界面会说明"这份配置里还没有自定义提供商"，本插件自己那两项照写。
- 依赖分工：`undici`（^8.10.0）随包发布，走 `dependencies`；宿主提供的包一律 peer + dev 钉版
  （`@deepseek-ai/cordis`、`@deepseek-ai/schemastery`、`@deepseek-ai/dsh-settings`、
  `@deepseek-ai/dsh-client-ui-settings`、`-ui-primitives`、`-locale`），另有三份只为类型：
  `-ui-slots`、`-ui-settings-models`、`-ui-renderer` + `@types/react`（不进用户安装）。
  `scripts/check-manifest.mjs` 会逐条核对这份分工，并卡住"运行期不许 import cordis""浏览器半区
  只许 require `react` 与宿主通用组件包"两条。
- **两个字段必须带 `.volatile()`**：宿主的设置门面只把 volatile 字段算进可编辑的配置文档
  （`packages/settings/settings/src/index.ts:308-309`），漏标就是"界面那一行永远不出现"，
  只能在 patch 文件里改。本轮真机就是这么发现的，判据写在 CODEMAP。

## 安装

已上架 npm：包名 `@jie2gg/dsh-plugin-model-expand`（当前 `0.0.1`）。在 DSH 的**插件**页点
**添加插件**、填这个包名（走 npm 拉包），装完在这一行上启用；等价的 CLI 写法是
`dsh plugin --profile <name> add @jie2gg/dsh-plugin-model-expand`。
**启用或停用之后要重启一次 DSH 才算数**——宿主的 `/api/reload` 会跳过需要重新组合的插件行
（见 [CODEMAP.md](CODEMAP.md)「框架事实」第 5 条）。

开发时装本地检出走另一条路：

```sh
cd model-expand
pnpm install
pnpm run build          # 两半区一起出：tsc(host) → tsc(client) → finalize-client
```

然后在插件页填本目录绝对路径，或在仓库根 `dsh plugin --profile <name> add ./model-expand`。
`lib/` 不入库：按本地目录或 git 地址装之前**必须先构建**，否则到手缺 `lib/` 会加载失败
（npm 包里带构建好的 `lib/`，这条路不用自己构建）。

卸载与残留：本插件不写自己的配置文件、不建存储目录、不存凭据；停用或卸载后界面那一行连同样式
整体消失，全局 dispatcher 归还给先前那一份。两个设置项写在 profile 的 patch 层里，要连它们一起
清掉就在界面点「恢复默认」，或删掉 patch 里 `- id: model-expand` 那一段。

## 使用

见 [docs/DETAIL.zh.md](docs/DETAIL.zh.md)（DSH 插件详情页中文界面显示的就是它）。要点：
**设置 → 模型** → 「添加模型提供商」下面那一行「请求超时」里的一个框 → 填一个数、点保存就生效
（两个计时器一起变）；留空或点「恢复默认」两项一起回到 30 分钟，写 `0` 就是两个都关掉；
建议顺手把 DSH 自己的 `streamIdleTimeoutMs` / `timeoutMs`
抬到不低于这里的值，否则会先被它砍。

## 开发

```sh
pnpm install
pnpm run check          # 两套 tsconfig 的类型检查 + scripts/check-manifest.mjs（116 条契约断言）
pnpm run build          # clean → tsc(host) → tsc(client) → finalize-client（核验单文件经典脚本）
pnpm test               # build 之后 node --test tests/*.test.mjs：35 项，全部离线
```

离线测试盯的是**行为**，最要紧的几条：

- `tests/apply.test.mjs`（14 项）：本机 HTTP 服务器实测——不回话时在配置的 800ms 附近断成
  `UND_ERR_HEADERS_TIMEOUT`、回了头再装死断成 `UND_ERR_BODY_TIMEOUT`；先用 `Agent` + `factory`
  装一份"像宿主那样按 origin 选路"的路由，验证**只加超时、不改选路**、退场后路由还在位且没被关掉；
  配置改动就地重装且同值不重装；没有 `settings` 服务时照样装载、退场照样归还；
  `configure({auto:false})` 恰好调一次；`Config` 的字段是 volatile 读数柄。
- `tests/dispatcher.test.mjs`（4 项）：`withTimeouts` 只补没写的值、其余成员透传；
  `envProxyAgent` 跟 Node 一样只认 `NODE_USE_ENV_PROXY`。
- `tests/client.test.mjs`（14 项）：把 `lib/client.js` 放进 `node:vm`，用模块表替身跑起来——
  登记的是 `settings.models.footer` 座位、暂存表里两个字段都在（合并的是一个框，不是砍字段）、
  一次输入同时暂存两项、一次恢复默认同时清两项、只渲染**一个** `SettingsValueField`、
  两个已存值不一致时提示行把它们都念出来、样式里不许再出现 `order:` / `:has()`
  （那是上一版抬位置用的，已撤）、en/zh 键表成对、退场把表单订阅收回。
  扇出这几条盯得最细：一个正数写两家各两个字段并带上那一行的 revision；`0`/留空改成 4 条
  `unset`；**有覆盖才写数**（保存时不带用户层就一律清除，哪怕框里显的就是默认那个数）；
  没提供商不空跑 mutate；不可写与两次都被拒各归一句；带护栏那次被拒后要补发一次无护栏的写。
- `tests/model-expand.test.mjs`（3 项）：入口形状、产物运行期依赖白名单、行 id 与 patch 对案。

真机验收**只在测试环境跑**（本体 `D:\dsh-test\deepseek-harness`、home
`D:\dsh-test\deepseek-harness-home`，不得越界；规则见仓库
[CONTRIBUTING.md](../CONTRIBUTING.md)「测试环境」）：

```sh
# 先 pnpm run build（lib/ 不入库）
node ../scripts/dsh-test-env.mjs install model-expand
node ../scripts/dsh-test-env.mjs dump model-expand    # 组合里该出现这一行
node ../scripts/dsh-test-env.mjs start                # 3180，--no-open
node ../scripts/dsh-test-env.mjs status               # 取访问 URL（带 token）
node tests/live/browser-ui.mjs --url "http://127.0.0.1:3180/?token=…"
node ../scripts/dsh-test-env.mjs stop
node ../scripts/dsh-test-env.mjs remove model-expand
node ../scripts/dsh-test-env.mjs dump model-expand    # 应当 0 命中
```

`tests/live/browser-ui.mjs` 用 Playwright 真开一次浏览器，**15 条判据全过**（2026-12-13 这一版界面，
测试环境 dsh-v0.2.3-alpha.3）：那一行落在提供商列表与「添加模型提供商」之下（实测列表底 348px、
添加控件底 416px、本行 458–747px）；只有**一个**框，提示写清它一次改四处，并把会被写到的提供商
列出来（现场是 `cu`）；填 45000 保存后宿主日志当场变成 `headers 45000 ms, body 45000 ms`
（两个计时器一起变，不重启），**profile patch 里 `providers.cu` 的 `timeoutMs` 与
`streamIdleTimeoutMs` 也同时变成 45000**，界面补一句「自定义提供商已同步：cu」；
点「恢复默认」后本插件两项回到 1800000，patch 里提供商那两行被删掉、界面说「已清除」；
插件页不再自动出现这份表单；控制台零未捕获异常。脚本收尾会把测试 profile 的 patch
**还原成跑之前的样子**（这一轮验证会改到提供商那两项），截图留在
`artifacts/0.0.1/browser-models-timeouts.png`（不入库）。

脚本里两条实测经验，改这个测试前先读：

1. 上游的「恢复默认」点下去**会直接写出去**（按钮立刻变「保存中」），不要假设还要再点一次保存；
2. 宿主日志那行到得比客户端那次写的落定早——上一次写还在飞的时候改下一笔，草稿会被
   上游的"按已接受值重新播种"吃掉，看着就像没改。脚本因此每一步都先等页面空闲再动。

## 项目结构

```text
model-expand/
├── package.json          # 包元数据 + dsh.bundle.patch + dsh.client（web / immediately / inject）
├── cordis.patch.yml      # bundle 入口：一条宿主插件行，注释里写着两个覆盖示例
├── icon.svg              # 插件列表图标（自包含 SVG，带 role="img" 与 aria-label）
├── src/
│   ├── index.ts          # 宿主半区：name / Config（volatile 两项）/ apply（就地重装、关自动页）
│   ├── dispatcher.ts     # 纯逻辑：DEFAULT_MS / envProxyAgent / withTimeouts（不碰 ctx）
│   ├── client.ts         # 浏览器半区：座位登记 + 官方表单件 + 落点样式（单文件、无相对 import）
│   └── client-globals.d.ts # 模块表登记面 window.__ModuleLoader__ 的窄声明
├── locale/
│   ├── en.json           # meta.title / description / detail（英文）
│   └── zh.json           # 同上（中文「模型增强」）
├── docs/
│   ├── DETAIL.md         # 插件详情页正文（英文）
│   └── DETAIL.zh.md      # 插件详情页正文（中文）
├── scripts/
│   ├── clean-lib.mjs     # 构建前清空 lib/
│   ├── finalize-client.mjs # 浏览器半区产物的形状核验与定型
│   └── check-manifest.mjs # 字段契约断言（含双半区与依赖分工）
├── tests/
│   ├── apply.test.mjs        # 装载/退场/就地重装 + 真实 HTTP 超时 + 宿主路由保留
│   ├── dispatcher.test.mjs   # 纯函数四条
│   ├── client.test.mjs       # vm 沙箱跑浏览器半区产物 + 当场渲染元素树
│   ├── model-expand.test.mjs # 入口形状、产物依赖白名单、行 id 对案
│   └── live/browser-ui.mjs   # 真机界面验收（Playwright，需测试实例）
├── tsconfig.host.json
├── tsconfig.client.json
├── CODEMAP.md            # AI 专用代码地图
├── README.md             # 本文件
└── CHANGELOG.md          # 版本变更记录（当前只有 Unreleased）
```

## 相关文档

- 仓库规范：[CONTRIBUTING.md](../CONTRIBUTING.md)（结构、必需字段、版本、验收八步门禁、测试环境）。
- AI 导航：[AGENTS.md](../AGENTS.md)；本插件的代码地图：[CODEMAP.md](CODEMAP.md)。
- 上游同类实现：[d3vmeh/dsh-fetch-timeouts](https://github.com/d3vmeh/dsh-fetch-timeouts)（MIT）；
  它讨论这个问题的现场（Ollama 上 20 分钟的文件写入）在该仓库 README 里。
- DSH 上游文档：[插件配置与 `dsh` 字段](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/config.zh.md)、
  [打包与安装插件](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.zh.md)、
  [设置页插件（浏览器半区）](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/cookbook/adding-a-settings-card.zh.md)、
  [模型提供商与那两个旋钮](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/providers.zh.md)。
  这些是参考资料，落地前要用当时所用 DSH 版本的源码与实机行为复核。

## 许可证与致谢

- 本插件以 Apache-2.0 许可，全文见仓库根 [LICENSE](../LICENSE)。
- **移植来源**：[`dsh-fetch-timeouts`](https://github.com/d3vmeh/dsh-fetch-timeouts) v0.1.1
  （上游 HEAD `2b4e09b`，**MIT** 许可，作者 d3vmeh）。**属于它的**：抬两个 HTTP 计时器的机制与默认值
  30 分钟、`0` 关掉一个计时器、「包一层不顶掉宿主路由」、`NODE_USE_ENV_PROXY` 的处理、
  以及"插件日志默认看不见，所以自己登记 exporter 只转自己那几行"的做法。这部分实现仍适用其原许可，
  本仓库的 Apache-2.0 不改变也不取代它的条款。
- **本仓库自己加的**：TypeScript 化并拆成两个模块；行 id 与日志前缀改成 `model-expand`；
  设置项改走宿主提供的 `@deepseek-ai/schemastery`（并按宿主要求把两个字段标成 `.volatile()`）；
  `engines.dsh` / `engines.node`；**模型设置页那一行界面**（座位登记、`configForms` 接线、
  落点样式、中英文文案）；**保存即就地生效**与 `settings.configure({ auto: false })`；
  测试从 vitest 改成 `node --test` 并补了产物与界面两层检查；双语元信息与详情文档、图标、
  代码地图与 CHANGELOG。
- 无 vendored 上游代码；`icon.svg` 是本插件原创绘制。
- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（MIT）——宿主项目；
  界面那几件（`SettingsForm` / `SettingsFormModel` / `SettingsValueField`）与模型页座位都来自它。
