/**
 * session-expand（会话增强）— 「删除会话」这条通道（宿主半区）。
 *
 * 为什么这条路由必须自己动手删盘：**DSH 0.2.3-alpha.3 没有删除会话这个动词。**
 * 存储侧的抽象基类只有 `create` / `open` / `flush` / `stat` / `list` 五个动词
 * （packages/session/session-persistence/src/index.ts:160-236），没有 `remove`；
 * 会话控制器给人机界面上的是 `create` / `rename` / `fork` / `prompt` / `cancel` / `attachment` /
 * `updateQueue` 那一套（packages/api/session-controller/src/index.ts 的 `@Remote` 清单），
 * 工作目录侧只有归档、置顶、改名、分叉（packages/api/workspace-controller/src/index.ts:90-199，
 * 那里唯一的 `delete` 是删**工作目录**，不是删会话）；会话存储本身
 * （packages/core/session/src/index.ts:822-1221）也没有退场动词——`enter()` 给的
 * `detach` 能力只交到创建它的那一方手里，装条目的 `store` 是私有字段。
 * 所以「把这条会话彻底删掉」这件事，界面上没有现成的按钮，插件只能拿宿主**公开给到**的
 * 线索（`sessionPersistence.list()` 快照里那份后端自己算出来的 `location`，
 * packages/session/session-persistence/src/index.ts:62-67 与
 * packages/session/session-persistence-jsonl/src/index.ts:600、637）定位到目录，自己删。
 * 路径**从不来自请求**：请求只点一个会话 id，目录名由宿主给的位置推出来，
 * 所以界面不是第二个真相源。
 *
 * 活着的会话怎么删：本进程里活着（`ctx.sessions.get(id)` 有值）的会话带着宿主的写句柄
 * 与那份内存副本，而宿主没把"让它下去"交成一个公开动词——存储条目的退场能力只在属主手里
 * （packages/core/session/src/index.ts:977-1009：`SessionStore.enter()` 把 disposer 交回调用它的另一方，
 * 而调它的是 agentLoop 的建场流程，见 packages/core/agent-loop/src/index.ts:627），
 * `AgentHandle.dispose()` 的文档也写明那个 disposer 是属主的能力
 * （packages/core/agent/src/index.ts:158-173）。插件既拿不到条目也拿不到那份能力。
 * 真机把这条边界量出来了：只用宿主对 `Agent` 声明过的公开运行时面试退场
 * （`cancel` / `whenIdle` / `ctx.fiber.dispose`，packages/core/agent/src/runtime-types.ts:191-221），
 * 条目还在；产物目录当场删掉了（Windows 那把写锁是按路径命名的内核信号量，不拦删目录，
 * 见 packages/session/session-persistence-jsonl/src/lease.ts:1-27），可清单里那一行 15 秒后仍在——
 * 就是个"看着删了、其实没删干净"的半态。于是这里要求调用方给一步 `retire`（**用户已授权借一处**：
 * 存储条目上那个宿主自己声明过的 `detach()`，见 src/index.ts 里那段注释）：送走了才继续删，
 * 并把每一条点名列进回执的 `retired`，不冒充公开能力的功劳；**送不走仍然整单拒**（`session-live`），
 * 而且这一步排在"请它停活"之前：没删成的时候连停手都不做，不去把用户正在用的会话弄成半死。
 *
 * 全程 fail-closed：动手之前先把每一项都验一遍（不认识的位置、不是真目录、是符号链接、
 * 目录名跟会话 id 对不上都算不合格），任何一项不合格就**一个字节都不删**；
 * 停不下正在跑的活也直接拒，拒的时候回一个 code 让界面按当前语言说人话。
 * 只有「产物已经删掉、账本收尾没做成」这一类降级成 `warnings`，因为那时重删一次没有意义。
 *
 * 路由本身只做守门：POST、本人连接（`peer.principal.kind === 'owner'`，与
 * src/attachment-route.ts 同一条口径）、同源（这条会毁数据，别家页面的 POST 不接）。
 * 服务层的拒绝一律回 200 + `ok:false`，那是界面该显示的答案，不是 HTTP 错误。
 *
 * @module @jie2gg/dsh-plugin-session-expand/session-delete
 */

