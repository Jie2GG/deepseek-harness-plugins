# @jie2gg/dsh-plugin-ssh

给 Harness 加一个「本机能连上的 SSH 目标」这件事的两半：浏览器半边是【设置】里的**远程连接**页，
Host 半边管清单、机密、OpenSSH 子进程与连接复用，并把同一套能力经一个 `ssh_client` 工具交给会话，
让模型按别名去远程执行、读写和搬运文件。两边共用一份实现，不存在「页面能做、工具不能做」的差额。

面向使用者的说明见 [docs/DETAIL.zh.md](docs/DETAIL.zh.md)（English: [docs/DETAIL.md](docs/DETAIL.md)）；
本文只是**开发者入口**：环境、命令、边界与文档位置。AI 改代码前先读 [CODEMAP.md](CODEMAP.md) 定位，
定位之后仍要打开源码核对。

## 功能

- **浏览器半边**（[src/client.ts](src/client.ts)）：注册 `settings.section`（id `ssh`、`order: 25`）的
  一整条滚动页，自上而下三个区域——**SSH 目标**（新增 / 编辑 / 删除 / 单条测试 / 全部测试 / `ssh -G`
  解析）、**客户端参数**（三个 profile 覆盖框）、默认折叠的**运行状态与高级信息**（这台 Host 解析出的
  限制、各通道占用、临时文件与存储位置）。它与 Host 只经 `/api/ssh/rpc` 一条路由说话。
- **Host 半边**（[src/index.ts](src/index.ts)）：打开 `ssh_targets` 存储域、备好 askpass 助手与
  套接字私目录、起 `ssh` / `scp` 子进程、按目标复用主连接、把机密留在凭据库，并注册工具与路由。
- **agent 工具**：`ssh_client` 提供 `get_connection`、`exec`、`read`、`write`、`edit`、`upload`、
  `download`；`exec` 可 `background`（挂进 harness 作业台账，`job_output` / `job_kill` 跟进）、可要
  `tty` 与喂 `input`、可 `as` / `su` 提权；`edit` 可 `dryRun` 预览。只有 `get_connection` 与 `read`
  被声明为可并发。
- **批准闸门**（`tools/pre-execute`）：读与下载放行；写、编辑、上传与不在免审批名单里的命令询问；
  提权永远询问；目标 `agentAccess: off` 一律拒绝。名单只决定哪些**单个裸程序**可以跳过询问。
- **数据与机密**：清单、本 profile 的覆盖值、每个会话选的目标存在 `ssh_targets` 存储域（默认后端写成
  `$DSH_HOME/storages/ssh_targets.json`）；登录密码、私钥口令与 root 口令存在凭据库
  `$DSH_HOME/.credentials.yaml` 的 `ssh/<目标 id>-<槽位>`。页面上保存既不写 profile 的 patch 文件，
  也不需要重启插件。

## 环境要求

- **DSH**：`>=0.2.2-rc.1 <0.3.0`（[package.json](package.json) 的 `engines.dsh`，安装与启用只按它判定，
  不满足就阻塞）。`engines.node` 未声明，Node 要求跟随所安装的 DSH。
- **宿主服务**：`inject` 七项是硬要求——`connection`、`subprocess`、`storageDomain`、`credentials`、
  `tools`、`fs`、`workingDirectory`；缺任何一项的 profile 里插件保持未激活，而不是抛错。
  `jobs` 与 `approval` 用 `ctx.get` 按需读：没有作业台账就不能后台化，没有审批服务时「询问」由核心
  拒绝（而不是默默放行）。
- **本机可执行文件**：需要可用的 OpenSSH 客户端 `ssh`，文件传输还需要 `scp`。先试 `PATH` 上的裸名字，
  再试 `/usr/bin`、`/usr/local/bin`、`/bin`、`/opt/homebrew/bin`；命中一次就缓存到插件卸载。
  不使用 `rsync`，也不假设 `tar`、`pkill` 或 `pgrep` 存在。
- **POSIX 侧的运行形态**：askpass 助手是一个 `#!/bin/sh` 脚本（0700，私目录里）；连接复用要用
  Unix 域套接字，控制路径超过 100 字节就放弃复用、照常直连。已存密码与私钥口令经
  `SSH_ASKPASS_REQUIRE=force` 送达（`src/transport.ts` 的 `sshOptions`），那个开关是
  **OpenSSH 8.4** 才有的：客户端更旧时提示没人应答，那种机器上只有 ssh-agent 与不带口令的密钥可用。
