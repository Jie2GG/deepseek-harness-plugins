# @jie2gg/dsh-plugin-ssh

在 Harness 的设置面板里管理本机能连上的 SSH 目标——一份只靠单个地址字段写成的具名清单、密钥或密码两种认证、
机密住在凭据库里；同一套能力再通过一个 `ssh_client` 工具交给会话，让模型按别名去远程执行、读写和搬运文件。

面向使用者的说明见 [docs/DETAIL.md](docs/DETAIL.md)（中文 [docs/DETAIL.zh.md](docs/DETAIL.zh.md)）；
本文只是**开发者入口**：环境、命令、边界与文档位置。

## 功能

- **设置页**：【设置】导航里的「远程连接 / Remote connections」一行，自上而下是 SSH 目标、客户端参数，
  以及默认折叠的运行状态与高级信息（运行限制、各通道占用、临时文件情况）。清单、探测与参数都在页面上完成。
- **agent 工具**：`ssh_client` 提供 `get_connection`、`exec`、`read`、`write`、`edit`、`upload`、`download`；
  `exec` 可以后台化（挂到 harness 的作业台账，用 `job_output` / `job_kill` 跟进）、可以要 `tty` 与喂 `input`、
  可以 `as` / `su` 提权；`edit` 支持 `dryRun` 预览后再落盘。
- **批准闸门**：读与下载放行；写、编辑、上传与没有列入白名单的命令询问；提权永远询问；关掉 agent access 的目标
  一律拒绝。白名单只决定哪些单程序命令可以跳过询问，它不是沙箱，也不限制参数。
- **连接复用**：按目标共享一条 OpenSSH 主连接（空闲 5 分钟自断），每台服务器可以单独关掉池化；页面探测会
  预热这条连接，所以「测试」按钮按下后下一条命令乘的是同一条路。
- **数据与机密**：目标清单与上限存在 `ssh_targets` 存储域（默认后端写成 `$DSH_HOME/storages/ssh_targets.json`），
  登录密码、私钥口令与 root 口令存在 DSH 凭据库 `$DSH_HOME/.credentials.yaml`；页面上保存既不写 profile 的
  patch 文件，也不需要重启插件。

## 环境要求

- **DSH**：`>=0.2.2-rc.1 <0.3.0`（`package.json` 的 `engines.dsh`；范围不满足时安装与启用会被阻塞）。
  `engines.node` 未声明，Node 要求跟随所安装的 DSH。
- **浏览器半边**：`dsh.client.platform: web`，注入 settings 与 locale 两个宿主包，所以设置页只在 Web 面板里出现；
  界面文案有 en / zh 两份 baseline locale。
- **本机可执行文件**：需要可用的 OpenSSH 客户端 `ssh`，文件传输还需要 `scp`。插件在运行时先试 `PATH` 上的裸名字、
  再试常见安装位置；不使用 `rsync`。
- **host key**：策略是 `StrictHostKeyChecking=accept-new`——首次探测记录未知的 key 而不是弹问（子进程没有终端，
  问了也没人答），而 key 变了仍会失败并分类为 `unknown-host`。
- **依赖**：`zod` 与几个 `@deepseek-ai/dsh-*` 工具包在 `dependencies` 里随包发布；需要与宿主共享实例的
  `@deepseek-ai/cordis` 等放在 `peerDependencies`，由运行中的 DSH 解析。

## 安装

先构建再安装——`lib/` 被仓库根的 `.gitignore` 忽略，不入库：

```sh
pnpm install
pnpm run build
```

然后在运行中的 Harness 里任选一条：

- **插件页**：**添加插件** → 填本目录的绝对路径；
- **命令行**：在本目录执行 `dsh plugin --profile <name> add .`；
- **由 agent 安装**（Creator 模式）：`plugin_manager` → `install_bundle`，`target` 填本目录绝对路径。