import type {
  DeleteCode,
  DeleteEngineDeps,
  DeleteOutcome,
  DeleteRouteDeps,
  HttpRequestLike,
  HttpResponseLike,
  PeerScopeLike,
  SessionSnapshotLike,
} from './types.ts'

/**
 * 路由路径。登记在宿主 HTTP 载体上的绝对路径；浏览器那一侧仍用**文档相对**写法取它
 * （`session-expand/delete`，不带前导斜杠），与 src/attachment-route.ts:40-46 同一个理由。
 */
export const DELETE_ROUTE_PATH = '/session-expand/delete'

/** 会话 id 的形状：宿主给的是 `session-<uuid>`（实测 70 条全是这个形状），长度留足余量。 */
const MAX_SESSION_ID_LENGTH = 200

/** 请求体上限：真正的内容就是 `{"sessionId":"…"}`，超了就是乱发。 */
const MAX_BODY_LENGTH = 4_096

/**
 * 请宿主停活之后允许的收手窗口（毫秒，递增）。宿主的取消是异步落地的
 * （`agent.cancel` 只是 abort 当前活动的信号，packages/core/agent/src/runtime-types.ts:205-213），
 * 复查太急会把每一次删除都误判成「还在跑」。窗口有界，过完就按事实裁决。
 */
const SETTLE_DELAYS_MS: readonly number[] = [0, 150, 300, 600, 1_200]

/**
 * 宿主的产物文件名形状：当前一代是 `session.v<N>.jsonl`（或其 `.zstd` 形态），
 * 见 packages/session/session-persistence-jsonl/src/format.ts 的 `logPath` /
 * `generationLogFilename`。认这个形状是为了在"后端指回来的东西不像会话日志"时收手。
 */
const LOG_FILE_PATTERN = /^session\.v\d+\.jsonl(?:\.zstd)?$/u

/**
 * 会话 id 的目录名编码，照宿主 JSONL 后端那一份的口径本地实现一份
 * （packages/session/session-persistence-jsonl/src/format.ts:201-230 `encodeSegment`：
 * `.`/`..` 特殊照顾，其余只留 `[A-Za-z0-9._-]`，别的按 `~XXXX` 转义）。
 * 宿主没把这个函数交出来（它不在包的 `exports` 面上），所以这里只做**校验用**的镜像：
 * 真实的 `session-<uuid>` 编码前后完全一样，这一步只兜住"哪天出现了怪 id"。
 */
export function encodeSegment(raw: string): string {
  if (raw === '.') return '~002E'
  if (raw === '..') return '~002E~002E'
  let out = ''
  for (let index = 0; index < raw.length; index += 1) {
    const code = raw.charCodeAt(index)
    const character = String.fromCharCode(code)
    out += character !== '~' && /^[A-Za-z0-9._-]$/u.test(character)
      ? character
      : `~${code.toString(16).toUpperCase().padStart(4, '0')}`
  }
  return out
}

/** 一条带 code 的拒绝；`message` 只放技术细节，界面按 code 查自己的字典。 */
function refuse(code: DeleteCode, message?: string): DeleteOutcome {
  return message === undefined ? { ok: false, code } : { ok: false, code, message }
}

/** 把任何外来错误收成一句话。 */
function detail(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  return text.slice(0, 240)
}

/**
 * 解析请求体里的会话 id。只做「能不能交回宿主」这一层检查：
 * 认不认识这条会话由存储的清单说了算，不在这里猜。
 */