- **host key**：策略是 `StrictHostKeyChecking=accept-new`——首次联系记录未知 key 而不是弹问（子进程
  没有终端，问了也没人答），key 变了仍会失败并分类为 `unknown-host`。
- **浏览器半边**：`dsh.client.platform: web`、`immediately: true`，注入
  `@deepseek-ai/dsh-client-ui-settings-general` 与 `@deepseek-ai/dsh-client-locale`，所以设置页只在
  Web 面板出现；界面文案有 en / zh 两份 baseline locale，两者键位由测试逐一对齐。
- **依赖分工**：需要与宿主共享实例的 `@deepseek-ai/cordis` 与 `dsh-client-connection`、`dsh-fs`、
  `dsh-subprocess`、`dsh-working-directory` 走 `peerDependencies` 给范围、`devDependencies` 钉版本做
  类型检查；`@deepseek-ai/dsh-credentials`、`dsh-storage-domain`、`dsh-timeout`、`dsh-tools`、`zod` 与
  `@deepseek-ai/schemastery` 仍在 `dependencies` 里随包发布——这是 [CONTRIBUTING.md](../CONTRIBUTING.md#依赖怎么分)
  记名的**存量例外**（0.2.2-rc.1 线的历史做法），要迁就一次迁彻底，并作为独立改动。

## 安装

`lib/` 被仓库根 `.gitignore` 忽略、不入库，所以先构建再装：

```sh
pnpm install
pnpm run build
```

然后在运行中的 Harness 里任选一条等价入口（都以
[CONTRIBUTING.md](../CONTRIBUTING.md#版本与安装验证) 第 5 步为准，装到**没装过本插件**的 profile）：

- **插件页**：**添加插件** → 填本目录的绝对路径；
- **命令行**：`dsh plugin --profile <name> add <本目录绝对路径>`；
- **由 agent 安装**：`plugin_manager` → `install_bundle`，`target` 传同一个路径。

验收口径：启动无报错、日志无 manifest 诊断，标题、描述、图标与详情文档在中英文下都正常渲染，
设置导航里出现「远程连接 / Remote connections」那一行。就地替换包时浏览器半边会随页面重载更新，
运行中的 Host 却要重启才载入新模块——重启之前 agent 侧仍是旧的一套。

移除 bundle **不清数据**：`storages/ssh_targets.json` 与凭据库里 `ssh/…` 的记录都会留着，
直到你亲手删除；留什么、怎么彻底删写在 DETAIL 的「数据存在哪里」一节。

发布状态：`package.json` 已去掉 `private` 并带 `publishConfig.access: "public"`，`npm pack --dry-run`
的清单核对过，但 `npm publish` 还没执行（注册表里查不到这个包名），所以根 README 的索引状态仍是
`experimental`。

## 使用

- 目标解析顺序固定为：**显式点名 → 本会话上次所选的目标 → 清单里只有一台时就是它**。页面没有
  「设为默认」的开关，因为存储里没有这个字段；只有一台时那一行会带「默认」徽标。
- 页面只管清单、探测、解析与上限；跑命令、编辑文件、搬运字节都发生在会话里。超时、每流输出、
  传输大小这类上限改完**下一条调用**就生效（全部是 `.volatile()` 配置），只有注册时定下的
  **工具调用预算**要重启 Host 才跟上。
- 完整用法、配置项、数据落点与本版本限制都在 [docs/DETAIL.zh.md](docs/DETAIL.zh.md)
  （[English](docs/DETAIL.md)）；逐版本的行为变化与实测证据在 [CHANGELOG.md](CHANGELOG.md)。
  本页不复制那些内容。
- 几处值得先知道的边界（细节同样在 DETAIL 里）：探测与命令读的都是 **Host 账户**的 ssh 世界
  （它的 `~/.ssh/config`、key、agent 与 `known_hosts`），不是敲键盘那个用户的；没有一个可以实时敲入
  的交互式终端；递归传输的大小是**前置检查**而非边搬边计数；被停下的传输只保证杀掉**本地**子进程，
  服务器侧滞留进程由一条尽力而为的清理命令按 pid 处理。

## 开发

```sh
pnpm run check                  # tsc --noEmit（src/ 一份 tsconfig，两半都在里面）
pnpm run build                  # 清 lib/ → tsc → finalize-client.mjs
pnpm test                       # 先 build，再 node --test tests/*.test.mjs（离线套件）
pnpm run clean                  # 只清 lib/
```

- `pnpm run build` 的收尾不是装饰：web 模块表把 `lib/client.js` 当**传统脚本**执行，
  [scripts/finalize-client.mjs](scripts/finalize-client.mjs) 删掉 TypeScript 追加的 `export {};`，
  再断言「恰好一个 `window.__ModuleLoader__.load(` 调用、没有顶层 `import` / `export`」，不对就构建失败。
  [scripts/clean-lib.mjs](scripts/clean-lib.mjs) 先整目录删掉 `lib/`，保证产物只可能是当前 `src/` 编出来的。
- `pnpm test` 跑的是**离线**套件：[tests/helpers.mjs](tests/helpers.mjs) 提供假的 transport、store 与
  secrets，每个 action 的 payload 还对照 `defineTool` 的 output schema 校验；不需要 DSH 安装、
  真实服务器或网络。用例都 import `lib/*.js`，所以 `test` 脚本先 build 再跑。
- 其中 [tests/askpass.test.mjs](tests/askpass.test.mjs)、[tests/edit-shell.test.mjs](tests/edit-shell.test.mjs)
  与 [tests/transfer-shell.test.mjs](tests/transfer-shell.test.mjs) 不是纯桩：它们用真实 `/bin/sh`
  （`/proc` 也用真的）跑插件生成的那段 POSIX 脚本并读回文件的真实内容，找不到 shell 的机器上
  这三套自己跳过——「全绿」在 Windows 上少的是这三块的证据。
- 需要真实环境的三个脚本**不在**上面的门禁里，按改动风险抽跑：

  ```sh
  node scripts/live-check.mjs --target=<已存目标名>   # 可选 --case=<name>：用真实 subprocess provider
                                                      # 对活服务器复测传输与清理边界，写入只落在 /tmp 下的新目录
  node scripts/t10-approval-check.mjs                 # 在隔离的 $DSH_HOME 里起真实 Host，跑批准闸门场景
                                                      # （无 approval 服务、政策为 never、无人可作答）
  node scripts/independent-install-check.mjs           # 把 pack 出的 tarball 在别处解包，逐文件比对 lib/*
                                                      # 与源码构建产物，并用真实 provider 驱动
                                                      # ops.list() / transport.probe() / ops.runCommand()
  ```

- 本插件**没有** `scripts/check-manifest.mjs`（webauth 那份 78 条断言的同构脚本）：manifest 字段目前
  靠 [CONTRIBUTING.md](../CONTRIBUTING.md#packagejson-必需字段) 与人工核对，补一份是规范里的**推荐**项。
- 文档改动跑仓库级两条：`node scripts/check-repo-docs.mjs`（索引字段、必需文件、链接与锚点）与
  `npx markdownlint-cli2`（按根 `.markdownlint-cli2.jsonc`，它覆盖 `*/README.md` 与 `*/CODEMAP.md`，
  不覆盖 `docs/` 与 `CHANGELOG.md`）。
- 版本按[仓库规范](../CONTRIBUTING.md#版本管理)：日常改动**不递增** `version`，每轮都在
  [CHANGELOG.md](CHANGELOG.md) 的 `Unreleased` 追加条目；定版、打 Tag、发布须用户明确授权。

## 项目结构

```text
ssh/
├── package.json            # bundle 清单：dsh.bundle.patch + dsh.client + engines.dsh
├── cordis.patch.yml        # bundle 入口：插入 id 为 ssh 的 Host 插件行，config: {}（用默认 bounds）
├── icon.svg                # 列表图标（package.json 顶层 icon 字段声明，带 role / aria-label）
├── tsconfig.json           # NodeNext ESM、strict，src/ → lib/，两半共用一份配置
├── CODEMAP.md              # AI 专用代码地图：入口、两半边界、模块索引、关键流程
├── README.md               # 本文：开发者入口
├── CHANGELOG.md            # Unreleased + 逐版本条目（含实测证据与旧编号折算说明）
├── pnpm-lock.yaml          # 本目录独立安装（仓库根没有 workspace）
├── src/                    # Host 半边按职责平铺的模块 + 浏览器半边 client.ts
│   ├── index.ts            # Host 入口：装配 services、注册工具与路由、生命周期与清理
│   ├── config.ts           # 每个上限的「默认 + 封顶」，全部 .volatile()
│   ├── bounds.ts           # 三层覆盖的解析顺序与夹取，产出 Bounds / SshSettings
│   ├── storage.ts          # ssh_targets 存储域与全部 zod 入参 / 记录 schema、固定常量
│   ├── store.ts            # TargetStore：读写清单、设置覆盖与会话选择
│   ├── secrets.ts          # TargetSecrets：凭据库三个槽位，只报有无、不回传值
│   ├── types.ts            # 两半共享的词汇表：路由名、方法名、错误码、探测与执行状态
│   ├── rpc.ts              # /api/ssh/rpc 的解码与分发（GET 只允许 list）
│   ├── ops.ts              # 唯一实现层：页面与工具都调这里的方法
│   ├── tool.ts             # ssh_client 的 schema、描述、批准闸门与渲染
│   ├── transport.ts        # sshOptions、子进程生命周期、输出上限与溢出、错误分类
│   ├── pool.ts             # MuxPool：按目标 + 连接字段命名控制套接字、LRU 驱逐
│   ├── transfer.ts         # 单文件走 ssh 通道 + 本地计数；目录走 scp -r + 前置检查
│   ├── edit.ts             # 远端编辑的纯计算与 shell 脚本拼装（读 / 写 / 修复）
│   ├── jobs.ts             # 把远程命令挂进 harness 作业台账（结构性类型）
│   ├── approval.ts         # 这次会话到底能不能被问：ask / never / unavailable
│   ├── askpass.ts          # SSH_ASKPASS 助手：私目录里的 sh 脚本，按提示分槽应答
│   ├── spill.ts            # 每 Host 进程的溢出落盘预算（字节与个数）
│   ├── tmpgc.ts            # 私目录命名规则与上一代残留的回收判定
│   ├── local-path.ts       # 传输的本地一侧不得走出会话工作区
│   ├── client.ts           # 浏览器半边：__ModuleLoader__.load 里的设置页与 en / zh 文案
│   └── client-globals.d.ts # 浏览器侧 require / window 的类型声明
├── scripts/                # 构建收尾与三个需要真实环境的检查
├── tests/                  # 离线 node:test 套件，按模块分文件（谁被测、谁只被打桩，见 CODEMAP.md 的测试列）
├── locale/                 # en / zh 展示元信息：meta.title / description / detail
├── docs/                   # DETAIL.md 与 DETAIL.zh.md：面向使用者的详情页正文
└── artifacts/<版本>/       # 交付归档（git 忽略）
```

## 相关文档

- 使用者：[docs/DETAIL.zh.md](docs/DETAIL.zh.md) · [docs/DETAIL.md](docs/DETAIL.md)
- AI 代码地图：[CODEMAP.md](CODEMAP.md)
- 变更记录：[CHANGELOG.md](CHANGELOG.md)
- 仓库规范：[../README.md](../README.md) 的插件索引（状态与版本的权威表） ·
  [../CONTRIBUTING.md](../CONTRIBUTING.md)（目录结构、必需字段、版本语义、验收口径） ·
  [../AGENTS.md](../AGENTS.md)（agent 协作与导航约定）
- 上游机制：[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) ·
  [打包与安装插件](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.zh.md) ·
  [设置页插件](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/cookbook/adding-a-settings-card.zh.md)

## 许可证与致谢

Apache-2.0，全文见仓库根的 [../LICENSE](../LICENSE)。

- 图标 `icon.svg` 是本仓库维护者在同一许可之下创作的**原创**图形（一个终端提示符由虚线连向一台
  服务器机架），不是任何第三方的标志。
- 浏览器半边 vendor 了宿主的一份分段控件（复制而非 import：宿主页面只允许插件用模块表里已有的模块），
  它随宿主一样属于 DeepSeek 维护的 DSH 项目（MIT 许可）。本仓库的 Apache-2.0 不改变这份 vendored
  代码自身的许可条款。
- 远程执行依赖本机安装的 OpenSSH（`ssh` 与 `scp`，BSD 风格许可，条款随该发行版自带）：本插件只调用
  它们，不打包、不修改，也不带它们的任何源码；缺失时插件把它当成一种探测与执行结果报出来，而不是
  去装一个。
