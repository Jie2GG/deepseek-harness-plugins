# 插件开发规范

本文件是本仓库插件结构、必需字段、依赖、版本、代码地图、测试与交付的**唯一权威**。
[AGENTS.md](AGENTS.md) 只承载 AI 导航与常设约束，规则细节一律链接到这里，不在两处复述。

标注口径：**必须** = 违反即不合格（字段与结构类问题会表现为 manifest 诊断、安装阻塞或验收失败）；
**推荐** = 默认照做，偏离要在交付说明里写原因；
**可选** = 由插件复杂度决定，不做要求。DSH 自身的机制以上游官方文档为准（见文末「官方文档篇目」），
本文只写本仓库怎么执行，不复制上游教程；那些篇目是**参考资料**，动手前还要与当前上游代码和实际
运行行为互相核对。

## 目录

- [快速开始](#快速开始)
- [仓库形态](#仓库形态)
- [标准目录结构](#标准目录结构)
- [package.json 必需字段](#packagejson-必需字段)
- [cordis.patch.yml：bundle 入口](#cordispatchymlbundle-入口)
- [依赖怎么分](#依赖怎么分)
- [DSH 版本兼容](#dsh-版本兼容)
- [Web UI 插件附加要求](#web-ui-插件附加要求)
- [展示元信息（locale/*.json）](#展示元信息localejson)
- [插件状态取值](#插件状态取值)
- [版本管理](#版本管理)
- [版本与安装验证](#版本与安装验证)
- [测试环境](#测试环境)
- [代码地图](#代码地图)
  - [分层结构](#分层结构)
  - [写法：密度优先](#写法密度优先)
  - [内容取舍：只写 AI 改代码要用的](#内容取舍只写-ai-改代码要用的)
  - [准确性优先于完整性](#准确性优先于完整性)
  - [与人类文档分离](#与人类文档分离)
  - [AI 使用地图的强制流程](#ai-使用地图的强制流程)
- [AI 代码编写规则](#ai-代码编写规则)
- [交付产物与目录卫生](#交付产物与目录卫生)
- [新增插件流程](#新增插件流程)
- [官方文档篇目](#官方文档篇目)

## 快速开始

按任务类型读对应章节，不必从头通读；下表只导航，规则本身在正文里。

| 任务 | 先读这些章节 | 交付前别漏 |
| --- | --- | --- |
| 新增插件 | 「标准目录结构」→「package.json 必需字段」→「cordis.patch.yml：bundle 入口」→「依赖怎么分」→「展示元信息（locale/*.json）」→「新增插件流程」 | 「插件状态取值」定状态；「版本与安装验证」八步门禁全跑 |
| 修改现有插件 | 目标插件的 `README.md`，以及它的 `CODEMAP.md` / `docs/codemap/`（还没有地图就读 README 的项目结构一节与源码目录树）；再看「代码地图」的 AI 强制流程、「AI 代码编写规则」 | 「版本管理」：不 bump 版本、变更记进 `Unreleased`；「版本与安装验证」与被改插件相关的步骤 |
| 发布插件 | 「版本管理」定版与发布段、「DSH 版本兼容」、「package.json 必需字段」的 `files` 与 `publishConfig` | 「版本与安装验证」八步门禁（打包清单、独立 profile、卸载清理、回归）；定版、打 Tag、发布须用户明确授权 |
| 写 Web UI 插件 | 「Web UI 插件附加要求」 | 「版本与安装验证」第 6 步的界面与中英文核对 |
| 查 DSH 自身机制 | 文末「官方文档篇目」 | 以上游当前代码与实测行为核对，别只信文档 |

「仓库形态」与「交付产物与目录卫生」两节不限于某一类任务，每次改动都适用。

## 仓库形态

- 一个顶层目录 = 一个独立插件（DSH 把这种可安装单元叫组合包 / bundle）：目录名即短名
  （小写字母、数字、连字符，例如 `session-peek/`），包名 `@jie2gg/dsh-plugin-<短名>`。
- **例外**：根 `scripts/`（若存在）放仓库级检查脚本，不是插件、不参与安装与发版；隐藏目录
  （如 `.agents/`）同样不算插件内容。
- **必须**：插件之间不共享 workspace（仓库根没有 `pnpm-workspace.yaml`），每个目录自带
  `pnpm-lock.yaml`、自己 `pnpm install`、自己构建、自己发版；**不得** import 兄弟插件目录。
- `.agents/worktrees/`（若存在）是 harness 管理的工作树池，不属于插件内容，已在根 `.gitignore` 列出。

## 标准目录结构

```text
<短名>/
├── package.json          # 必须：包元数据 + DSH 声明（见「package.json 必需字段」）
├── cordis.patch.yml      # 必须：bundle 入口，声明组装哪些 Host 插件行
├── icon.svg              # 必须：插件列表图标（由 package.json 顶层 icon 字段声明）
├── src/                  # 必须：Host 半边（Web UI 插件再加浏览器半边；内部划分自选）
├── locale/
│   ├── en.json           # 必须：展示元信息 meta.title / description / detail
│   └── zh.json           # 必须：中文展示元信息
├── docs/
│   ├── DETAIL.md         # 必须：插件详情页正文（英文），locale/en.json 的 meta.detail 指向它
│   └── DETAIL.zh.md      # 必须：插件详情页正文（中文）
├── README.md             # 必须：仓库内开发者说明（API、设计动机、限制、怎么跑检查）
├── CHANGELOG.md          # 必须：版本变更记录（Unreleased + 逐版本条目）
├── tsconfig*.json        # 必须：类型检查配置（host / client 可分两套）
├── CODEMAP.md            # 推荐：AI 专用代码地图入口，唯一读者是 agent（见「代码地图」）
├── scripts/              # 推荐：构建收尾、清单核对与专项检查脚本
├── tests/                # 推荐：离线套件；live/ 放需要真实 DSH 的检查
├── assets/               # 可选：文档配图（用了就必须进 files）
├── vendor/               # 可选：不能从 npm 解析的上游素材，逐个记许可
└── artifacts/<版本>/      # 可选：交付归档，已被根 .gitignore 忽略
```

- **必须**：`src/` 的划分按插件自身复杂度决定——`src/index.ts` + `src/client.ts`（ssh、`auth`）
  或 `src/host/` + `src/client/` + `src/shared/` 都合规，不强行统一。
- **推荐**：插件 README 的小节顺序沿用现有两个插件：功能 / 环境要求 / 安装 / 使用 / 开发 /
  项目结构 / 相关文档 / 许可证与致谢。
- **推荐**：`docs/` 下文档超过三份时补一份 `docs/INDEX.md` 按读者角色导航（auth 已有），
  新增文档必须在同一改动里登记进那张表；每份文档开头一行标明「面向」谁。
- **必须**：源码目录不要取名 `lib/`——根 `.gitignore` 的 `lib/` 匹配**任意层级**的 `lib/`，
  只有作为构建产物的 `lib/` 是刻意被忽略的。vendored 源码放 `src/client/vendored/`
  或包根 `vendor/`，否则源码会被静默漏掉、进不了提交。

## package.json 必需字段

`auth/scripts/check-manifest.mjs` 已把下列字段编成可执行断言（78 条），它读的就是 Plugin Manager
与设置页会读的东西；其它插件**推荐**补一份同构脚本当自己的门禁。

- **必须** `"name": "@jie2gg/dsh-plugin-<短名>"`，短名与目录名一致。
- **必须** `"version"`：`x.y.z` 三个数字段，语义按 SemVer（见「版本管理」）。
- **必须** `"description"` 非空；`"type": "module"`；`"main": "lib/index.js"`；`exports` 与入口一律
  指向构建产物 `lib/`，不指向 `src/`。
- **必须** `"license": "Apache-2.0"`，与仓库根 LICENSE 一致。
- **必须** `"repository.url"` 指向本仓库、`"repository.directory"` 等于目录短名。
- **必须** `exports` 至少暴露三项：`.`（Host 入口，可带 `types` 条件）、
  `"./locale/*.json": "./locale/*.json"`、`"./package.json": "./package.json"`；
  Web UI 插件再加 `"./client"`（见「Web UI 插件附加要求」）。
  Plugin Manager 与设置页在**不激活插件**的情况下就从导出的 locale JSON 读 `meta.*`。
- **必须** `"engines": { "dsh": "<SemVer 范围>" }`（判定规则见「DSH 版本兼容」）。
- **必须** `"dsh": { "bundle": { "patch": "./cordis.patch.yml" } }`。
- **必须** `"icon": "./icon.svg"`。
- **必须** `files` 含 `lib/`、`cordis.patch.yml`、`locale/*.json`、`icon.svg`、`docs`；详情文档引用了
  配图时，把配图所在的顶层目录（`assets`）紧随语言资源之后列入——漏了它，本地看着正常，
  `npm pack` 装出去就是空洞。每次新增模块或资源都同步 `files`，发布前核对实际打包清单。
- **必须**（计划发布时）`"publishConfig": { "access": "public" }` 且不残留 `"private": true`。
  当前两个插件都已去掉 `private`、都还没上架 npm，所以状态仍是 `experimental`（见「插件状态取值」）。
- **推荐** `keywords` 含 `dsh`、`dsh-bundle`。

## cordis.patch.yml：bundle 入口

- **必须**：文件以 `- insert:` 开块，块内一行 `id: <短名>`、`name: '@jie2gg/dsh-plugin-<短名>'`、
  `config: {}`。`name` 是 cordis 解析到包 `main` 的说明符，`id` 是 Host 插件行 id，写错就装载不到插件。
- 一个插件通常只需要一行：浏览器半边经 `dsh.client` 声明自动挂到**说明符恰为裸包名**的那行上。
  把一个包拆成多行时，客户端半边只留在根行，页面会随根行关闭一起消失；需要独立存活的页面应拆成独立的包。

## 依赖怎么分

| 位置 | 装什么 | 规则 |
| --- | --- | --- |
| `dependencies` | 插件自带、随包发布的第三方运行时库（如 `auth` 的 `@simplewebauthn/server`、`qrcode`、`ws`） | 只写确实需要的；不要把宿主已提供的包钉在这里 |
| `peerDependencies` | 由运行中的 DSH 提供的核心与宿主客户端包（`@deepseek-ai/cordis`、`@deepseek-ai/dsh-client-*`） | **必须**给范围；**profile 不自动安装 peer**，验收时缺哪个就按包名一并按需装进该 profile |
| `devDependencies` | 只在构建与检查期用：`typescript`、`esbuild`、`@types/*`，以及为了类型而钉的那份精确版本 | 不会进入用户安装 |

- **必须**：同一个宿主包既要在运行时由宿主解析、又要在本地做类型检查时，按 `auth` 的写法分工：
  `peerDependencies` 给范围、`devDependencies` 钉具体版本。
- 存量例外：ssh 把 `@deepseek-ai/dsh-credentials` 等宿主包钉进了 `dependencies`（0.2.2-rc.1 线的历史做法，
  随包发布自己的副本）。**推荐**新插件走 peer；存量不强制迁移，若要迁移就一次迁彻底，并作为独立改动。
- **必须**：从 npm 解析不到的上游代码（`auth` 的宿主鲸鱼图集）以 vendored 形式落进 `src/` 或
  `vendor/`，并在插件 README 的「许可证与致谢」逐项写来源、版本与许可。
- **必须**：宿主页面已经提供的模块（`react`、`react-dom`、`@deepseek-ai/dsh-client-ui-primitives`）
  在 client 构建里保持外部 `require`，不要 inline 进 bundle，否则用户页面里出现第二份 React。
- **不得**跨目录 import 兄弟插件；需要共用的代码要么 vendored、要么提给上游成为宿主包。

## DSH 版本兼容

- **必须**声明 `engines.dsh`。自 DSH 0.2.1-alpha.3 起，安装与 profile 启动**只按 `engines.dsh` 判定**：
  声明了它，DSH 的 peer 范围不再放宽或收窄结果；缺它才回退去比对 `@deepseek-ai/dsh` /
  `@deepseek-ai/dsh-*` 的 peer 范围。`engines.dsh` 必须是字符串范围，`workspace:` 值写在这里视为不兼容。
- 预发布版本参与范围匹配，所以 `>=0.2.3-alpha.3 <0.3.0` 是合法写法；范围不满足时 DSH 会**阻塞安装与
  启用**并指名被拒的依赖，不会静默装成半可用。
- **推荐**把范围写成当前实测通过的那条线，升级宿主后同步收紧，不要凭猜测放宽上界。
- `engines.node` **可选**，它不是 DSH 的兼容性准绳（DSH 只读 `engines.dsh`）：`auth` 声明了
  `^22.19.0 || >=24.0.0`，ssh 没写。
- **不得**使用 `dsh.compatibility`：DSH 从不读取它，声明了也不参与任何判定，留着只会让人误以为是官方契约
  （本仓库曾在 `auth`（当时叫 webauth）与 session-manager 里用它备注范围与 profile，2026-12 已删除）。兼容性只用
  `engines.dsh` 表达；「只在 Web 面板出现」这类信息用 `dsh.client.platform` 与 `inject` 说明。
  历史文档（如 `auth` 的 `docs/PUBLISHING.md`、`docs/STORE-EVIDENCE.md`、`docs/UPSTREAM-CHANGELOG.md`）
  里仍会出现这个名字，那是上架证据归档，不代表当前 manifest。

## Web UI 插件附加要求

在 Harness Web UI 中渲染界面的插件（设置页、会话区、侧栏、装饰），除上述字段外还需：

- **必须**：源码有浏览器入口，产物经 `"./client"` 导出，并在 `dsh` 里增加 `client` 声明
  （`platform` 目前只有 `web`；`inject` 列出需要宿主先起好的客户端模块行，取决于挂载到哪些 UI 包；
  `immediately` 决定是否随页面立刻装载）：

  ```json
  {
    "dsh": {
      "bundle": { "patch": "./cordis.patch.yml" },
      "client": {
        "platform": "web",
        "immediately": true,
        "inject": ["@deepseek-ai/dsh-client-ui-settings-general", "@deepseek-ai/dsh-client-locale"]
      }
    }
  }
  ```

- **必须**：client 产物是给宿主模块表执行的**单个 CJS 文件**，包成
  `window.__ModuleLoader__.load({ id, factory })`，`id` 等于包名（样式表的归属标记用同一个 id）；
  顶层不得残留 `import` / `export`。ssh 的 `scripts/finalize-client.mjs` 就是这条的收尾与断言，
  两半任一不对构建当场失败。
- **必须**：`files` 同步列入 client 产物；slot 注册、主题与样式跟随按官方文档实现，不自造第二套主题变量。
- 只在 Node 侧生效的插件（纯工具、纯路由）不需要 `client` 声明与 `./client` 导出。

## 展示元信息（locale/*.json）

```json
{
  "meta": {
    "title": "Human readable title",
    "description": "One or two sentences describing visible behavior.",
    "detail": "docs/DETAIL.md"
  }
}
```

- **必须**：`en.json` 与 `zh.json` 各给非空的 `meta.title` / `meta.description` / `meta.detail`。
  英文 title 与 description 用 sentence case（只大写首词、专有名词与产品名）；description 面向产品用户
  描述可见行为，并以句末标点结束（`check-manifest.mjs` 对中英两份都卡这一条）。
- `meta.detail` 是相对包根的 Markdown 路径：以 `/` 分隔、不得是绝对路径或带 URL 前缀、不含 `.` / `..`
  段与反斜杠、以 `.md` 或 `.markdown` 结尾，**且必须指向包内某个子目录里已存在的文件**——放在包根的
  文档会被 DSH 拒绝，因为它旁边的图片不会随包发布。缺 `meta.detail` 时详情页回退到包 README；
  写了但格式非法或所指文件不存在是 `invalid` 诊断，**不会**回退到 README。
- 详情页按界面语言取文件：`zh` 指 `docs/DETAIL.zh.md`、`en` 指 `docs/DETAIL.md`；正文面向使用者，
  图片用相对该文档的路径引用，两种语言的同名文档由评审保持同步。
- 语言数量由插件自行决定：本仓库只强制 `en` + `zh`。DSH 上游对自家第一方包要求另外六种 locale，
  那是它的仓库门禁，不适用于这里的插件。UI 里真正给用户看的文案字典另放 `src/`，
  不与 `locale/*.json` 的展示元信息混写。
- **必须**：图标是声明格式下真实有效的图片——SVG / PNG / JPEG / WebP，≤ 256 KiB，自包含
  （不引远程资源、不含 `<script>`），留在包内；绝对路径、URL、越出包根的路径与解析到包外的符号链接
  都会被拒绝，Host 不激活插件即可读取它。本仓库额外要求 SVG 图标带 `role="img"` 与 `aria-label`。
  （无障碍属性是 DSH 不检查、只由 `check-manifest.mjs` 把关的本仓库约定。）

## 插件状态取值

根 `README.md` 插件索引表「状态」列只允许以下三个取值：

| 状态 | 含义 |
| --- | --- |
| `stable` | 已发布到 npm，面向用户使用并正常维护 |
| `experimental` | 可用，但 API / 行为仍在评估，默认不发布到 npm |
| `deprecated` | 不再推荐；在索引中标注弃用、保留一个发版周期后删除 |

- **必须**：`stable` 的门槛是**已上架 npm 并正常维护**，代码推到远程、`publishConfig` 就位都不算。
  包名在 npm 注册表里查不到，状态就必须是 `experimental`。

## 版本管理

正式版本号遵循 [SemVer 2.0](https://semver.org/)：它标记**一次正式交付**，不标记 agent 改了几轮。

| 段 | 递增时机 |
| --- | --- |
| `MAJOR` | 不兼容变更：数据格式、公共 API、安装方式 |
| `MINOR` | 向后兼容的新功能 |
| `PATCH` | 向后兼容的缺陷修复与文档 |

- **必须**：AI 日常开发与 Bug 修复**不递增正式版本号**，也不为「留痕」而 bump。
- **必须**：AI **每次**更新该插件都在 `CHANGELOG.md` 顶部的 `Unreleased` 小节追加条目——一轮改动一条，
  按 `Added` / `Changed` / `Fixed` / `Removed` 分类，不攒到发版才补记。条目写用户能感知的行为，
  不写「改了哪个文件」；连带的 README / 详情文档措辞修正也算一轮变更。小节不存在时在本轮创建它。
- **必须**：未经用户明确授权，AI 不得调整 `package.json` 的 `version`、不得创建 Git Tag、
  不得执行 `npm publish` 或任何形式的正式版本发布。
- 定版与发布（用户拍板后才做）：把 `Unreleased` 的内容折叠成一个版本小节（标题格式沿用该插件 CHANGELOG
  既有风格，建议带日期）、按需定版、建 Tag、发布 npm；`files` 与 `publishConfig` 在发布前核对，
  CHANGELOG 顶部重新留空的 `Unreleased`。
- **必须**：新插件从 `0.0.1` 起步。`0.x` 阶段允许破坏性变更，但每次都要在 CHANGELOG 写清影响与迁移。
- 历史遗留：本仓库曾规定「`major` = 大版本 / `minor` = 用户认可版本 / `patch` = Agent 自动迭代」，
  agent 每轮改动递增 `patch`。该制度**已废止**。存量插件的 `0.1.0`（ssh、`auth`）保留原样，
  各插件 CHANGELOG 顶部的折算说明与旧编号条目也保留原样——
  **不得**为了迁就新规范批量改写历史条目或版本号；要做这次迁移就单独一次改动、由用户授权。

## 版本与安装验证

以下是验收门禁。日常提交至少跑与被改插件相关的静态检查与测试；**定版或交付前必须走完八步**。
命令一律以各插件 `package.json` 的 `scripts` 为准，先在插件目录里 `pnpm install`（各目录独立安装）。
第 5–7 步（安装、加载、卸载）只在下一节**测试环境**里指定的那套环境做，不在开发者自己的 DSH 上跑。

1. **静态检查**：`pnpm run check`（auth 会分别跑 host 与 client 两套 tsconfig）；该插件若有
   manifest 契约脚本，一并跑 `node scripts/check-manifest.mjs`。
2. **类型检查与测试**：`pnpm test`。ssh = 先 build 再 `node --test tests/*.test.mjs`；
   auth = `node scripts/test.mjs`（离线套件：假的 `webServer` / `connection` + 真加密，不碰真实
   DSH、浏览器与网络）。
3. **构建**：`pnpm run build`（各插件都是 `scripts/clean-lib.mjs` 起头，产物落 `lib/`；`build/` 同样被忽略）。
4. **打包内容检查**：`npm pack --dry-run`，核对版本号、文件清单与 `files` 覆盖一致、无越界路径；
   需要更强证据时在别处解包重装并逐文件哈希比对 `lib/*`（ssh 的
   `node scripts/independent-install-check.mjs` 就是这件事，顺带用真实 subprocess provider 驱动
   `ops.list()` / `ops.probe()`）。
5. **独立 Profile 安装与加载**：在 DSH 的**插件**页点**添加插件**、填该插件目录的绝对路径；等价的 CLI 写法
   是在仓库根 `dsh plugin --profile <name> add ./<短名>`（填绝对路径或 `file:` 说明符同样有效）；
   agent 会话里走工具入口即 `plugin_manager` → `install_bundle`，target 传同一个目录绝对路径。
   装到**没装过本插件**的 profile 上，确认启动无报错、日志无 manifest 诊断（标题、描述、图标与详情文档
   均正常显示）。
6. **Web UI 验证（适用时）**：到设置页 / 会话区看实际渲染，切换中英文核对文案；需要真实浏览器时跑
   `auth/tests/live/ui-cdp-check.mjs --out artifacts/<版本>` 这类脚本，截图与结果 JSON 落进 artifacts。
7. **卸载与资源清理**：`plugin_manager` → `remove_bundle`，或 `dsh plugin --profile <name> remove <包名>`；
   确认插件行、客户端模块与页面入口都消失、无残留注入。**卸载不清数据**是既有行为（ssh 的
   `storages/ssh_targets.json` 与凭据记录、auth 落在 `DSH_AUTH_DATA_DIR` 或进程 cwd 的会话与审计文件、
   以及宿主凭据里的用户与密钥记录都会留着），插件文档必须写清留什么、怎么彻底删。
8. **关键功能回归**：被改动的调用链至少各跑一次离线用例与一次真实安装后的手工验证；
   需要真实环境的脚本（`ssh/scripts/live-check.mjs`、`ssh/scripts/t10-approval-check.mjs`、
   `auth/tests/live/*`）不在离线门禁里，按改动风险抽跑。

- **必须**：交付说明里逐条写实际跑了什么、结果如何；**没跑过的检查不得写成通过**，没跑的真实环境脚本
  要写明原因。

## 测试环境

插件的真机验收**只用这套测试环境**。三个路径由环境变量指定、默认收敛到本机 Linux 测试环境，不得越界：

| 用途 | 默认路径 | 环境变量 | 本轮实测（2026-12-15） |
| --- | --- | --- | --- |
| 测试 DSH 本体 | `/data/bin/deepseek-harness` | `DSH_TEST_CHECKOUT` | git `dsh-v0.3.0-rc.2-40-g5cbf6b8d61`；实装 cordis `4.2.0`；CLI 入口 `apps/cli/src/bin.ts`（`node --import tsx/esm` 启动） |
| 测试 DSH Home | `/data/data/home-test` | `DSH_TEST_HOME` | profile：`web`（验收用）；会话、附件、日志、凭据都归它 |
| 脚本状态目录 | `<repo>/.test-env/` | `DSH_TEST_STATE` | `test-env.log` + 按 profile+端口分开的 `test-env.<profile>.<端口>.pid`；已 `.gitignore` |

- **必须**：安装、启动、停服、卸载插件只在这套环境里做，**不得**碰开发者自己的 DSH（本机是
  `/data/data/home`）。当前会话的 `DSH_HOME` 正指向它，所以任何**手动**调用都要显式带上
  `DSH_HOME=/data/data/home-test`；不带它时测试检出的 CLI 会去读开发者 home 的 profile，那就是越界。
  脚本已在每个子进程里覆盖 `DSH_HOME`、抹掉继承来的 `DSH_PROFILE` / `DSH_PROFILE_DIR`。
- **必须**：测试自己留下的文件只落在 `.test-env/`（脚本状态：`test-env.log` 与按 profile + 端口分开的
  `test-env.<profile>.<端口>.pid`——共用一份 PID 时停掉对照实例会把正式实例的记录抹掉）与
  `artifacts/<版本>/`（交付产物），不散进仓库其它地方、不进插件目录。
- **必须**：直接改 profile 的 `cordis.patch.yml`（而不是用界面或 `--patch` 叠层）时用编辑工具改那几行，
  别整文件读进来再写出去——里面有中文注释，编码/换行处理不当会把 YAML 打断（实测 `YAMLParseError`）。
- 注意各入口的归属：`plugin_manager` → `install_bundle` 装的是**当前会话所在的 profile**
  （本机即开发者自己的 home `/data/data/home`），那**不算**测试环境；测试环境里验收走上面那个脚本
  （它每次显式覆盖 `DSH_HOME`），或手动带上测试 home 跑 CLI。只有用户明确说「装到我这个界面里」时才用前者。
- 入口是仓库根 [scripts/dsh-test-env.mjs](scripts/dsh-test-env.mjs)，`node scripts/dsh-test-env.mjs help`
  列全部命令：`doctor` 核对三个路径、版本与 `DSH_HOME` 归属；`status` 看在跑没在跑与测试 profile 里
  装着的 `@jie2gg/` bundle；`dump [片段]` 查某一插件行在不在组合里、是哪个 bundle 插的；
  `start` / `stop` / `restart` 管实例（默认端口 **3081**，带 `--no-open` 不抢浏览器；`stop` 跨平台——
  Windows 用 `taskkill /T /F`，POSIX 用 SIGTERM/SIGKILL 打**整个进程组**把 tsx / esbuild 子进程一起带走；
  `--patch <文件>` 可以给多次，用来临时叠一层配置覆盖——注意根命令的 `--profile` / `--patch` 必须排在 `--port`
  这类应用选项之前，混排会被应用判成 `unknown option`；`--host <本机接口地址>` 把实例绑到网卡地址上，
  **要从别的机器打开就必须给**（只绑回环时本机自测能通、远程连不上，容易误判成插件坏了），
  `--trusted-host <authority>` 可重复给补 /api 的浏览器信任栅栏；宿主每次启动都发**新 token**，
  所以 `start` / `status` 只报属于本次启动、且属于该 profile 端口的那条 URL）；
  `install <短名|绝对路径|@scope/包名>` 装插件（目录形态走 pnpm link 本地目录）、`remove <短名|包名>` 拆。
  它**不代跑插件构建**：`install` 之前先在插件目录 `pnpm run build`，缺 `lib/index.js` 会当场 warn。
- **必须**：判「装上且激活」不看插件自己写的 info 日志——DSH 的启动诊断只收 warn 与 error，
  而**没激活**的行会被逐条点名成 `dsh: warning: N entry did not activate`。要看的是三处：
  ① `dump` 里有这个 bundle 那一层与那一行，且不带 `disabled`；② 启动名单里没有本插件；
  ③ 插件页显示得出标题、图标与详情文档（中英文都核对）。无浏览器时还能钉「宿主半区已把路由登记上」：
  对插件注册的写路由发一个不带 owner 的请求——**注册过的精确路由回 401**（webserver 命中后按 `auth:'required'` 拒），
  **同命名空间未注册的路径回 404**（实测：不含 auth 闸门时 `/session-expand/{edit,attachment,delete}` 全 401、
  `/session-expand/<没注册>` 404）。装了 auth 插件时它会先 302/401 兜住所有路径，这条要在不含 auth 的 profile 上看。
- 推荐顺序（对应八步里的 5→7）：`install` → `dump` → `start` → `logs` 看那份名单 →
  有浏览器时核对界面 → `stop` → `remove` → 再 `dump` 应当 0 命中。测完把测试 profile 恢复原样，
  别把待验插件留在里面。
- 版本线以测试环境为准：`engines.dsh` 的下限只要高于它，插件装进来也起不来；
  收紧或放宽兼容范围之前先跑一次 `doctor`，别照记忆改。

## 代码地图

代码地图的**唯一读者是 AI Agent**：把「改哪里、怎么连、会影响什么」的定位成本，从一轮源码搜索
压到一次文件读取。它不面向新人或普通开发者，不承担架构介绍、教程或背景说明，也不为人类阅读
补自然语言解释——给人读的东西在 `README.md` 与 `docs/` 里。

地图按用途提供的信息（优先级从高到低）：入口定位 → 模块边界 → 关键符号 → 调用关系 → 依赖关系 →
数据流 → 状态变化 → 生命周期 → 修改影响范围 → 关键约束与陷阱。**地图不是源码替代品**：要看具体实现，
AI 仍必须打开源文件核对。

### 分层结构

```text
<短名>/
├── CODEMAP.md            # AI 全局入口：插件入口、运行边界、模块索引、流程索引、任务 → 地图导航
└── docs/codemap/
    ├── architecture.md   # 可选：运行边界与分层的结构化摘要
    ├── modules/          # 可选：按实际职责拆分，一模块一图
    └── flows/            # 可选：只为复杂跨模块流程建专题图
```

- **必须**：`CODEMAP.md` 只做全局导航与入口边界——插件入口、两半运行边界、模块索引、关键流程索引、
  「这类任务读哪张图」的指向；不塞模块细节。
- **必须**：`modules/` 一图一模块，按**实际职责**拆分：文件与符号、职责边界、输入与输出、
  依赖与被调用方、关键约束、对应测试位置。
- **必须**：`flows/` 只为**跨多个模块**的流程存在（认证闸门、传输边界、会话删除序列这类），记录：
  触发入口 → 调用链 → 条件分支 → 数据流 → 状态变化 → 异常路径 → 清理路径。
- **不得**为了形式完整而创建整套目录或文件：简单插件一份 `CODEMAP.md` 就够；没有跨模块流程就不建
  `flows/`；模块不多就不建 `modules/`；**不要求**每个插件结构一致。

### 写法：密度优先

衡量标准是**尽可能清晰、尽可能少的字符、尽可能高的信息密度**；但不得为省字符牺牲准确性与可定位性。

表达优先级：① 文件路径与符号名 → ② 箭头调用链 → ③ 表格 → ④ 简短列表 → ⑤ 必要短句。

统一紧凑语法：

| 写法 | 含义 |
| --- | --- |
| `A → B` | 调用、执行或数据流方向（上下文里必须能判定是哪一种） |
| `A ← B` | 反向输入或依赖方向 |
| `A → B → C` | 顺序调用链 |
| `A → B (if X)` | 条件调用 |
| `A ↔ B` | 双向交互 |
| `A [optional]` | 可选模块或步骤 |
| `A [external]` | 外部依赖（宿主能力、第三方包、OS 程序） |
| `A [async]` | 异步操作 |

- **必须**：每条重要信息挂上真实代码位置；只写抽象职责、不给路径与符号名的条目不合格。
- **必须**：缩写含义明确且前后一致；**不得**发明难懂的私有缩写。
- **不得**写：项目背景、设计动机长文、面向新人的解释、基础概念说明、大段自然语言叙述、大段源码复制、
  完整 API 教程、README 已有的用户功能介绍、其他地图已写过的重复内容——需要时一行给出文档路径。

对照示范（下面的符号与路径是**示意**，不是本仓库的真实代码位置）：

```text
推荐
  Entry: src/index.ts
  Init: createPlugin() → registerServices()
  Request: Controller.handle() → Service.execute() → Repository.save()
  - `src/core/service.ts` — `CoreService.execute()` [async]
  - `CoreService.execute()` → `Repository.save()`（`src/storage/repository.ts`）
  - 测试：`tests/core.test.mjs`

不推荐
  当插件启动时，首先会进入入口文件，然后创建插件实例，接着注册相关服务。
  在收到用户请求后，会交给控制器进行处理，控制器再调用服务层完成业务逻辑。
  - 核心服务负责处理业务逻辑。
  - 数据层负责保存数据。
```

### 内容取舍：只写 AI 改代码要用的

一张合格的地图要能回答下面的问题；**不为罗列而罗列**，不必逐个列出所有函数、常量与普通工具方法。

| AI 的问题 | 地图里的形态 |
| --- | --- |
| 改这个功能从哪进？ | `Entry:` 行或 `modules/<x>.md` 的入口行 |
| 入口会调用哪些函数、它们在哪个文件？ | 调用链 `A() → B() (src/…)` |
| 哪些模块会受影响？ | 依赖与被调用方表 + `←` 反向行 |
| 数据从哪来、经过哪些转换、最终到哪？ | 数据流链 + 落盘位置 |
| 状态由谁创建、修改、销毁？ | 状态与生命周期行 + 清理路径 |
| 哪些宿主 API 或外部服务参与？ | `[external]` 标注 + 接缝名 |
| 哪些约束不能破坏？ | 短句约束行（不变量、批准与权限边界） |
| 对应测试在哪里？ | `tests/…` 行 |

### 准确性优先于完整性

- **必须**：只写实际存在的文件与符号，调用关系**经过源码验证**。
- **必须**：不确定的关系标 `待确认`，不得当事实写。
- **不得**从文件名推断函数职责；**不得**虚构模块、数据流或测试。
- **必须**：源码变化后清理过时条目，而不是新旧说法并存；地图与源码不一致时**以源码为准**，
  并在同一次改动里修地图。

### 与人类文档分离

| 文档 | 读者 | 主要用途 | 不得 |
| --- | --- | --- | --- |
| `CODEMAP.md` | AI | 全局导航、入口、模块索引 | 写成人类教程 |
| `docs/codemap/modules/*.md` | AI | 模块结构、符号、依赖与调用关系 | 复制源码、讲背景 |
| `docs/codemap/flows/*.md` | AI | 跨模块调用链、数据流与状态变化 | 重复 modules 已写的边界 |
| `docs/ARCHITECTURE.md` | 人类 | 架构设计、原理、边界与设计决策 | 直接充当代码地图 |
| `README.md` | 人类 | 项目介绍、功能、使用与开发入口 | 塞符号级索引 |

- **必须**：AI 专用地图不兼顾人类阅读；人类架构文档不直接充当代码地图；两类文档**不得互相复制大段内容**。
- **必须**：职责划分是推荐口径，实际文件名可按各插件既有约定调整（例如 `auth` 用
  `docs/ARCHITECTURE.md` 承载人类架构说明）；本仓库**不要求**任何插件创建人类架构文档。
- **必须**：AI 需要人类文档里的信息时，把**结构化定位信息**摘进地图并回指原文，
  而不是要求 AI 去读长篇架构说明。
- 存量处置：`auth` 的 `docs/ARCHITECTURE.md` 保留人类阅读用途，不迁移、不改写；AI 要用的定位信息
  （入口、宿主接缝、模块 → 文件 → 测试）写进该插件的 `CODEMAP.md`，需要细节时一行指向 ARCHITECTURE。
  ssh 与 `auth`（原 webauth）已在 2026-12 各自补上 `CODEMAP.md`（按规范两份都保持单页，
  没有铺开 `docs/codemap/`）；简单插件不必预先铺开目录，一份 `CODEMAP.md` 就够。

### AI 使用地图的强制流程

**修改前**（顺序不可跳）：

1. 读 `<短名>/CODEMAP.md`；该插件还没有地图时，改读它的 `README.md` 项目结构一节与源码目录树；
2. 按任务读相关 `docs/codemap/modules/*.md`；
3. 涉及跨模块流程时读相关 `docs/codemap/flows/*.md`；
4. 打开真实源码验证地图——至少覆盖要改的文件与它的调用方；
5. 定位完整调用链与潜在影响范围；
6. 再制定修改方案。

**不得**仅凭地图内容直接改代码。本轮改动涉及入口、模块或调用结构时，**推荐**顺手为该插件补一份
最小的 `CODEMAP.md`（只含入口、边界、模块索引与测试位置），不必预先铺开目录。

**修改后**：下列任一变化都要检查并更新受影响的地图——**只改相关的那几张**，并同步 `CODEMAP.md`
里的索引行：入口变化；模块新增 / 删除 / 迁移；符号导出变化；模块依赖变化；调用链变化；数据流变化；
状态管理变化；生命周期与资源清理变化。普通局部 Bug 修复、未改变结构关系时**不要求**更新地图。

## AI 代码编写规则

- **必须**：改之前先读懂现有实现与它的调用方；只看 diff 上下文就动手不算理解。
- **必须**：最小必要修改。不夹带无关重构、不顺手改格式、不动与本次任务无关的文件。
- **必须**：保持模块职责清楚，新增依赖不得形成循环依赖；发现既有循环依赖，写进交付说明而不是就地硬修。
- **必须**：保持类型安全——不新增 `any`、不用 `as unknown as` 糊错误；类型确实拿不到时写成窄的
  未知类型并注释原因。
- **必须**：正确处理异步与异常——每条 Promise 链有出口，定时器 / 监听器 / 子进程 / 文件句柄有清理路径，
  卸载或热更新后不得留下会复活的定时器。
- **必须**：不泄露密钥——凭据、口令、token 不进日志、不进错误文案、不进交付产物；提权与写操作的
  批准边界不得放宽。
- **必须**：不擅自扩大权限——新增工具、路由、文件与网络访问都要在文档里写明，并按需保留批准闸门。
- **必须**：Bug 修复尽量配一个能复现该 Bug 的回归测试（放该插件的 `tests/`）；加不了的说明为什么
  只能靠真实环境验证。
- **必须**：改动公共接口（导出、RPC 路由、工具 schema、`locale` 字段）时检查全部调用方与两份语言文案，
  并同步详情文档与地图。

## 交付产物与目录卫生

每轮交付的**过程 / 审阅产物**——交付报告（`*-DELIVERY.md`、`*-REPORT.md`、`*-SPEC-CHECK.md`、
`*-READINESS.md`、`*-SMOKE-TEST-REPORT.md`）、diff 导出（`*-DIFF.patch`）、`npm pack` 生成的 `*.tgz`、
检查脚本导出的截图与结果 JSON——一律放进插件目录内的 `<plugin>/artifacts/<版本>/`
（例如 `ssh/artifacts/0.1.0/`），不得散放在仓库根或插件源码目录。

- `artifacts/` 已被根 `.gitignore` 忽略，是**审阅留底归档**，不进版本控制；删插件时产物随目录一起消失，
  符合「一个目录 = 一个插件」的独立性。
- 同一版本的报告与其引用的 patch、截图放进**同一个 `<version>/` 子目录**，报告里的相对链接才成立。
- 权威内容走 `CHANGELOG.md`（版本摘要）与 `README.md` / `docs/`（正式文档），不用散装大文件承载。
- **例外**：`cordis.patch.yml` 是 bundle 入口源文件，名字里含 `patch` 但不是产物，必须留在插件根并
  进版本控制——`.gitignore` 里的 `*.patch` 只匹配以 `.patch` 结尾的名字，不会误伤 `.patch.yml`。
- 产物**文件名不限**：落进 `<plugin>/artifacts/` 就被 `artifacts/` 规则忽略。tarball 与 diff 导出另有
  `*.tgz`、`*.patch` 两条通用兜底，散落在任何位置都不会入库。
- 临时文件（如 `docs-matrix` 写的 `.security-suite-result.json`）同样不得入库，已在 `.gitignore` 列出。

## 新增插件流程

1. 新建 `<短名>/`，短名同时进目录名与包名；按「标准目录结构」起最小集
   （`package.json`、`cordis.patch.yml`、`icon.svg`、`src/`、`locale/{en,zh}.json`、
   `docs/DETAIL{,.zh}.md`、`README.md`、`CHANGELOG.md`），版本从 `0.0.1` 起步，变更先记进 `Unreleased`。
2. 复制现有插件的构建与检查脚本起步，改成本目录真实可用的命令；**推荐**同时复制
   `scripts/check-manifest.mjs`，把字段契约变成可执行检查。
3. 更新根 `README.md` 的插件索引表——该表是全仓权威地图，新增、改名、弃用都在**同一个 commit** 同步；
   状态按「插件状态取值」的门槛判定。同步后跑 `node scripts/check-repo-docs.mjs`：它核对索引字段与
   AGENTS.md 的描述一致、登记的目录真实存在、版本与 `engines.dsh` 取自 `package.json`、相对链接与
   锚点有效、`CLAUDE.md` 仍按符号链接记录，并列出没登记的顶层目录。
4. 跑完「版本与安装验证」的八步门禁（第 5–7 步按「测试环境」那节，只在测试环境里跑），
   产物落 `artifacts/<版本>/`。
5. commit message 前缀：插件目录改动用插件短名（如 `session-peek: add rename watcher`），
   仓库级改动用 `chore:`。

## 官方文档篇目

DSH 侧的机制以这些篇目为准（上游仓库 `deepseek-ai/deepseek-harness`，`master` 分支），本文不复制它们的教程。
它们是**参考资料**：下表已按 `master` 逐条核对链接可达（2026-12），但上游仍在演进，落地前要用你所用
DSH 版本的源码与实际运行行为复核；篇目路径原样保留，便于在本地的上游检出里定位同一个文件。

| 主题 | 篇目（链接指向上游 `master`，路径与之一致） |
| --- | --- |
| 插件配置与 `dsh` 字段 | [`docs/user/develop/basic/config.zh.md`](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/config.zh.md) |
| 打包成 bundle、安装进 profile、`engines.dsh` | [`docs/user/develop/basic/publish.zh.md`](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.zh.md) |
| 展示元信息（locale、icon、`meta.detail`） | [`docs/cookbook/adding-a-package.zh.md`](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/cookbook/adding-a-package.zh.md) |
| 设置页插件（浏览器半边与模块表） | [`docs/cookbook/adding-a-settings-card.zh.md`](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/cookbook/adding-a-settings-card.zh.md) |
| 详情文档配图 | [`docs/cookbook/adding-a-plugin-preview.zh.md`](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/cookbook/adding-a-plugin-preview.zh.md) |
| 客户端模块系统 | [`docs/subsystems/client-modules.zh.md`](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/client-modules.zh.md) |
| `engines.dsh` 优先于 peer 的判定 | [`docs/upgrade-guide/v0.2.1-alpha.3/plugin-engines-dsh/guide.zh.md`](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/upgrade-guide/v0.2.1-alpha.3/plugin-engines-dsh/guide.zh.md) |
| Profile 不自动安装 peer | [`docs/upgrade-guide/v0.2.1-alpha.1/experimental-package-composition/guide.zh.md`](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/upgrade-guide/v0.2.1-alpha.1/experimental-package-composition/guide.zh.md) |