export function parseDeleteRequest(
  text: string,
): { readonly ok: true; readonly sessionId: string } | {
  readonly ok: false
  readonly code: DeleteCode
  readonly message: string
} {
  if (text.length === 0) return { ok: false, code: 'body-invalid', message: '请求体是空的' }
  if (text.length > MAX_BODY_LENGTH) {
    return { ok: false, code: 'body-invalid', message: `请求体超过 ${String(MAX_BODY_LENGTH)} 字节` }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error: unknown) {
    return { ok: false, code: 'body-invalid', message: `请求体不是 JSON：${detail(error)}` }
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, code: 'body-invalid', message: '请求体要是一个 JSON 对象' }
  }
  const raw = (parsed as { readonly sessionId?: unknown }).sessionId
  if (typeof raw !== 'string' || raw.length === 0) {
    return { ok: false, code: 'session-id-invalid', message: '"sessionId" 要是一串非空的会话 id' }
  }
  if (raw.length > MAX_SESSION_ID_LENGTH) {
    return { ok: false, code: 'session-id-invalid', message: `"sessionId" 太长（${String(raw.length)} 个字符）` }
  }
  // 会话 id 只该由宿主导出来；带路径分隔符或控制字符的一律不认，免得把怪东西喂给下游。
  if (/[/\\\u0000-\u001f\u007f]/u.test(raw)) {
    return { ok: false, code: 'session-id-invalid', message: '"sessionId" 里不能有斜杠或控制字符' }
  }
  return { ok: true, sessionId: raw }
}

/**
 * 算出这一棵要删的树：根 + 它名下所有子智能体会话（一层层往下），**后代在前、根在后**，
 * 这样删盘时先动叶子。
 * 关系只用宿主公开的抬头字段：`origin === 'subagent'` 加 `parentSession`
 * （packages/core/session/src/types.ts:109-127 —— 注释明确写着「Presence alone does not
 * classify a Session as a subagent; use `origin`」，所以两个条件都要）。
 * 两种**分叉**都不在这条链上：普通分叉只写 `isSeeded`，连 `parentSession` 都不带；
 * `side` 分叉带 `parentSession` 指回来源，但 `origin` 是 `'side'`（
 * `packages/api/session-controller/src/commands.ts:305-307`）。删母会话时它们都原样留着——
 * 分叉是独立会话，不是母会话派出去干活的下属。真机也现场量过这两种（母会话删掉之后，
 * 两条分叉仍在清单里、产物目录仍在、照常能打开）。
 */
export function buildDeleteTree(
  snapshots: readonly SessionSnapshotLike[],
  rootId: string,
): { readonly ok: true; readonly ids: readonly string[]; readonly subagents: readonly string[] } | { readonly ok: false; readonly code: DeleteCode; readonly message: string } {
  const parentOf = new Map<string, string>()
  for (const item of snapshots) {
    const header = item?.header
    const id = header?.id
    if (typeof id !== 'string' || id === '') continue
    if (header?.origin !== 'subagent') continue
    const parent = header.parentSession
    if (typeof parent !== 'string' || parent === '') continue
    parentOf.set(id, parent)
  }
  // 从根往下逐层收；seen 兜住"抬头里 parentSession 串成环"这种坏数据（真出现就是死循环）。
  const collected: string[] = []
  const seen = new Set<string>([rootId])
  let frontier: string[] = [rootId]
  while (frontier.length > 0) {
    const next: string[] = []
    for (const [id, parent] of parentOf) {
      if (seen.has(id) || !frontier.includes(parent)) continue
      seen.add(id)
      collected.push(id)
      next.push(id)
    }
    frontier = next
  }
  // 深度倒序：parentOf 链越长越靠下。同深度的相对顺序不重要（都是独立目录）。
  const depthOf = (id: string): number => {
    let depth = 0
    let cursor = parentOf.get(id)
    const guard = new Set<string>([id])
    while (cursor !== undefined && !guard.has(cursor)) {
      guard.add(cursor)
      depth += 1
      cursor = parentOf.get(cursor)
    }
    return depth
  }
  const descendants = [...collected].sort((left, right) => depthOf(right) - depthOf(left))
  return { ok: true, ids: [...descendants, rootId], subagents: descendants }
}