验收口径按[仓库规范](../CONTRIBUTING.md#版本与安装验证)：装完**没有 manifest 诊断**，标题、描述、图标与详情文档
在中英文下都正常渲染，设置导航里出现「远程连接」那一行。新装的 client 产物需要页面来（重）加载；**就地替换包**要让运行中的 Host 载入新模块——
重启之前 agent 侧还是旧的那一套（DETAIL 的「本版本限制」写了页面会怎么显示这件事）。

移除 bundle 不会清掉数据：`storages/ssh_targets.json` 与 `.credentials.yaml` 里 `ssh/…` 的记录都会留着，
直到你亲手删除。发布状态：`package.json` 已去掉 `private` 并带 `publishConfig.access: "public"`，
`npm pack --dry-run` 的清单核对过，但 `npm publish` 还没执行（注册表里仍无此包），所以根 README 的索引
状态仍是 `experimental`。

## 使用

- 目标解析的顺序是：显式点名 → 本次会话上次所选的目标 → 清单里只有一台时就是它。页面上**没有**「设为默认」的
  开关，因为存储里没有这个字段；只有一台时那一行会带「默认」徽标。
- 页面只管清单、探测与上限：跑命令、编辑文件、搬运字节都发生在会话里。想改超时、每流输出、传输大小这些上限，
  改完下一条调用就生效（热更新），只有注册时定下的工具调用预算要重启 Host 才跟上。
- 完整的使用说明、配置项、数据落点与本版本限制都在 [docs/DETAIL.zh.md](docs/DETAIL.zh.md)
  （[English](docs/DETAIL.md)）；逐版本的行为变化与实测证据在 [CHANGELOG.md](CHANGELOG.md)。本页不复制这些内容。

几处值得先知道的边界（细节同样在 DETAIL 里）：探测读的是 **Host 账户**的 ssh 世界（它的 `~/.ssh/config`、key、
agent 与 `known_hosts`），不是终端用户那个；没有一个可以实时敲入的交互式终端；递归传输的大小是**前置检查**
而非边搬边计数；被停下的传输只保证杀掉**本地**子进程，服务器侧进程是否随通道死去是服务器的选择。

## 开发

```sh
pnpm run check                  # tsc --noEmit
pnpm run build                  # tsc，再把 lib/client.js 收尾成传统脚本
pnpm test                       # 先 build，再 node --test tests/*.test.mjs（离线套件）
```

- `pnpm run build` 的收尾步骤不是装饰：web 模块表会把 `lib/client.js` 当**脚本**执行，所以它必须恰好带一个
  `window.__ModuleLoader__.load(` 调用且没有顶层 `import` / `export`，两半任何一半不对，构建就会失败。
- `pnpm test` 是**离线**套件：`tests/helpers.mjs` 提供假的 transport、store 与 secrets，每个 action 的 payload
  还会对照 schema 校验。它不需要 DSH 安装、真实服务器或网络。
- 需要真实环境的三个脚本**不在**上面的门禁里，按需单独跑：

  ```sh
  node scripts/live-check.mjs --target=<已存目标名>     # 可选 --case=<name>：用真实 subprocess provider
                                                       # 对活服务器复测传输边界，写入只落在服务器 /tmp 下的新目录
  node scripts/t10-approval-check.mjs                   # 在隔离的 $DSH_HOME 里起真实 Host，跑批准闸门的几种场景
                                                        # （没有 approval 服务、政策为 never、无人可作答）
  node scripts/independent-install-check.mjs            # 把 pack 出的 tarball 在别处解包安装，逐文件比对 lib/*
                                                        # 与源码构建产物是否一致（证明装出去的就是这份源码）
  ```

- 改动版本时按[仓库规范](../CONTRIBUTING.md#版本管理)：日常改动不递增 `version`，写进
  [CHANGELOG.md](CHANGELOG.md) 的 `Unreleased`，定版须用户授权。

## 项目结构

```text
ssh/
├── package.json        # bundle 清单：dsh.bundle.patch + dsh.client + engines.dsh
├── cordis.patch.yml    # bundle 入口：插入 id 为 ssh 的 Host 插件行
├── src/                # Host 半边（transport / pool / tool / ops / storage / transfer / …）与 client.ts
├── scripts/            # 构建收尾与三个需要真实环境的检查
├── tests/              # 离线 node:test 套件
├── locale/             # en / zh 展示元信息（meta.detail 指向 docs/）
├── docs/               # DETAIL.md 与 DETAIL.zh.md：面向使用者的说明
├── icon.svg            # 列表图标（package.json 顶层 icon 字段声明）
└── tsconfig.json       # NodeNext ESM：src/ → lib/
```

## 相关文档

- 使用者：[docs/DETAIL.zh.md](docs/DETAIL.zh.md) · [docs/DETAIL.md](docs/DETAIL.md)
- 变更记录：[CHANGELOG.md](CHANGELOG.md)（含逐版本的实测证据与编号折算说明）
- 仓库规范：[../README.md](../README.md) 的插件索引（状态与版本的权威表） ·
  [../CONTRIBUTING.md](../CONTRIBUTING.md)（目录结构、必需字段、版本语义、验收口径） ·
  [../AGENTS.md](../AGENTS.md)（agent 协作与导航约定）
- 上游机制：[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) ·
  [打包与安装插件](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.zh.md)

## 许可证与致谢

Apache-2.0，全文见仓库根的 [../LICENSE](../LICENSE)。

- 图标 `icon.svg` 是本仓库维护者在同一许可之下创作的**原创**图形（一个终端光标由虚线连向一台服务器机架），
  不是任何第三方的标志。
- 浏览器半边 vendor 了宿主的一份分段控件（复制而非 import，原因见 [CHANGELOG.md](CHANGELOG.md) 里的
  vendoring 条目）；它随宿主一样属于 DeepSeek 维护的 DSH 项目（MIT 许可）。本仓库的 Apache-2.0 不改变
  这份 vendored 代码自身的许可条款。