/**
 * 一条快照对应的**盘上目录**，只由宿主给的 `location` 推出来。
 * 三种合格情况：
 * - 有产物且形状对 → 给出目录；
 * - 没产物（未落库的空白会话，`location` 缺席）→ `dir: undefined`，照样要摘账本；
 * - 位置不认识（不是 jsonl、路径不绝对、日志名不像、目录名跟 id 对不上）→ 判失败，
 *   由调用方在删任何东西之前收手。
 */
export function artifactDirOf(
  id: string,
  snapshot: SessionSnapshotLike,
): { readonly ok: true; readonly dir: string | undefined } | { readonly ok: false; readonly code: DeleteCode; readonly message: string } {
  const location = snapshot?.location
  if (location === undefined) return { ok: true, dir: undefined }
  const kind = location.kind
  const path = location.path
  if (typeof kind !== 'string' || kind === '') {
    return { ok: false, code: 'location-unknown', message: `会话 ${id} 的产物位置没有标类型` }
  }
  // 只有"每个会话一个自己的目录"的后端能这么删。SQLite 那种共用一个库文件的后端
  // （packages/session/session-persistence-sqlite/src/sqlite.ts）把 path 指向库文件，
  // 删它就等于砸掉所有会话，必须收手，不能假装成功。
  if (kind !== 'jsonl') {
    return {
      ok: false,
      code: 'backend-unsupported',
      message: `这条会话的产物由 ${kind} 后端存着，多个会话共用一个文件，本插件不敢删`,
    }
  }
  if (typeof path !== 'string' || path.length === 0 || !isAbsoluteSafe(path)) {
    return { ok: false, code: 'location-shape', message: `会话 ${id} 的产物路径不像一条绝对路径：${String(path ?? '')}` }
  }
  const leaf = lastSegment(path)
  if (leaf === '' || !LOG_FILE_PATTERN.test(leaf)) {
    return { ok: false, code: 'location-shape', message: `会话 ${id} 的产物文件名不像会话日志：${leaf}` }
  }
  const dir = parentPath(path)
  const dirName = lastSegment(dir)
  const encoded = encodeSegment(id)
  // 宿主的目录布局就是 `<root>/<项目>/<编码后的 id>/<日志>`
  // （packages/session/session-persistence-jsonl/src/format.ts:256-271 `projectDir` / `sessionDir`）。
  // 目录名必须就是这条会话自己的，否则我们删的就不是它。
  if (dirName !== id && dirName !== encoded) {
    return {
      ok: false,
      code: 'location-shape',
      message: `会话 ${id} 的产物目录叫 ${dirName}，跟这条会话对不上`,
    }
  }
  return { ok: true, dir }
}

/** 路径是不是绝对路径。Windows 的盘符写法与 UNC 都算，这里不引 node:path 以便浏览器半区也能测。 */
function isAbsoluteSafe(path: string): boolean {
  return /^[/\\]/u.test(path) || /^[A-Za-z]:[/\\]/u.test(path)
}

/** 最后一段（去掉尾部分隔符）。 */
function lastSegment(path: string): string {
  const trimmed = path.replace(/[/\\]+$/u, '')
  const at = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  return at < 0 ? trimmed : trimmed.slice(at + 1)
}

/** 去掉最后一段。返回父目录；已经是根就返回空串。 */
function parentPath(path: string): string {
  const trimmed = path.replace(/[/\\]+$/u, '')
  const at = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  if (at < 0) return ''
  if (at === 0) return '/'
  const head = trimmed.slice(0, at)
  // `C:\foo\bar` 里砍到 `C:` 之后要留那个反斜杠，否则 `C:` 不是绝对路径。
  return /^[A-Za-z]$/u.test(head) ? `${head}:\\` : head
}

/**
 * 删之前对目录做一次体检：不存在=合格（没有痕迹，继续走账本），
 * 真目录=合格，符号链接或不是目录=不合格（宁可拒，也不顺着链接删到根外面）。
 */
async function inspectDir(
  deps: DeleteEngineDeps,
  dir: string,
): Promise<{ readonly ok: true; readonly present: boolean } | { readonly ok: false; readonly code: DeleteCode; readonly message: string }> {
  let info: { symbolic: boolean; directory: boolean } | undefined
  try {
    info = await deps.fs.inspect(dir)
  } catch (error: unknown) {
    return { ok: false, code: 'location-shape', message: `看不出 ${dir} 是个什么：${detail(error)}` }
  }
  if (info === undefined) return { ok: true, present: false }
  if (info.symbolic || !info.directory) {
    return { ok: false, code: 'location-shape', message: `${dir} 不是一个真目录，不敢删` }
  }
  return { ok: true, present: true }
}

/** 这条会话有没有"还在跑"的东西：宿主动词报的活、或它自己那个没收口的轮。 */
async function busyReason(deps: DeleteEngineDeps, id: string): Promise<string | undefined> {
  const kinds = await deps.activity(id).catch(() => [] as readonly string[])
  const reported = kinds.filter((kind) => typeof kind === 'string' && kind !== '')
  if (deps.openTurn(id)) return 'turn'
  return reported.length > 0 ? reported.join(', ') : undefined
}

/**
 * 删一条会话（连同它名下的子智能体会话）。
 * @param deps - 宿主能力包成的窄函数，见 src/types.ts 的 `DeleteEngineDeps`。
 * @param sessionId - 界面上点名的那条会话。
 * @returns 干成了什么、或者为什么不干。
 */
export async function deleteSession(deps: DeleteEngineDeps, sessionId: string): Promise<DeleteOutcome> {
  if (deps.persistence === undefined) {
    return refuse('store-unavailable', '这台 DSH 没给会话存储，删除用不了')
  }
  let snapshots: readonly SessionSnapshotLike[]
  try {
    snapshots = await deps.persistence.list()
  } catch (error: unknown) {
    return refuse('list-failed', `读不出会话清单：${detail(error)}`)
  }
  const byId = new Map<string, SessionSnapshotLike>()
  for (const item of snapshots) {
    const id = item?.header?.id
    if (typeof id === 'string' && id !== '') byId.set(id, item)
  }
  const known = byId.get(sessionId)
  const live = deps.live(sessionId)
  if (known === undefined && !live) return refuse('unknown-session')
  if (known?.header?.origin === 'subagent') {
    return refuse('subagent-session', '子智能体会话不在会话列表里，请删它的主会话')
  }

  const tree = buildDeleteTree(snapshots, sessionId)
  if (!tree.ok) return refuse(tree.code, tree.message)

  // —— 预检：先把每一条路径都验一遍，任何一条不合格就一个字节都不删 ——
  const dirs = new Map<string, string | undefined>()
  for (const id of tree.ids) {
    const snapshot = byId.get(id)
    if (snapshot === undefined) {
      // 既不在存储清单里、也不在这台进程的会话条目表里（活的那几条上面已经拦下了）：没有这个东西。
      return refuse('unknown-session', `认不出会话 ${id}`)
    }
    const located = artifactDirOf(id, snapshot)
    if (!located.ok) return refuse(located.code, located.message)
    if (located.dir !== undefined) {
      const health = await inspectDir(deps, located.dir)
      if (!health.ok) return refuse(health.code, health.message)
    }
    dirs.set(id, located.dir)
  }

  // 装配上没给退场这一步（`retire` 缺席）就早点拒：连"请它停手"都不必做，
  // 用户那一条正在用的会话原样留着，一次扰动都不该有。
  if (deps.retire === undefined) {
    const stillHere = tree.ids.filter((id) => deps.live(id))
    if (stillHere.length > 0) {
      return {
        ok: false,
        code: 'session-live',
        message: `还活在这台 DSH 的内存里，而这次没带退场这一步：${stillHere.join(', ')}`,
        liveOn: stillHere,
      }
    }
  }

  // —— 停活：请宿主动手，然后按事实复查；还在跑就整单拒掉，什么都不碰 ——
  for (const id of tree.ids) {
    try {
      await deps.stop(id)
    } catch (error: unknown) {
      return refuse('stop-failed', `停不下这条会话的活：${detail(error)}`)
    }
  }
  let busy: { id: string; reason: string } | undefined
  for (const delay of SETTLE_DELAYS_MS) {
    if (delay > 0) await deps.wait(delay)
    busy = undefined
    for (const id of tree.ids) {
      const reason = await busyReason(deps, id)
      if (reason !== undefined) {
        busy = { id, reason }
        break
      }
    }
    if (busy === undefined) break
  }
  if (busy !== undefined) {
    return {
      ok: false,
      code: 'busy',
      message: `会话 ${busy.id} 里还有在跑的活（${busy.reason}）`,
    }
  }

  // —— 活着的那几条现在才送走（排在停活与复查之后、删盘之前）——
  //    顺序要照宿主自己退场的路数来：先把活停下来，再摘条目，最后才碰盘。
  //    这版 DSH 没有"让一条活会话退场"的公开动词（依据见模块头注那条实测），所以能不能删
  //    全看这一步送不送得走（用户已明确授权只借存储条目上那个 detach 能力）。
  //    送走了就记进 `retired` 点名；送不走仍然整单拒——宁可一个字节都不碰，
  //    也不留"产物没了、清单里这一行还在"的半态（真机量过：产物当场删得掉、行 15 秒后还在）。
  const liveIds = tree.ids.filter((id) => deps.live(id))
  const retired: string[] = []
  if (liveIds.length > 0) {
    for (const id of liveIds) {
      const gone = deps.retire === undefined ? false : await deps.retire(id).catch(() => false)
      if (gone === true) retired.push(id)
    }
    const liveOn = liveIds.filter((id) => !retired.includes(id))
    if (liveOn.length > 0) {
      return {
        ok: false,
        code: 'session-live',
        message: `还活在这台 DSH 的内存里，且没能让它退场：${liveOn.join(', ')}`,
        liveOn,
        ...(retired.length === 0 ? {} : { retired }),
      }
    }
  }

  // —— 删盘：先叶子后根。这一步之后就不回头了 ——
  const deleted: string[] = []
  let removedDirs = 0
  for (const id of tree.ids) {
    const dir = dirs.get(id)
    if (dir !== undefined) {
      try {
        await deps.fs.removeDir(dir)
        removedDirs += 1
      } catch (error: unknown) {
        return {
          ok: false,
          code: 'remove-failed',
          message: `删到 ${id} 时失败了：${detail(error)}`,
          deleted,
          subagents: tree.subagents.filter((child) => deleted.includes(child)),
          removedDirs,
        }
      }
    }
    deleted.push(id)
  }

  // —— 收尾：从属主工作目录的账本里摘掉，再把归档集/置顶集里的残留抹掉。
  //    这些都降级成 warning：产物已经不在了，报"删了一半"只会更误导。
  const warnings: string[] = []
  if (deps.registry === undefined) {
    warnings.push('这台 DSH 没给工作目录登记处，账本里的成员没清（会话列表里不会再出现，但那条记录还在）')
  } else {
    for (const id of deleted) {
      try {
        for (const workspace of deps.registry.list()) {
          if (workspace?.sessionIds?.includes(id) === true) await workspace.detachSession(id)
        }
      } catch (error: unknown) {
        warnings.push(`${id} 在工作目录账本里的记录没摘掉：${detail(error)}`)
      }
      for (const verb of ['unarchiveSession', 'unpinSession'] as const) {
        try {
          await deps.registry[verb](id)
        } catch (error: unknown) {
          warnings.push(`${id} 的${verb === 'unarchiveSession' ? '归档' : '置顶'}记录没清掉：${detail(error)}`)
        }
      }
    }
  }

  // —— 复查：删掉的东西有没有长回来（内存里那份还在，且又被写了一次）。
  for (const id of deleted) {
    try {
      const after = await deps.persistence.stat(id)
      if (after?.location?.path !== undefined) {
        warnings.push(`${id} 的产物又出现了：这条会话还留在服务器内存里，重启 DSH 之后才彻底干净`)
      }
    } catch {
      // stat 读不出来就当没长回来：这一步只是补一句实话，不参与裁决。
    }
  }

  return {
    ok: true,
    deleted,
    subagents: tree.subagents.filter((child) => deleted.includes(child)),
    removedDirs,
    ...(retired.length === 0 ? {} : { retired }),
    ...(warnings.length === 0 ? {} : { warnings }),
  }
}

/** 一段 JSON 响应；与 src/attachment-route.ts 同一个写法，不依赖宿主的内部助手。 */
function sendJson(res: HttpResponseLike, status: number, body: unknown): void {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

/** 请求头里的单个值；Node 会给数组，这里只认单个。 */
function headerValue(req: HttpRequestLike, name: string): string {
  const raw = req.headers?.[name]
  return typeof raw === 'string' ? raw : ''
}

/**
 * 同源判定。这条路由会毁数据，所以别的站点的页面没资格发这个 POST。
 * 同源 `fetch` 在某些请求上不带 `Origin`，缺席就当同源放过（与参考实现同一口径）；
 * `Origin: null` 是沙箱 iframe / 跨源重定向的写法，一并拒绝得干脆些：只允许缺席。
 */
export function sameOrigin(req: HttpRequestLike): boolean {
  const origin = headerValue(req, 'origin')
  if (origin === '') return true
  const host = headerValue(req, 'host')
  if (host === '') return false
  try {
    return new URL(origin).host === host
  } catch {
    return false
  }
}

/** 把请求体收成文本；上限之外直接抛，由调用方回 400。 */
async function readBody(req: HttpRequestLike): Promise<string> {
  const chunks: string[] = []
  let size = 0
  for await (const piece of req as unknown as AsyncIterable<Uint8Array | string>) {
    const text = typeof piece === 'string' ? piece : Buffer.from(piece).toString('utf8')
    size += text.length
    if (size > MAX_BODY_LENGTH) throw new Error(`请求体超过 ${String(MAX_BODY_LENGTH)} 字节`)
    chunks.push(text)
  }
  return chunks.join('')
}

/**
 * 造这条路由的处理器。
 * @param deps - 把活儿全包起来的 `remove`；本模块不碰宿主 ctx。
 * @returns 交给 `ctx.webServer.register` 的 handler。
 */
export function deleteHandler(
  deps: DeleteRouteDeps,
): (req: HttpRequestLike, res: HttpResponseLike, peer?: PeerScopeLike) => Promise<void> {
  return async (req, res, peer) => {
    if (req.method !== 'POST') {
      res.statusCode = 405
      res.setHeader('allow', 'POST')
      res.end()
      return
    }
    // 先验来路，再验身份。这条路由会毁数据，所以别的地方的页面 POST 过来一律不接；
    // 真机实测宿主自己也把跨源连接算成非本人（那时两条都成立），把同源摆在前面只是为了
    // 把原因说准：那种情况是"这不是你的页面发的"，不是"你不是本人"。
    if (!sameOrigin(req)) {
      sendJson(res, 403, { ok: false, code: 'cross-origin', message: '这条请求不是同一个站点发来的' })
      return
    }
    // 本人限定：别人的连接（含 LiveShare 观看者）连这条会毁数据的路由都进不来。
    if (peer?.principal?.kind !== 'owner') {
      sendJson(res, 403, { ok: false, code: 'forbidden', message: '只有本人能删会话' })
      return
    }
    let body: string
    try {
      body = await readBody(req)
    } catch (error: unknown) {
      sendJson(res, 400, { ok: false, code: 'body-invalid', message: detail(error) })
      return
    }
    const parsed = parseDeleteRequest(body)
    if (!parsed.ok) {
      sendJson(res, 400, { ok: false, code: parsed.code, message: parsed.message })
      return
    }
    try {
      sendJson(res, 200, await deps.remove(parsed.sessionId))
    } catch (error: unknown) {
      // 走到这里说明插件自己出了意外；回 200 + ok:false，界面上那句提示照常显示，
      // 不让一次删除因为意外变成一条浏览器控制台的 error。
      sendJson(res, 200, refuse('internal-failed', detail(error)))
    }
  }
}

/** 有界等待的写法集中在这里，供 src/index.ts 与测试共用。 */
export async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}
