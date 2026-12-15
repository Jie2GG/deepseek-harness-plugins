		/**
		 * auth 客户端源码 —— DSH 客户端模块契约 factory 函数体的 TypeScript 版本。
		 *
		 * 本文件是 lib/client.js（已构建产物）factory 体的逐行移植：只加类型标注，不改逻辑。
		 * 构建用 `node scripts/bundle-client.mjs`（esbuild 打成 CJS），
		 * `window.__ModuleLoader__.load({ id, factory })` 的 banner/footer 由构建脚本补上，
		 * 所以这里只有 factory 体。
		 *
		 * 刻意保持 CommonJS 形状（`exports.*` / `require('react')`）：factory 的 `require`
		 * 由 DSH 冻结模块表提供，React 不是全局变量；改成 ESM `import React from 'react'`
		 * 会改变互操作方式，也会破坏 test/client-smoke.cjs 用普通对象 mock `require('react')`
		 * 的既有约定。
		 */

		// —— 宿主（__ModuleLoader__ factory 形参）注入的 CommonJS 入口 ——
		declare const require: (id: string) => any
		declare const exports: Record<string, any>
		declare const module: { exports: Record<string, any> }

		// —— /auth/rpc/* 的 JSON 形状 ——
		/** 当前登录用户（`me` / `updateProfile` 应答里的 `me`）。 */
		interface MeInfo {
			username: string
			role: string
			displayName?: string | null
			totpEnabled?: boolean
			totpIgnore?: boolean
			twoFactor?: boolean
			passkeyCount?: number
		}
		/** 用户管理表格的一行（`listUsers`）。 */
		interface AuthUser {
			username: string
			role: string
			displayName?: string | null
			passkeyCount?: number
		}
		/** 一个已绑定的通行密钥（`passkeyList`；服务端不下发公钥）。 */
		interface PasskeySummary {
			id: string
			label: string
			createdAt: number
			lastUsedAt?: number
			deviceType?: string
			backedUp?: boolean
			transports?: string[]
		}
		/** 通行密钥环境（`passkeyList` 的 `rp`）：地址不可用时给出原因与建议地址。 */
		interface PasskeyRp {
			supported: boolean
			rpId?: string
			origin?: string
			issue?: string
			error?: string
			suggestedHost?: string
		}
		/** `passkeyList` 应答。 */
		interface PasskeyListResult {
			passkeys?: PasskeySummary[]
			twoFactor?: boolean
			totpBound?: boolean
			max?: number
			rp?: PasskeyRp
		}
		/** `passkeyStepUp` 应答：`need === 'passkey'` 表示还差一次通行密钥断言。 */
		interface PasskeyStepUpResult {
			need?: string
			ticket?: string
			mode?: string
			options?: unknown
			handle?: string
		}
		/** 通行密钥卡片状态（`passkeyList` 的本地视图）。 */
		interface PasskeyState {
			loaded: boolean
			list: PasskeySummary[]
			twoFactor: boolean
			totpBound: boolean
			max: number
			rp: PasskeyRp | null
		}
		/** 二次验证弹窗状态（添加/重命名/删除通行密钥前的强制确认）。 */
		interface StepUpState {
			open: boolean
			action: string
			id: string
			/** 注册时提交给服务端的设备名（添加/重命名共用）。 */
			label: string
			preferred: string
			need: string
			ticket: string
			busy: boolean
			error: string
		}
		/** 两步验证开关状态（`totpStatus`；初始态不下发 `twoFactor`）。 */
		interface TotpState {
			enabled: boolean
			twoFactor?: boolean
			ignore: boolean
		}
		/** `/auth/rpc/*` 应答信封；各方法按需返回其中的字段。 */
		interface RpcResult {
			ok?: boolean
			error?: string
			me?: MeInfo
			users?: AuthUser[]
			totp?: TotpState
			secret?: string
			otpauth?: string
			qrDataUrl?: string | null
		}
		/** `me` 应答（该方法的 `me` 必定下发）。 */
		interface MeResult {
			me: MeInfo
		}
		/** `listUsers` 应答。 */
		interface UsersResult {
			users?: AuthUser[]
		}
		/** `totpStatus` 应答（该方法的 `totp` 必定下发）。 */
		interface TotpStatusResult {
			totp: TotpState
		}
		/** `totpGenerate` 应答。 */
		interface TotpGenerateResult {
			secret: string
			otpauth: string
			qrDataUrl?: string | null
		}
		/** `rpc()` 拒绝时抛出的错误：401 时带 `code: 'session-expired'`，其余带上 HTTP 状态码 `status`。 */
		interface CodedError {
			code?: string
			message?: string
			status?: number
		}
		/** React 受控输入的 change 事件（够用即可，避免引入 React 类型依赖）。 */
		interface ChangeEventLike {
			target: { value: string }
		}
		/** settings.section 注册项。 */
		interface SettingsSectionOptions {
			name: string
			id: string
			order: number
			priority?: number
			label: () => string
		}
		/** 客户端 slots 服务（本文件只用这两个方法）。 */
		interface SlotsService {
			inject(name: string, callback: () => void): void
			register(options: SettingsSectionOptions, render: () => unknown): unknown
		}
		/** Cordis 插件上下文（本文件只用 `ctx.get`）。 */
		interface PluginContext {
			get(name: 'slots'): SlotsService | undefined
			get(name: string): unknown
			/** Cordis 副作用注册：locale 词典的注册要挂在它上面，才能随插件卸载一起回收。 */
			effect?<T>(callback: () => T): void
			/** Cordis 事件订阅：用于 `locale/change` 触发重渲染。 */
			on?(event: string, listener: (...args: unknown[]) => void): void
		}

		/**
		 * DSH 客户端 locale 服务（只用这三个方法，故按结构声明）。
		 *
		 * 宿主的实现是**类实例**：词典表挂在 `this.dicts` 上。因此这三个方法必须以
		 * `localeService.register(...)` 这样的**方法调用**使用；把函数摘出来裸调会丢 receiver，
		 * 直接抛 `TypeError: Cannot read properties of undefined (reading 'dicts')`（DSH 0.2.3-alpha.3 实测）。
		 */
		interface LocaleService {
			register?(ns: string, dicts: unknown): () => void
			bind?(ns: string): (key: string, params?: Record<string, unknown>) => string
			getSnapshot?(): { active?: string }
		}

		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		var React = require("react");
		// 成熟社区库 @simplewebauthn/browser：注册/登录仪式全部交给它（base64url、
		// clientDataJSON、authenticatorData 等协议细节不自行实现）。与登录页共用的
		// lib/passkey-browser.js 是同一份依赖，行为一致。
		var SWA = require("@simplewebauthn/browser");

		// ============ 样式（手动注入 <style>，与动态运行时的 styles.insert 等价） ============
		var AUTH_CSS = [
'.dshua,.dshua *{box-sizing:border-box}',
			'.dshua{display:flex;flex-direction:column;gap:16px;padding:0 2px 24px;max-width:1200px;width:100%;font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary)}',
			// —— 字号档位对齐宿主设置页：页面标题 18px / 分区标题 13px / 正文与控件 13px / 辅助 12px ——
			/* 字号对齐宿主设置页：ui-settings-general 的 .title 就是 18px/500/28px */
			'.dshua h2{margin:0 0 12px;font-size:18px;font-weight:500;line-height:28px}',
			/* 分区标题走宿主 .groupTitle 那一档：13px/500/22px，靠字重与间距分层而不是靠字号堆 */
			'.dshua h3{margin:0 0 4px;font-size:13px;font-weight:500;line-height:22px}',
			'.dshua .lede{font-size:13px;color:var(--dsw-alias-label-secondary);line-height:22px;margin:0 0 10px}',
			// —— 卡片：白底 + 浅边框 + 8px 圆角，不用阴影；卡内靠间距与分隔线分区 ——
			'.dshua .card{background:var(--dsw-alias-bg-layer-3);border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:16px 18px}',
			'.dshua .section{border-top:1px solid var(--dsw-alias-border-l1);padding:16px 0 0;margin-top:16px}',
			'.dshua .section:first-of-type{border-top:0;padding-top:0;margin-top:0}',
			'.dshua .section-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:8px}',
			'.dshua .section-head .lede{margin:2px 0 0}',
			'.dshua .section-body{margin-top:12px}',
			// —— Tab ——
			'.dshua .tabs{display:flex;gap:2px;border-bottom:1px solid var(--dsw-alias-border-l2);margin:0 0 20px;flex-wrap:wrap}',
			'.dshua .tabs button{height:34px;padding:0 12px;border:0;border-radius:0;background:transparent;color:var(--dsw-alias-label-secondary);font-size:13px;font-weight:500;font:inherit;cursor:pointer}',
			'.dshua .tabs button:hover{background:transparent;color:var(--dsw-alias-label-primary)}',
			'.dshua .tabs button.active{color:var(--dsw-alias-brand-primary);box-shadow:inset 0 -2px 0 var(--dsw-alias-brand-primary)}',
			// —— 表单：两列网格，移动端自动单列 ——
			'.dshua .grid2{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:10px 16px;align-items:start}',
			'.dshua .grid2 .span2{grid-column:1 / -1}',
			'.dshua .field{display:flex;flex-direction:column;min-width:0}',
			'.dshua label{display:block;font-size:12px;color:var(--dsw-alias-label-secondary);margin:0 0 4px}',
			'.dshua .req{color:var(--dsw-alias-state-error-primary);margin-left:6px;font-weight:600}',
			'.dshua .opt{color:var(--dsw-alias-label-tertiary);margin-left:6px;font-weight:400}',
			'.dshua .hint{font-size:12px;color:var(--dsw-alias-label-tertiary);margin-top:4px;line-height:18px}',
			'.dshua input, .dshua select{width:100%;min-width:0;height:40px;padding:8px 10px;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:13px;font:inherit;outline:none}',
			'.dshua input:focus,.dshua select:focus{border-color:var(--dsw-alias-brand-primary)}',
			'.dshua input:disabled,.dshua select:disabled{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-tertiary)}',
			'.dshua .with-button{display:flex;gap:8px;align-items:center}',
			'.dshua .with-button input{flex:1;min-width:0}',
			'.dshua .with-button button{flex:none}',
			'.dshua .actions-end{display:flex;justify-content:flex-end;gap:8px;margin-top:10px;flex-wrap:wrap}',
			// —— 按钮：主按钮 / 次级 / 危险，统一 36px 高 ——
			'.dshua button{height:36px;padding:0 14px;border:0;border-radius:8px;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);font-size:13px;font-weight:500;font:inherit;cursor:pointer;white-space:nowrap}',
			'.dshua button:hover{background:var(--dsw-alias-button-primary-hover)}',
			'.dshua button:disabled{opacity:.55;cursor:default}',
			'.dshua button.ghost{background:transparent;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary)}',
			'.dshua button.ghost:hover{background:var(--dsw-alias-interactive-bg-hover);border-color:var(--dsw-alias-button-ghost-active-border)}',
			// 危险操作用实心危险色 + on-primary 前景（宿主 token 契约里可读性回归的守卫就钉在这一条上）
			'.dshua button.danger{background:var(--dsw-alias-state-error-primary);border:1px solid var(--dsw-alias-state-error-primary);color:var(--dsw-alias-label-primary-foreground)}',
			'.dshua button.danger:hover{background:var(--dsw-alias-state-error-primary);opacity:.88}',
			'.dshua button.chevron{width:30px;height:30px;padding:0;display:inline-flex;align-items:center;justify-content:center;flex:none;background:transparent;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);border-radius:8px}',
			'.dshua button.chevron:hover{border-color:var(--dsw-alias-button-ghost-active-border);color:var(--dsw-alias-label-primary)}',
			// 折叠指示改成一个 16px 的内联 SVG 箭头（原来是字符 ⌄：字体不同就偏高偏低、也压不细）。
			// 内联 SVG 而不是位图：跟随 currentColor 换色、任意 DPR 都清晰、不必往包里再塞图片文件。
			'.dshua button.chevron svg{width:16px;height:16px;display:block;transition:transform .18s ease}',
			'.dshua button.chevron[aria-expanded="true"] svg{transform:rotate(180deg)}',
			'.dshua button.link{height:auto;padding:0;border:0;background:transparent;color:var(--dsw-alias-brand-primary);font-weight:500;font-size:13px;white-space:normal;text-align:left}',
			'.dshua button.link:hover{background:transparent;text-decoration:underline}',
			// —— 状态反馈 ——
			'.dshua .msg{font-size:13px;color:var(--dsw-alias-state-success-primary);line-height:20px}',
			'.dshua .err{font-size:13px;color:var(--dsw-alias-state-error-primary);line-height:20px;white-space:pre-wrap;overflow-wrap:anywhere}',
			'.dshua .muted{font-size:13px;color:var(--dsw-alias-label-secondary);line-height:20px}',
			'.dshua .meta{font-size:12px;color:var(--dsw-alias-label-tertiary)}',
			'.dshua .row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}',
						// —— 表格：紧凑、表头不换行、列宽可控 ——
			'.dshua table{width:100%;border-collapse:collapse;font-size:13px;color:var(--dsw-alias-label-primary)}',
			'.dshua th,.dshua td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--dsw-alias-border-l1);vertical-align:middle;font-variant-numeric:tabular-nums}',
			'.dshua th{font-size:12px;color:var(--dsw-alias-label-secondary);font-weight:600;white-space:nowrap}',
			'.dshua tbody tr:last-child td{border-bottom:0}',
			'.dshua td.nowrap{white-space:nowrap}',
			'.dshua td.wrap{word-break:break-word}',
			'.dshua th.col-user,.dshua td.col-user{width:28%}',
			'.dshua th.col-role,.dshua td.col-role{width:13%}',
			'.dshua th.col-nick,.dshua td.col-nick{width:31%}',
			'.dshua th.col-pk,.dshua td.col-pk{width:12%;text-align:right}',
			'.dshua th.col-ops,.dshua td.col-ops{width:16%;text-align:right}',
			'.dshua .badge{display:inline-block;padding:1px 8px;border-radius:20px;font-size:12px;font-weight:500;white-space:nowrap}',
			'.dshua .badge.admin{background:color-mix(in srgb, var(--dsw-alias-brand-primary) 18%, transparent);color:var(--dsw-alias-brand-primary)}',
			'.dshua .badge.user{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}',
			'.dshua .badge.ok{background:color-mix(in srgb, var(--dsw-alias-state-success-primary) 16%, transparent);color:var(--dsw-alias-state-success-primary)}',
			// —— 更多操作菜单（⋯）：不引入组件库，靠一层透明遮罩关闭 ——
			'.dshua .menu{position:relative;display:inline-block}',
			'.dshua .menu .more{width:34px;height:34px;padding:0;display:inline-flex;align-items:center;justify-content:center;font-size:17px;line-height:1;letter-spacing:1px}',
			'.dshua .menu-backdrop{position:fixed;inset:0;z-index:20}',
			'.dshua .menu .items{position:absolute;right:0;top:38px;z-index:21;display:flex;flex-direction:column;gap:2px;min-width:150px;padding:6px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-3)}',
			'.dshua .menu .items button{width:100%;height:34px;padding:0 10px;border:0;background:transparent;color:var(--dsw-alias-label-primary);text-align:left;font-size:13px;font-weight:500;white-space:nowrap}',
			'.dshua .menu .items button:hover{background:var(--dsw-alias-interactive-bg-hover)}',
			// 菜单里改用「文字即危险色」：一行一个动作，实心红块会压过其它项
			'.dshua .menu .items button.danger{background:transparent;border:0;color:var(--dsw-alias-state-error-primary)}',
			'.dshua .menu .items button.danger:hover{background:color-mix(in srgb, var(--dsw-alias-state-error-primary) 12%, transparent);color:var(--dsw-alias-state-error-primary)}',
			'.dshua .menu .items button:disabled{opacity:.5;background:transparent}',
			// —— 口令强度与锁定（沿用原有校验口径，只重排样式）——
			'.dshua .pw-hint{font-size:12px;color:var(--dsw-alias-label-secondary);margin:4px 0 0;line-height:18px}',
			'.dshua input.pw-ok,input.pw-ok:disabled{border-color:#2ecc71;box-shadow:0 0 6px 2px rgba(46,204,113,.35)}',
			'.dshua input.pw-warn,input.pw-warn:disabled{border-color:#f1c40f;box-shadow:0 0 6px 2px rgba(241,196,15,.35)}',
			'.dshua input.pw-bad,input.pw-bad:disabled{border-color:#e74c3c;box-shadow:0 0 6px 2px rgba(231,76,60,.35)}',
			'.dshua input.locked,input.locked:disabled{background:var(--dsw-alias-interactive-bg-hover);opacity:.72}',
			// —— 两步验证开关（沿用原结构）——
			'.dshua .switch{position:relative;display:inline-flex;align-items:center;cursor:pointer;user-select:none;vertical-align:middle;flex:none}',
			'.dshua .switch input{position:absolute;opacity:0;width:0;height:0}',
			'.dshua .switch .track{position:relative;width:40px;height:22px;border-radius:22px;background:var(--dsw-alias-interactive-bg-hover,#2a2f3a);transition:background .2s}',
			'.dshua .switch .track .thumb{position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:50%;background:#fff;transition:transform .2s}',
			'.dshua .switch input:checked + .track{background:var(--dsw-alias-brand-primary,#4f7cff)}',
			'.dshua .switch input:checked + .track .thumb{transform:translateX(18px)}',
			'.dshua .switch input:disabled + .track{opacity:.55}',
			'.dshua code{display:block;padding:10px 12px;border-radius:8px;background:var(--dsw-alias-bg-layer-1);font-size:12px;line-height:18px;word-break:break-all}',
			'.dshua .qr{display:block;width:180px;height:180px;border-radius:8px;background:#fff;padding:6px;margin:0 0 8px}',
			// —— 移动端：双列改单列、表格改卡片、不出现横向滚动 ——
			'@media (max-width:760px){'
			+ '.dshua{gap:12px;padding:2px 0 16px}'
			+ '.dshua .card{padding:14px 16px}'
			+ '.dshua .grid2{grid-template-columns:minmax(0,1fr)}'
			+ '.dshua .actions-end{justify-content:stretch}'
			+ '.dshua .actions-end button{flex:1 1 auto}'
			+ '.dshua .utable thead{display:none}'
			+ '.dshua .utable tbody,.dshua .utable tr,.dshua .utable td{display:block}'
			+ '.dshua .utable tr{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px 12px;padding:12px 0;border-bottom:1px solid var(--dsw-alias-border-l1)}'
			+ '.dshua .utable td{border:0;padding:0;display:flex;gap:8px;align-items:center;min-width:0;word-break:break-word}'
			+ '.dshua .utable td[data-label]::before{content:attr(data-label);flex:none;min-width:52px;color:var(--dsw-alias-label-secondary);font-size:12px}'
			+ '.dshua .utable td.plain::before{content:none}'
			+ '.dshua .utable td.col-ops{grid-column:2;grid-row:1;justify-content:end}'
			+ '.dshua .utable td.col-user{grid-column:1;grid-row:1;font-weight:600}'
			+ '}',
		].join('')

		function injectAuthCss() {
			if (typeof document === "undefined") return
			if (document.querySelector("style[data-plugin-css=\"auth\"]") !== null) return
			var tag = document.createElement("style")
			tag.dataset.plugin = "auth"
			tag.dataset.pluginCss = "auth"
			tag.textContent = AUTH_CSS
			document.head.appendChild(tag)
		}

		// ============ RPC（cookie 认证的 /auth/rpc/* 端点，服务器端按会话鉴权） ============
		/**
		 * 调用 
* 调用 `/auth/rpc/<method>`。应答是各方法自带的 JSON 信封，形状在调用点标注
		 * （MeResult / UsersResult / TotpStatusResult / TotpGenerateResult）；
		 * 信封本身是 `RpcResult`，这里按 `any` 传递以保留调用点标注。
		 * 401 时先跳转登录页，再抛 code === 'session-expired' 的错误。
		 */
		function rpc(method: string, body: Record<string, unknown>): Promise<any> {
			return fetch('/auth/rpc/' + method, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(body || {}),
			}).then(async (r) => {
				var j: RpcResult = {}
				try { j = await r.json() } catch (e) { /* keep {} */ }
				if (r.status === 401) {
					var p = encodeURIComponent(location.pathname + location.search)
					location.href = '/auth/login?next=' + p
					var err: CodedError = new Error('session-expired')
					err.code = 'session-expired'
					throw err
				}
				if (!r.ok || j.ok !== true) {
					// 状态码要留给调用方：改密只认「403 = 原密码不正确」，不去匹配服务端那句中文文案
					var fail: CodedError = new Error(j.error || ('请求失败 (' + r.status + ')'))
					fail.status = r.status
					throw fail
				}
				return j
			})
		}

		function roleLabel(role: string): string {
			return role === 'admin' ? '管理' : '用户'
		}

		// ============ 设置面板「用户管理」 ============
		function AuthUsersPage() {
			var _s = React.useState, _e = React.useEffect
			var meS = _s(null), me = meS[0], setMe = meS[1]
			var errS = _s(''), err = errS[0], setErr = errS[1]
			var msgS = _s(''), msg = msgS[0], setMsg = msgS[1]
			var busyS = _s(false), busy = busyS[0], setBusy = busyS[1]
			var pDisplayS = _s(''), pDisplay = pDisplayS[0], setPDisplay = pDisplayS[1]
			/** 密码强度：bad（不满足）/ warn（刚满足长度+两类）/ ok（≥12 位且三类以上）。 */
		function passwordLevel(value: string): 'bad' | 'warn' | 'ok' {
			var classes = 0
			if (/[a-z]/.test(value)) classes += 1
			if (/[A-Z]/.test(value)) classes += 1
			if (/[0-9]/.test(value)) classes += 1
			if (/[^A-Za-z0-9]/.test(value)) classes += 1
			if (value.length < 8 || classes < 2) return 'bad'
			if (value.length >= 12 && classes >= 3) return 'ok'
			return 'warn'
		}
		function levelText(level: string): string {
			return level === 'ok' ? '强度很高'
				: level === 'warn' ? '刚满足要求（建议再加长或混合更多字符类型）'
					: '不满足要求（至少 8 位且含两类字符）'
		}
		var oldPwS = _s(''), oldPw = oldPwS[0], setOldPw = oldPwS[1]
		/** 原密码的标记只有两态：提交被服务端拒（403）时标红，改一个字就复位。不再有「先验证才解锁」的 `ok` 态。 */
		var oldCheckS = _s('idle' as 'idle' | 'bad'), oldCheck = oldCheckS[0], setOldCheck = oldCheckS[1]
			var newPwS = _s(''), newPw = newPwS[0], setNewPw = newPwS[1]
			var newPw2S = _s(''), newPw2 = newPw2S[0], setNewPw2 = newPw2S[1]
			var usersS = _s([]), users = usersS[0], setUsers = usersS[1]
			var cNameS = _s(''), cName = cNameS[0], setCName = cNameS[1]
			var cPwS = _s(''), cPw = cPwS[0], setCPw = cPwS[1]
			var cRoleS = _s('user'), cRole = cRoleS[0], setCRole = cRoleS[1]
			var cDisplayS = _s(''), cDisplay = cDisplayS[0], setCDisplay = cDisplayS[1]
			var usersVersionS = _s(0), usersVersion = usersVersionS[0], setUsersVersion = usersVersionS[1]
			var totpS = _s({ enabled: false, ignore: false }), totp = totpS[0], setTotp = totpS[1]
			var tSecretS = _s(''), tSecret = tSecretS[0], setTSecret = tSecretS[1]
			var tOtpAuthS = _s(''), tOtpAuth = tOtpAuthS[0], setTOtpAuth = tOtpAuthS[1]
			var tQrUrlS = _s(''), tQrUrl = tQrUrlS[0], setTQrUrl = tQrUrlS[1]
			var tCodeS = _s(''), tCode = tCodeS[0], setTCode = tCodeS[1]
			var tRmCodeS = _s(''), tRmCode = tRmCodeS[0], setTRmCode = tRmCodeS[1]
			// —— 通行密钥（Passkey）——
			var pkS = _s({ loaded: false, list: [] as PasskeySummary[], twoFactor: false, totpBound: false, max: 20, rp: null as PasskeyRp | null })
			var pk = pkS[0] as PasskeyState
			var setPk = pkS[1] as (next: PasskeyState | ((prev: PasskeyState) => PasskeyState)) => void
			var pkNameS = _s(''), pkName = pkNameS[0], setPkName = pkNameS[1]
			// 二次验证弹窗：任何会改变账号因子的操作（添加/重命名/删除通行密钥）都要先过它
			var suS = _s({ open: false, action: '', id: '', preferred: '', need: '', ticket: '', busy: false, error: '' })
			var su = suS[0] as StepUpState
			var setSu = suS[1] as (next: StepUpState | ((prev: StepUpState) => StepUpState)) => void
			var suPwS = _s(''), suPw = suPwS[0], setSuPw = suPwS[1]
			var suCodeS = _s(''), suCode = suCodeS[0], setSuCode = suCodeS[1]

			// —— 0.0.6 页面重构新增的纯前端状态（不影响任何接口与判定）——
			/** 当前 Tab：`users` 或 `account`。全部表单状态都挂在页面组件上，切换 Tab 不丢输入。 */
			var tabS = _s('users'), tab = tabS[0], setTab = tabS[1]
			/** 用户列表 ⋯ 菜单的打开对象（用户名）；同一时刻只可能开一个。 */
			var menuUserS = _s(''), menuUser = menuUserS[0], setMenuUser = menuUserS[1]
			/** 「修改密码」分区默认收起：进入页面先看清状态，要用再展开。 */
			var pwOpenS = _s(false), pwOpen = pwOpenS[0], setPwOpen = pwOpenS[1]
			/** 各口令输入框的显示/隐藏（只切 type，值与校验不变；明文口令不进日志）。 */
			var pwRevealS = _s({} as Record<string, boolean>), pwReveal = pwRevealS[0], setPwReveal = pwRevealS[1]

			/** 浏览器强熵：拒绝 Math.random（可预测）；无 WebCrypto 时才回退。 */
			function randomUint(bound: number): number {
				if (bound <= 0) return 0
				if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
					var limit = Math.floor(4294967296 / bound) * bound
					var values = new Uint32Array(1)
					for (var attempt = 0; attempt < 64; attempt += 1) {
						crypto.getRandomValues(values)
						if (values[0] < limit) return values[0] % bound
					}
				}
				return Math.floor(Math.random() * bound)
			}

			/**
			 * 生成初始密码：只是替管理员填进输入框，走的仍是原来的 createUser 接口与服务端口令规则
			 * （≥8 位 + 两类以上）。这里给 16 位、四类字符必含并洗牌，避免位置规律被猜。
			 */
			function generateInitialPassword(): void {
				var groups = ['abcdefghijkmnopqrstuvwxyz', 'ABCDEFGHJKLMNPQRSTUVWXYZ', '23456789', '!@#$%^&*_-+=?']
				var pool = groups.join('')
				var chars = groups.map(function (set) { return set.charAt(randomUint(set.length)) })
				while (chars.length < 16) chars.push(pool.charAt(randomUint(pool.length)))
				for (var i = chars.length - 1; i > 0; i -= 1) {
					var j = randomUint(i + 1)
					var tmp = chars[i]
					chars[i] = chars[j]
					chars[j] = tmp
				}
				setCPw(chars.join(''))
				setPwReveal(function (prev: Record<string, boolean>) { return { ...prev, create: true } })
			}

			var isAdmin = me !== null && me.role === 'admin'

			_e(function () {
				var cancelled = false
				rpc('me', {}).then(function (j: MeResult) {
					if (cancelled) return
					setMe(j.me)
					setPDisplay(j.me.displayName || '')
				}).catch(function (e: CodedError) {
					if (e.code !== 'session-expired' && !cancelled) setErr(e.message)
				})
				return function () { cancelled = true }
			}, [])

			_e(function () {
				if (!isAdmin) return
				var cancelled = false
				rpc('listUsers', {}).then(function (j: UsersResult) {
					if (!cancelled) setUsers(j.users || [])
				}).catch(function (e: CodedError) {
					if (e.code !== 'session-expired' && !cancelled) setErr(e.message)
				})
				return function () { cancelled = true }
			}, [isAdmin, usersVersion])

			function refreshUsers() { setUsersVersion(function (v: number) { return v + 1 }) }

			_e(function () {
				var cancelled = false
				rpc('totpStatus', {}).then(function (j: TotpStatusResult) {
					if (!cancelled) setTotp({ enabled: j.totp.enabled === true, twoFactor: j.totp.twoFactor === true, ignore: j.totp.ignore === true })
				}).catch(function (e: CodedError) {
					if (e.code !== 'session-expired' && !cancelled) setErr(e.message)
				})
				return function () { cancelled = true }
			}, [me === null ? null : me.username])

			_e(function () {
				var cancelled = false
				rpc('passkeyList', {}).then(function (j: PasskeyListResult) {
					if (cancelled) return
					setPk({
						loaded: true,
						list: j.passkeys || [],
						twoFactor: j.twoFactor === true,
						totpBound: j.totpBound === true,
						max: typeof j.max === 'number' ? j.max : 20,
						rp: j.rp || null,
					})
				}).catch(function (e: CodedError) {
					if (e.code !== 'session-expired' && !cancelled) setErr(e.message)
				})
				return function () { cancelled = true }
			}, [me === null ? null : me.username])

			function refreshTotp() {
				rpc('totpStatus', {}).then(function (j: TotpStatusResult) {
					setTotp({ enabled: j.totp.enabled === true, twoFactor: j.totp.twoFactor === true, ignore: j.totp.ignore === true })
					if (j.totp.enabled === true) { setTSecret(''); setTOtpAuth('') }
				}).catch(function (e: CodedError) { if (e.code !== 'session-expired') setErr(e.message) })
			}

			function toggle2fa() {
				var turningOn = totp.twoFactor !== true
				var onMsg = totp.enabled
					? '已启用两步验证（登录需密码 + 动态码）'
					: '已启用两步验证（登录需密码 + 通行密钥）'
				run(function () { return rpc('totpSet2fa', { enabled: turningOn }).then(function () { refreshTotp(); refreshPk() }) },
					turningOn ? onMsg : '已关闭两步验证（登录仅需密码，通行密钥仍可直接登录）')
			}

			function genTotp() {
				run(function () {
					return rpc('totpGenerate', {}).then(function (j: TotpGenerateResult) {
						setTSecret(j.secret); setTOtpAuth(j.otpauth); setTQrUrl(j.qrDataUrl || ''); setTCode('')
						refreshTotp()
					})
				}, 'TOTP 密钥已生成，请用验证器扫码或手动输入后输入 6 位动态码启用')
			}

			function enableTotp() {
				if (!/^\d{6}$/.test(tCode)) { setErr('请输入 6 位动态验证码'); return }
				run(function () { return rpc('totpVerify', { code: tCode }).then(refreshTotp) }, 'TOTP 已启用')
			}

			function removeTotp() {
				var confirmText = pk.list.length > 0
					? '确定移除 TOTP 令牌？移除后两步验证将由通行密钥完成（登录需「密码 + 通行密钥」）。'
					: '确定移除 TOTP 令牌？移除后两步验证会自动关闭，登录仅需密码。'
				if (!window.confirm(confirmText)) return
				if (!/^\d{6}$/.test(tRmCode)) { setErr('请输入当前 6 位动态验证码以确认移除'); return }
				run(function () {
					return rpc('totpRemove', { code: tRmCode }).then(function () { setTRmCode(''); refreshTotp(); refreshPk() })
				}, 'TOTP 已移除')
			}

			function toggleIgnore() {
				run(function () { return rpc('totpIgnore', { ignore: !totp.ignore }).then(refreshTotp) }, totp.ignore ? '已取消永久忽略' : '已永久忽略登录提醒')
			}

			// ============ 通行密钥（Passkey） ============
			// 添加/重命名/删除都会改变账号的登录因子，因此每一步都要先通过二次验证
			// （passkeyStepUp）：密码 + TOTP，或密码 + 一次已有通行密钥断言。

			function suClosed() {
				return { open: false, action: '', id: '', label: '', preferred: '', need: '', ticket: '', busy: false, error: '' }
			}

			function refreshPk() {
				rpc('passkeyList', {}).then(function (j: PasskeyListResult) {
					setPk({
						loaded: true,
						list: j.passkeys || [],
						twoFactor: j.twoFactor === true,
						totpBound: j.totpBound === true,
						max: typeof j.max === 'number' ? j.max : 20,
						rp: j.rp || null,
					})
				}).catch(function (e: CodedError) { if (e.code !== 'session-expired') setErr(e.message) })
			}

			function askStepUp(action: string, id: string, preferred: string, label: string) {
				setSuPw(''); setSuCode(''); setErr(''); setMsg('')
				setSu({ open: true, action: action, id: id, label: label, preferred: preferred, need: '', ticket: '', busy: false, error: '' })
			}

			function stepUpError(e: CodedError) {
				setSu(function (s) { return { ...s, busy: false, error: (e && e.message) ? e.message : '验证未完成' } })
			}

			/** 二次验证通过后执行真正的动作（ticket 为服务端签发的一次性票据）。 */
			function finishStepUp(ticket: string) {
				var action = su.action
				if (action === 'add') {
					return rpc('passkeyAddOptions', { ticket: ticket, preferred: su.preferred }).then(function (j: any) {
						if (typeof window.PublicKeyCredential === 'undefined') throw new Error('当前浏览器不支持通行密钥')
						return SWA.startRegistration({ optionsJSON: j.options }).then(function (cred: unknown) {
							return rpc('passkeyAddVerify', { ticket: ticket, handle: j.handle, response: cred, label: su.label })
						})
					}).then(function () {
						setSu(suClosed()); setMsg('通行密钥已添加'); refreshPk(); refreshTotp()
					}).catch(stepUpError)
				}
				if (action === 'rename') {
					return rpc('passkeyRename', { ticket: ticket, id: su.id, label: su.label }).then(function () {
						setSu(suClosed()); setMsg('通行密钥已重命名'); refreshPk()
					}).catch(stepUpError)
				}
				if (action === 'remove') {
					return rpc('passkeyRemove', { ticket: ticket, id: su.id }).then(function () {
						setSu(suClosed()); setMsg('通行密钥已删除'); refreshPk(); refreshTotp()
					}).catch(stepUpError)
				}
				setSu(suClosed())
				return undefined
			}

			function submitStepUp() {
				if (suPw === '') { setSu(function (s) { return { ...s, error: '请输入当前密码' } }); return }
				var password = suPw
				var code = suCode
				var base: Record<string, unknown> = { password: password }
				// 2FA 且已绑定 TOTP：第二步是动态码；仅绑定通行密钥时服务端会要求断言
				if (pk.twoFactor && pk.totpBound) base.totp = code
				setSu(function (s) { return { ...s, busy: true, error: '' } })
				rpc('passkeyStepUp', base).then(function (j: PasskeyStepUpResult) {
					if (j.need !== 'passkey') return finishStepUp(j.ticket || '')
					if (typeof window.PublicKeyCredential === 'undefined') throw new Error('当前浏览器不支持通行密钥')
					return SWA.startAuthentication({ optionsJSON: j.options }).then(function (cred: unknown) {
						var again: Record<string, unknown> = { password: password, handle: j.handle, response: cred }
						if (pk.twoFactor && pk.totpBound) again.totp = code
						return rpc('passkeyStepUp', again).then(function (j2: PasskeyStepUpResult) { return finishStepUp(j2.ticket || '') })
					})
				}).catch(stepUpError)
			}

			function removePasskey(p: PasskeySummary) {
				if (!window.confirm('删除通行密钥「' + p.label + '」？删除后该设备将无法再用它登录。')) return
				askStepUp('remove', p.id, '', '')
			}

			function renamePasskey(p: PasskeySummary) {
				var next = window.prompt('为这个通行密钥设置新名称：', p.label)
				if (next === null) return
				askStepUp('rename', p.id, '', next.slice(0, 40))
			}

			function passkeyLabel(p: PasskeySummary) {
				var kind = p.deviceType === 'multiDevice' ? '可同步' : '仅此设备'
				var used = typeof p.lastUsedAt === 'number' && p.lastUsedAt > 0
					? new Date(p.lastUsedAt).toLocaleString()
					: '未使用'
				return kind + ' · 最近使用：' + used
			}

			/** 二次验证弹窗（改动登录因子前的强制确认）。 */
			function renderStepUp() {
				if (!su.open) return null
				var needTotp = pk.twoFactor && pk.totpBound
				var title = su.action === 'add' ? '添加通行密钥' : su.action === 'rename' ? '重命名通行密钥' : '删除通行密钥'
				return React.createElement('div', {
					style: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 2147483000 },
				},
					React.createElement('div', { className: 'card', style: { width: 420, maxWidth: 'calc(100vw - 40px)', margin: 0 } },
						React.createElement('h2', null, '确认身份 · ' + title),
						React.createElement('div', { className: 'muted', style: { marginBottom: 4 } },
							'通行密钥可以代替密码登录，因此改动前必须确认是你本人。'),
						React.createElement('label', null, t('password.current')),
						React.createElement('input', { type: 'password', value: suPw, onChange: function (e: ChangeEventLike) { setSuPw(e.target.value) }, autoComplete: 'current-password' }),
						needTotp
							? React.createElement('div', null,
								React.createElement('label', null, '动态码（6 位）'),
								React.createElement('input', { value: suCode, onChange: function (e: ChangeEventLike) { setSuCode(e.target.value) }, maxLength: 6, placeholder: '6 位动态码' }))
							: null,
						pk.twoFactor && !pk.totpBound
							? React.createElement('div', { className: 'muted', style: { marginTop: 8 } },
								'该账号的第二步验证是通行密钥：提交密码后会再要求你完成一次通行密钥验证。')
							: null,
						su.error !== '' ? React.createElement('div', { className: 'err' }, su.error) : null,
						React.createElement('div', { className: 'row', style: { marginTop: 14 } },
							React.createElement('button', { onClick: submitStepUp, disabled: su.busy }, su.busy ? '验证中…' : '确认'),
							React.createElement('button', { className: 'ghost', onClick: function () { setSu(suClosed()); setSuPw(''); setSuCode('') }, disabled: su.busy }, '取消')),
					))
			}

			function run(task: () => unknown, okMsg?: string) {
				setBusy(true); setErr(''); setMsg('')
				Promise.resolve().then(task).then(function () {
					if (okMsg) setMsg(okMsg)
				}).catch(function (e: CodedError) {
					if (e.code !== 'session-expired') setErr(e.message)
				}).finally(function () { setBusy(false) })
			}

			function saveProfile() {
			run(function () { return rpc('updateProfile', { displayName: pDisplay }).then(function (j: MeResult) { setMe(j.me) }) }, '个人信息已保存')
			}

			/** 当前密码一改字就抹掉上一次的红色标记：那一格已经重写，别让它继续指控新密码。 */
			function editOldPw(next: string) {
				setOldPw(next)
				if (oldCheck !== 'idle') setOldCheck('idle')
			}

			/**
			 * 修改密码：原密码**在点击按钮这一步**才校验，不再有「失焦先验证才解锁」的前置门。
			 * 服务端 `changePassword` 只在原密码不符时回 403，所以按状态码把红框标在真正出错的那一格，
			 * 不去匹配中文文案；失败不清空任何输入，改完当前密码直接重试。
			 */
			function changePassword() {
				if (oldPw === '') { setErr('请输入当前密码'); return }
				if (newPw.length < 8) { setErr('新密码至少 8 位且含两种及以上字符类型（大小写字母/数字/符号）'); return }
				if (newPw !== newPw2) { setErr('两次输入的新密码不一致'); return }
				setOldCheck('idle')
				run(function () {
					return rpc('changePassword', { oldPassword: oldPw, newPassword: newPw })
						.catch(function (e: CodedError) {
							if (e.status === 403) setOldCheck('bad')
							throw e
						})
						.then(function () {
							setOldPw(''); setNewPw(''); setNewPw2(''); setOldCheck('idle')
						})
				}, '密码已修改（其他设备上的登录已失效）')
			}

			function createUser() {
				if (!/^[A-Za-z0-9_.-]{2,32}$/.test(cName)) { setErr('用户名仅允许 2-32 位字母、数字、下划线、点或短横线'); return }
				if (cPw.length < 8) { setErr('初始密码至少 8 位且含两种及以上字符类型'); return }
				run(function () {
				return rpc('createUser', { username: cName, password: cPw, role: cRole, displayName: cDisplay }).then(function () {
					setCName(''); setCPw(''); setCRole('user'); setCDisplay('')
						refreshUsers()
					})
				}, '用户已创建')
			}

			function deleteUser(u: AuthUser) {
				if (!window.confirm('确定删除用户「' + u.username + '」？该操作不可撤销。')) return
				run(function () { return rpc('deleteUser', { username: u.username }).then(refreshUsers) }, '用户已删除')
			}

			function resetPassword(u: AuthUser) {
				var pw = window.prompt('为用户「' + u.username + '」设置新密码（至少 8 位，含两种字符类型）：')
				if (pw === null) return
				if (pw.length < 8) { setErr('新密码至少 8 位且含两种及以上字符类型（大小写字母/数字/符号）'); return }
				run(function () { return rpc('resetPassword', { username: u.username, newPassword: pw }).then(refreshUsers) }, '密码已重置')
			}

			function resetPasskeys(u: AuthUser) {
				if (!window.confirm('清除用户「' + u.username + '」的全部通行密钥？该用户将无法再用通行密钥登录（用于设备丢失时的账号救援）。')) return
				run(function () { return rpc('passkeyReset', { username: u.username }).then(refreshUsers) }, '该用户的通行密钥已清除')
			}

			function toggleRole(u: AuthUser) {
				var next = u.role === 'admin' ? 'user' : 'admin'
				if (!window.confirm('将「' + u.username + '」的角色改为「' + roleLabel(next) + '」？')) return
				run(function () { return rpc('setRole', { username: u.username, role: next }).then(refreshUsers) }, '角色已更新')
			}

			function logout() {
				try { sessionStorage.removeItem('dshua-totp-reminded') } catch (e) { /* ignore */ }
				fetch('/auth/logout', { method: 'POST' }).then(function () {
					location.href = '/auth/login'
				}).catch(function () { location.href = '/auth/login' })
			}

			// 首帧之前只有两态：加载中 / 加载失败（错误可读，不让界面停在半张卡上）
			if (me === null && err === '') {
				return React.createElement('div', { className: 'dshua' }, React.createElement('div', { className: 'muted' }, t('common.busy')))
			}
			if (me === null) {
				return React.createElement('div', { className: 'dshua' }, React.createElement('div', { className: 'err' }, err))
			}

			// —— 排版小工具：字段 = 标签 + 控件 + 可选提示；必填 / 选填标识只在这里产出 ——
			function fld(label: any, control: any, hint?: any, extraClass?: string): any {
				return React.createElement('div', { className: extraClass === undefined ? 'field' : 'field ' + extraClass }, label, control,
					hint === undefined ? null : React.createElement('div', { className: 'hint' }, hint))
			}
			function reqLabel(text: string): any {
				return React.createElement('label', null, text,
					React.createElement('span', { className: 'req' }, '* ' + t('users.required')))
			}
			function optLabel(text: string): any {
				return React.createElement('label', null, text, React.createElement('span', { className: 'opt', style: { fontWeight: 400 } }, t('users.optional')))
			}
			/**
			 * 显示 / 隐藏口令：只切换 input type，值与校验逻辑都不动。
			 * 口令从不写进控制台或日志（第 10 条要求），这里只改可见性。
			 */
			function revealButton(which: string, value: string): any {
				if (value === '') return null
				return React.createElement('button', {
					type: 'button', className: 'ghost', disabled: busy,
					onClick: function () {
						setPwReveal(function (prev: Record<string, boolean>) {
							var nextReveal: Record<string, boolean> = { ...prev }
							nextReveal[which] = !nextReveal[which]
							return nextReveal
						})
					},
				}, pwReveal[which] === true ? t('users.hide') : t('users.show'))
			}
			/** 口令输入框 + 「显示/隐藏」：统一成一种排布，避免各处各写一份。 */
			function pwField(label: any, value: string, set: (next: string) => void, options: { key: string; autoComplete: string; hint?: any; disabled?: boolean; className?: string }): any {
				return fld(label, React.createElement('div', { className: 'with-button' },
					React.createElement('input', {
						type: pwReveal[options.key] === true ? 'text' : 'password',
						value: value, autoComplete: options.autoComplete,
						disabled: options.disabled === true,
						className: options.className,
						onChange: function (e: ChangeEventLike) { set(e.target.value) },
					}),
					revealButton(options.key, value)),
					options.hint)
			}

			// —— 用户列表的操作收纳进 ⋯ 菜单：单行不换行，小屏也不会撑出横向滚动 ——
			function rowMenu(u: AuthUser): any {
				var open = menuUser === u.username
				// 「最后一个管理员」禁止删除与降级：服务端同样会拒（400），这里只是提前禁用，不改判定规则
				var lastAdmin = u.role === 'admin' && users.filter(function (x: AuthUser) { return x.role === 'admin' }).length <= 1
				return React.createElement('div', { className: 'menu' },
					open ? React.createElement('div', { className: 'menu-backdrop', onClick: function () { setMenuUser('') } }) : null,
					React.createElement('button', {
						type: 'button', className: 'ghost more', title: t('users.menu'),
						'aria-haspopup': 'true', 'aria-expanded': open ? 'true' : 'false',
						disabled: busy,
						onClick: function () { setMenuUser(open ? '' : u.username) },
					}, '⋯'),
					open
						? React.createElement('div', { className: 'items' },
							React.createElement('button', { type: 'button', disabled: busy, onClick: function () { setMenuUser(''); resetPassword(u) } }, t('users.resetPw')),
							(u.passkeyCount || 0) > 0
								? React.createElement('button', { type: 'button', disabled: busy, onClick: function () { setMenuUser(''); resetPasskeys(u) } }, t('users.clearPasskeys'))
								: null,
							React.createElement('button', { type: 'button', disabled: busy || lastAdmin, title: lastAdmin ? t('users.lastAdmin') : undefined, onClick: function () { setMenuUser(''); toggleRole(u) } }, t('users.toggleRole')),
							React.createElement('button', { type: 'button', className: 'danger', disabled: busy || lastAdmin, title: lastAdmin ? t('users.lastAdmin') : undefined, onClick: function () { setMenuUser(''); deleteUser(u) } }, t('users.delete')))
						: null)
			}

			function tabButton(id: string, label: string): any {
				return React.createElement('button', {
					type: 'button', key: id, className: id === activeTab ? 'active' : '',
					onClick: function () { setTab(id) },
				}, label)
			}

			// ==================== Tab 1：用户管理 ====================
			function usersTab(): any {
				return React.createElement('div', { className: 'card', key: 'users' },
					// —— 新增用户：两列网格（用户名 | 初始密码 / 角色 | 昵称 / 按钮靠右）——
					React.createElement('h3', null, t('users.create')),
					React.createElement('div', { className: 'lede' }, t('users.createIntro')),
					React.createElement('div', { className: 'grid2' },
						fld(reqLabel(t('users.fieldUsername')),
							React.createElement('input', {
								value: cName, maxLength: 32, autoComplete: 'off',
								placeholder: '2-32 位字母、数字、_ . -',
								onChange: function (e: ChangeEventLike) { setCName(e.target.value) },
							}),
							React.createElement('span', { className: 'meta' }, t('users.usernameHint'))),
						fld(reqLabel(t('users.fieldPassword')),
							React.createElement('div', { className: 'with-button' },
								React.createElement('input', {
									type: pwReveal.create === true ? 'text' : 'password', value: cPw, autoComplete: 'new-password',
									onChange: function (e: ChangeEventLike) { setCPw(e.target.value) },
								}),
								revealButton('create', cPw),
								React.createElement('button', { type: 'button', className: 'ghost', disabled: busy, onClick: generateInitialPassword, title: t('users.generateHint') }, t('users.generate'))),
							React.createElement('span', { className: 'meta' }, t('users.passwordHint'))),
						fld(optLabel(t('users.fieldRole')),
							React.createElement('select', { value: cRole, onChange: function (e: ChangeEventLike) { setCRole(e.target.value) } },
								React.createElement('option', { value: 'user' }, t('users.roleUser')),
								React.createElement('option', { value: 'admin' }, t('users.roleAdmin')))),
						fld(optLabel(t('users.fieldNickname')),
							React.createElement('input', { value: cDisplay, maxLength: 60, autoComplete: 'off', onChange: function (e: ChangeEventLike) { setCDisplay(e.target.value) } })),
					),
					React.createElement('div', { className: 'actions-end' },
						React.createElement('button', { type: 'button', onClick: createUser, disabled: busy }, busy ? t('common.busy') : t('users.submit'))),

					// —— 用户列表：桌面紧凑表格，≤760px 自动变卡片 ——
					React.createElement('div', { className: 'section' },
						React.createElement('h3', null, t('users.listTitle')),
						React.createElement('div', { className: 'lede' }, t('users.listIntro')),
						users.length === 0
							? React.createElement('div', { className: 'muted' }, t('users.empty'))
							: React.createElement('table', { className: 'utable' },
								React.createElement('thead', null,
									React.createElement('tr', null,
										React.createElement('th', { className: 'col-user' }, t('users.colName')),
										React.createElement('th', { className: 'col-role' }, t('users.colRole')),
										React.createElement('th', { className: 'col-nick' }, t('users.colNick')),
										React.createElement('th', { className: 'col-pk' }, t('users.colPasskey')),
										React.createElement('th', { className: 'col-ops' }, ''))),
								React.createElement('tbody', null,
									users.map(function (u: AuthUser) {
										return React.createElement('tr', { key: u.username },
											React.createElement('td', { className: 'col-user plain wrap' }, u.username,
												me.username === u.username ? React.createElement('span', { className: 'meta' }, ' ' + t('users.me')) : null),
											React.createElement('td', { className: 'col-role', 'data-label': t('users.colRole') },
												React.createElement('span', { className: 'badge ' + u.role }, roleLabel(u.role))),
											React.createElement('td', { className: 'col-nick wrap', 'data-label': t('users.colNick') }, u.displayName || t('common.none')),
											React.createElement('td', { className: 'col-pk', 'data-label': t('users.colPasskey') }, String(u.passkeyCount || 0)),
											React.createElement('td', { className: 'col-ops nowrap' }, rowMenu(u)))
									}))),
						React.createElement('div', { className: 'muted', style: { marginTop: 10 } }, t('users.footnote'))),
				)
			}

			// ==================== Tab 2：我的账号 ====================
			function accountTab(): any {
				var newLevel = passwordLevel(newPw)
				var hasFactor = totp.enabled || pk.list.length > 0
				var factorText = totp.twoFactor
					? (totp.enabled ? '已启用两步验证（登录需密码 + 动态码）' : '已启用两步验证（登录需密码 + 通行密钥）')
					: '未启用两步验证（登录仅需密码）'
				var pkSupported = pk.rp !== null && pk.rp.supported === true
				var pkPort = ''
				try { pkPort = location.port !== '' ? ':' + location.port : '' } catch (e) { /* ignore */ }

				// —— 基本信息 ——
				var basic = React.createElement('div', { className: 'section' },
					React.createElement('h3', null, t('account.basic')),
					React.createElement('div', { className: 'lede' }, t('account.current', { username: me.username, role: roleLabel(me.role) })),
					React.createElement('div', { className: 'grid2' },
						fld(React.createElement('label', null, t('users.colName'), React.createElement('span', { className: 'opt' }, t('account.readonly'))),
							React.createElement('input', { value: me.username, readOnly: true, disabled: true })),
						fld(React.createElement('label', null, t('users.colRole'), React.createElement('span', { className: 'opt' }, t('account.readonly'))),
							React.createElement('input', { value: roleLabel(me.role), readOnly: true, disabled: true })),
						fld(optLabel(t('account.nickname')),
							React.createElement('input', { value: pDisplay, maxLength: 60, autoComplete: 'off', onChange: function (e: ChangeEventLike) { setPDisplay(e.target.value) } }),
							React.createElement('span', { className: 'meta' }, t('account.nicknameHint')), 'span2'),
					),
					React.createElement('div', { className: 'actions-end' },
						// 退出登录是次级按钮：与「保存」用同一档视觉重量会让人误点
						React.createElement('button', { type: 'button', className: 'ghost', onClick: logout, disabled: busy }, t('account.signout')),
						React.createElement('button', { type: 'button', onClick: saveProfile, disabled: busy }, busy ? t('common.busy') : t('account.save'))),
				)

				// —— 账号安全：修改密码（默认收起）+ 两步验证 + 通行密钥，三块共用一张卡 ——
				var passwordBody = pwOpen
					? React.createElement('div', { className: 'section-body' },
						React.createElement('div', { className: 'grid2' },
							pwField(React.createElement('label', null, t('password.current'), React.createElement('span', { className: 'req' }, '*')),
								oldPw, editOldPw, {
									key: 'old', autoComplete: 'current-password',
									className: oldCheck === 'bad' ? 'pw-bad' : undefined,
									hint: React.createElement('div', { className: 'pw-hint' },
										oldCheck === 'bad' ? t('password.hintBad') : t('password.hintIdle')),
								}),
							null),
						React.createElement('div', { className: 'grid2' },
							pwField(reqLabel(t('password.new')), newPw, setNewPw, {
								key: 'next', autoComplete: 'new-password',
								className: newPw === '' ? undefined : 'pw-' + newLevel,
								hint: newPw !== ''
									? React.createElement('div', { className: 'pw-hint' }, t('password.strength', { value: levelText(newLevel) }))
									: undefined,
							}),
							pwField(reqLabel(t('password.confirm')), newPw2, setNewPw2, {
								key: 'confirm', autoComplete: 'new-password', disabled: newLevel === 'bad',
								className: newLevel === 'bad' ? 'locked' : (newPw2 === '' ? 'pw-warn' : (newPw2 === newPw ? 'pw-ok' : 'pw-bad')),
								hint: newPw2 !== '' && newLevel !== 'bad'
									? React.createElement('div', { className: 'pw-hint' }, newPw2 === newPw ? t('password.match') : t('password.mismatch'))
									: undefined,
							})),
						React.createElement('div', { className: 'actions-end' },
							React.createElement('button', {
								type: 'button', onClick: changePassword,
								disabled: busy || newLevel === 'bad' || newPw2 !== newPw,
							}, busy ? t('common.busy') : t('password.submit'))))
					: null
				var securitySections: any[] = []
				securitySections.push(React.createElement('div', { className: 'section', key: 'pw' },
					React.createElement('div', { className: 'section-head' },
						React.createElement('div', null,
							React.createElement('h3', null, t('password.title')),
							React.createElement('div', { className: 'lede' }, t('security.passwordIntro'))),
						React.createElement('button', {
							type: 'button', className: 'chevron', onClick: function () { setPwOpen(!pwOpen) },
							'aria-expanded': pwOpen ? 'true' : 'false',
							title: pwOpen ? t('security.collapse') : t('security.expand'),
							'aria-label': pwOpen ? t('security.collapse') : t('security.expand'),
						}, React.createElement('svg', {
							viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': 'true',
							fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round',
						}, React.createElement('path', { d: 'M3.5 6 8 10.5 12.5 6' })))),
					passwordBody,
				))

				// 两步验证：状态先行，绑定流程按原有服务端结果推进（genTotp → 扫码/手动 → 校验 6 位码 → totpStatus 复核）
				var totpSetup = tSecret === ''
					? React.createElement('div', { className: 'row', style: { marginTop: 10 } },
						React.createElement('button', { type: 'button', onClick: genTotp, disabled: busy }, t('security.totpSetup')))
					: React.createElement('div', { className: 'section-body' },
						React.createElement('label', null, '用验证器扫描二维码添加（Google Authenticator / Microsoft Authenticator 等）'),
						tQrUrl !== '' ? React.createElement('img', { className: 'qr', src: tQrUrl, alt: 'TOTP 二维码' }) : null,
						fld(React.createElement('label', null, '密钥（无法扫码时手动输入）'), React.createElement('code', null, tSecret)),
						fld(React.createElement('label', null, 'otpauth 链接'), React.createElement('code', null, tOtpAuth)),
						fld(React.createElement('label', null, '输入验证器中的 6 位动态码以启用'),
							React.createElement('input', { value: tCode, maxLength: 6, inputMode: 'numeric', autoComplete: 'one-time-code', placeholder: '6 位动态码', onChange: function (e: ChangeEventLike) { setTCode(e.target.value) } })),
						React.createElement('div', { className: 'actions-end' },
							React.createElement('button', { type: 'button', className: 'ghost', disabled: busy, onClick: function () { setTSecret(''); setTOtpAuth(''); setTQrUrl(''); setTCode('') } }, t('common.cancel')),
							React.createElement('button', { type: 'button', onClick: enableTotp, disabled: busy }, '启用 TOTP')))

				securitySections.push(React.createElement('div', { className: 'section', key: 'totp' },
					React.createElement('div', { className: 'section-head' },
						React.createElement('div', null,
							React.createElement('h3', null, t('security.totpTitle')),
							React.createElement('div', { className: 'lede' }, t('security.totpIntro'))),
						React.createElement('span', { className: 'badge ' + (totp.enabled ? 'ok' : 'user') },
							totp.enabled ? t('security.totpBound') : t('security.totpUnbound'))),
					React.createElement('div', { className: 'row', style: { marginTop: 4 } },
						pk.list.length > 0 ? React.createElement('span', { className: 'badge admin' }, '通行密钥 ' + pk.list.length + ' 个') : null,
						totp.ignore ? React.createElement('span', { className: 'meta' }, '（已永久忽略登录提醒）') : null),
					hasFactor
						? React.createElement('div', { className: 'section-body' },
							React.createElement('div', { className: 'row' },
								React.createElement('label', { className: 'switch' },
									React.createElement('input', { type: 'checkbox', checked: totp.twoFactor === true, onChange: toggle2fa, disabled: busy }),
									React.createElement('span', { className: 'track' }, React.createElement('span', { className: 'thumb' }))),
								React.createElement('span', { className: 'muted', style: { cursor: 'pointer' } }, factorText)),
							React.createElement('div', { className: 'muted', style: { marginTop: 6 } },
								totp.twoFactor
									? '关闭后仅凭密码即可登录（通行密钥仍可直接登录）；开启状态下改动通行密钥需要先通过二次验证。'
									: '开启后登录需要第二个因子：已绑定 TOTP 时用动态码，否则用通行密钥。'),
							totp.enabled
								? React.createElement('div', { className: 'grid2', style: { marginTop: 12 } },
									fld(React.createElement('label', null, '移除令牌需输入当前 6 位动态码'),
										React.createElement('input', { value: tRmCode, maxLength: 6, inputMode: 'numeric', placeholder: '6 位动态码', onChange: function (e: ChangeEventLike) { setTRmCode(e.target.value) } })),
									fld(React.createElement('label', null, '\u00a0'),
										React.createElement('div', { className: 'row' },
											React.createElement('button', { type: 'button', className: 'danger', onClick: removeTotp, disabled: busy }, '移除 TOTP'),
											React.createElement('button', { type: 'button', className: 'ghost', onClick: toggleIgnore, disabled: busy }, totp.ignore ? '取消永久忽略' : '永久忽略登录提醒'))))
								: React.createElement('div', { className: 'muted', style: { marginTop: 6 } },
									'当前账号没有 TOTP 令牌，两步验证由通行密钥完成。如需改用动态码，可在下方生成并绑定 TOTP。'),
							totp.enabled ? null : totpSetup)
						: totpSetup,
				))

				// 通行密钥：内容与接口不变，只把「卡片」降级成账号安全里的一个分区
				securitySections.push(React.createElement('div', { className: 'section', key: 'passkey' },
					React.createElement('div', { className: 'section-head' },
						React.createElement('div', null,
							React.createElement('h3', null, t('security.passkeyTitle')),
							React.createElement('div', { className: 'lede' }, pk.loaded && pkSupported
								? '用指纹 / 面容 / 设备 PIN 代替密码登录。私钥永不离开设备，服务器只保存公钥；一个账号可以绑定多个（本机设备、多台手机）。'
								: '')),
						React.createElement('span', { className: 'badge ' + (pk.list.length > 0 ? 'ok' : 'user') },
							pk.list.length > 0 ? t('security.passkeyCount', { count: pk.list.length }) : t('security.passkeyNone'))),
					!pk.loaded ? React.createElement('div', { className: 'muted', style: { marginTop: 8 } }, '加载中…') : null,
					pk.loaded && !pkSupported
						? React.createElement('div', { className: 'err', style: { marginTop: 8 } },
							(pk.rp !== null && pk.rp.error ? pk.rp.error : '当前访问地址无法使用通行密钥。')
							+ (pk.rp !== null && pk.rp.suggestedHost ? '请改用 http://' + pk.rp.suggestedHost + pkPort + ' 打开面板后再试。' : ''))
						: null,
					pk.loaded && pkSupported && pk.list.length > 0
						? React.createElement('table', { className: 'utable', style: { marginTop: 8 } },
							React.createElement('thead', null,
								React.createElement('tr', null,
									React.createElement('th', { className: 'col-user' }, t('models.colName')),
									React.createElement('th', { className: 'col-role' }, '类型'),
									React.createElement('th', { className: 'col-ops' }, ''))),
							React.createElement('tbody', null,
								pk.list.map(function (p: PasskeySummary) {
									return React.createElement('tr', { key: p.id },
										React.createElement('td', { className: 'col-user plain wrap' }, p.label,
											p.backedUp ? React.createElement('span', { className: 'meta' }, '已备份') : null),
										React.createElement('td', { className: 'col-role', 'data-label': '类型' }, React.createElement('span', { className: 'muted' }, passkeyLabel(p))),
										React.createElement('td', { className: 'col-ops nowrap' },
											React.createElement('div', { className: 'row', style: { justifyContent: 'flex-end' } },
												React.createElement('button', { type: 'button', className: 'ghost', onClick: function () { renamePasskey(p) }, disabled: busy || su.busy }, '重命名'),
												React.createElement('button', { type: 'button', className: 'danger', onClick: function () { removePasskey(p) }, disabled: busy || su.busy }, t('common.remove')))))
								})))
						: null,
					pk.loaded && pkSupported && pk.list.length < pk.max
						? React.createElement('div', { className: 'section-body' },
							React.createElement('div', { className: 'grid2' },
								fld(React.createElement('label', null, '名称（可选，便于区分设备）'),
									React.createElement('input', { value: pkName, maxLength: 40, autoComplete: 'off', placeholder: '例如：我的笔记本 / iPhone', onChange: function (e: ChangeEventLike) { setPkName(e.target.value) } })),
								null),
							React.createElement('div', { className: 'actions-end' },
								React.createElement('button', { type: 'button', className: 'ghost', onClick: function () { askStepUp('add', '', 'localDevice', pkName) }, disabled: busy || su.busy }, '＋ 本机通行密钥'),
								React.createElement('button', { type: 'button', className: 'ghost', onClick: function () { askStepUp('add', '', 'remoteDevice', pkName) }, disabled: busy || su.busy }, '📱 手机扫码添加')),
							React.createElement('div', { className: 'muted', style: { marginTop: 8 } },
								'「本机通行密钥」使用这台电脑的指纹 / 面容 / Windows Hello；「手机扫码添加」由浏览器显示二维码，用手机相机扫码后在本机完成绑定（手机无需与电脑处于同一网络）。'),
							pk.list.length >= pk.max ? React.createElement('div', { className: 'meta', style: { marginTop: 6 } }, '已达上限 ' + pk.max + ' 个') : null)
						: null,
				))

				return React.createElement('div', { className: 'card', key: 'account' },
					basic,
					React.createElement('div', { className: 'section' },
						React.createElement('h3', null, t('security.title')),
						securitySections))
			}

			// Tab 切换只决定渲染哪一块：全部表单状态都挂在页面组件上，
			// 因此来回切换不会丢掉尚未提交的用户名 / 初始密码 / 昵称。
			var tabs: Array<{ id: string; label: string }> = []
			if (isAdmin) tabs.push({ id: 'users', label: t('nav.users') })
			tabs.push({ id: 'account', label: t('nav.account') })
			var activeTab = tab === 'users' && !isAdmin ? 'account' : tab

			return React.createElement('div', { className: 'dshua' },
				React.createElement('h2', null, t('admin.pageTitle')),
				React.createElement('div', { className: 'tabs', role: 'tablist' }, tabs.map(function (entry) { return tabButton(entry.id, entry.label) })),
				// 没有消息就不占位：两个 18px 的 min-height 空行加上 flex 间距，
				// 会在 Tab 与卡片之间凭空撑出约 50px 的白带。
				msg === '' ? null : React.createElement('div', { className: 'msg' }, msg),
				activeTab === 'users' ? usersTab() : accountTab(),
				err === '' ? null : React.createElement('div', { className: 'err' }, err),
				renderStepUp())

		}

		/** 统一把 RPC/异常转成可读文案。 */
		function errText(e: any): string {
			return String((e && (e.message || e.error || e.code)) || e)
		}

		// ============ 模型（按用户；v0.7.0） ============
		// 与出厂「模型」页**同名同区**（内容以 priority:-1 胜出），并把重复的导航行收敛为一个。
		// 排版：配置用**表格**呈现，功能按钮只保留**一组**——「查余额」遍历该用户全部配置。
		function UserModelsPage() {
			var st = React.useState({ loaded: false, unlocked: false, profiles: [] as any[], error: '', selected: '', busy: '' })
			var state = st[0], setState = st[1]
			var pw = React.useState(''); var password = pw[0], setPassword = pw[1]
			var fm = React.useState({ label: '', model: 'deepseek-chat', baseUrl: '', apiKey: '' })
			var form = fm[0], setForm = fm[1]
			var kt = React.useState({ busy: false, result: '' })
			var keyTest = kt[0], setKeyTest = kt[1]
			var bl = React.useState({} as Record<string, string>)
			var balances = bl[0], setBalances = bl[1]

			function refresh(pick?: string) {
				rpc('profileList', {}).then(function (j) {
					var list = (j.profiles || []) as any[]
					setState(function (prev: any) {
						var selected = pick !== undefined ? pick : prev.selected
						if (selected === '' && list.length > 0) selected = list[0].profileId
						return { loaded: true, unlocked: j.unlocked === true, profiles: list, error: '', selected: selected, busy: '' }
					})
				}).catch(function (e) {
					setState(function (prev: any) { return { ...prev, loaded: true, error: errText(e), busy: '' } })
				})
			}
			React.useEffect(function () { refresh() }, [])
			function act(method: string, body: Record<string, unknown>, pick?: string): void {
				setState(function (prev: any) { return { ...prev, busy: method } })
				rpc(method, body).then(function () { refresh(pick) }).catch(function (e) {
					setState(function (prev: any) { return { ...prev, error: errText(e), busy: '' } })
				})
			}
			// 单组按钮：一次遍历查询该用户全部配置的余额，逐行回填
			// 单组按钮：一次请求查询全部配置的余额（服务端在请求内顺序查询，整批只节流一次）
			function queryAllBalances(): void {
				setState(function (prev: any) { return { ...prev, busy: 'balance', error: '' } })
				rpc('balanceQueryAll', {}).then(function (j) {
					var results = j.results || {}
					var next: Record<string, string> = {}
					Object.keys(results).forEach(function (id) {
						var row = results[id] || {}
						next[id] = row.error !== undefined
							? (row.error === 'locked' ? t('common.needUnlock') : row.error === 'rate-limited' ? t('common.later') : row.error === 'no-profile' ? '未选择配置' : t('common.notAvailable'))
							: ((row.currency || 'CNY') + ' ' + String(row.total))
					})
					setBalances(next)
					setState(function (prev: any) { return { ...prev, busy: '' } })
				}).catch(function (e) {
					setState(function (prev: any) { return { ...prev, busy: '', error: errText(e) } })
				})
			}
			// 校验当前填写的 Key 是否连通（后端 profileTestKey：只回结论与余额数字，不回显 Key）
			function checkKeyValidity(): void {
				setKeyTest({ busy: true, result: '' })
				rpc('profileTestKey', { apiKey: form.apiKey, baseUrl: form.baseUrl }).then(function (j) {
					var b = j.balance || {}
					setKeyTest({ busy: false, result: '✔ 连通可用，余额 ' + (b.currency || 'CNY') + ' ' + String(b.total) })
				}).catch(function (e) {
					setKeyTest({ busy: false, result: '✘ ' + errText(e) })
				})
			}

			function selectedProfile(): any {
				return state.profiles.filter(function (p: any) { return String(p.profileId) === state.selected })[0]
			}

			var children: any[] = []
			children.push(React.createElement('h2', null, t('models.title')))
			children.push(React.createElement('div', { className: 'muted', style: { marginBottom: 10 } },
			t('models.intro')))
			if (state.error !== '') {
				children.push(React.createElement('div', { style: { color: 'var(--dsw-alias-label-error, #ff6b6b)', marginBottom: 8 } }, state.error))
			}

			// —— 单组功能按钮 ——
			var toolbar: any[] = []
			// 口令输入框独占一排（紧凑高度）；「解锁」按钮并入下方工具栏，与「查余额」等同排
			if (state.loaded && !state.unlocked) {
				children.push(React.createElement('div', { key: 'pw-row', className: 'fields' },
					React.createElement('div', { className: 'field compact' },
						React.createElement('label', null, t('models.passwordLabel')),
						React.createElement('input', {
							type: 'password', placeholder: t('models.passwordPlaceholder'), value: password,
							'aria-label': t('models.passwordLabel'),
							onChange: function (e: any) { setPassword(e.target.value) },
						}))))
				toolbar.push(React.createElement('button', {
					key: 'unlock',
					disabled: password === '',
					onClick: function () { act('profileUnlock', { password: password }); setPassword('') },
				}, t('common.unlock')))
			}
			toolbar.push(React.createElement('button', {
				key: 'balance', disabled: state.profiles.length === 0 || state.busy === 'balance',
				onClick: queryAllBalances,
			}, state.busy === 'balance' ? t('common.querying') : t('models.balanceAll')))
			toolbar.push(React.createElement('button', {
				key: 'default', disabled: selectedProfile() === undefined,
				onClick: function () { act('profileSetDefault', { profileId: state.selected }) },
			}, t('models.setDefault')))
			toolbar.push(React.createElement('button', {
				key: 'remove', disabled: selectedProfile() === undefined,
				onClick: function () { act('profileRemove', { profileId: state.selected }) },
			}, t('common.remove')))
			children.push(React.createElement('div', { key: 'toolbar', className: 'toolbar' }, toolbar))

			// —— 配置表格（不是一条条列 + 重复按钮）——
			var rows = state.profiles.map(function (p: any) {
				var id = String(p.profileId)
				return React.createElement('tr', {
					key: id, onClick: function () { setState(function (prev: any) { return { ...prev, selected: id } }) },
					style: { cursor: 'pointer', background: state.selected === id ? 'var(--dsw-alias-bg-layer-2, rgba(127,127,127,.12))' : undefined },
				},
					React.createElement('td', null, state.selected === id ? '●' : '○'),
					React.createElement('td', null, p.label || '未命名'),
					React.createElement('td', null, String(p.model || '—')),
					React.createElement('td', null, p.hint || '—'),
					React.createElement('td', null, p.isDefault ? '是' : ''),
					React.createElement('td', null, balances[id] !== undefined ? balances[id] : '—'))
			})
			children.push(React.createElement('table', { key: 'table' },
				React.createElement('thead', null, React.createElement('tr', null,
					React.createElement('th', null, ''),
					React.createElement('th', null, t('models.colName')),
					React.createElement('th', null, t('models.colModel')),
					React.createElement('th', null, 'API Key'),
					React.createElement('th', null, t('models.colDefault')),
					React.createElement('th', null, t('models.colBalance')))),
				React.createElement('tbody', null, rows.length === 0
					? React.createElement('tr', null, React.createElement('td', { colSpan: 6, className: 'muted' }, '还没有配置。未配置时模型调用会被拒绝——不会回退到部署级配置。'))
					: rows)))

			// —— 新增配置（放在表格下方，占满一行便于填写）——
			children.push(React.createElement('div', { key: 'add-title', style: { fontWeight: 600, margin: '14px 0 6px' } }, t('models.addTitle')))
			// 字段用 label + 输入框（与「用户管理」一致：12px 标题在左上角，纵向间距 ≥10px）
			children.push(React.createElement('div', { key: 'add', className: 'fields' },
				React.createElement('div', { className: 'field' },
					React.createElement('label', null, t('models.colName')),
					React.createElement('input', { placeholder: '例如：我的 DeepSeek', value: form.label, onChange: function (e: any) { setForm({ ...form, label: e.target.value }) } })),
				React.createElement('div', { className: 'field' },
					React.createElement('label', null, t('models.fieldModel')),
					React.createElement('input', { placeholder: 'deepseek-chat', value: form.model, onChange: function (e: any) { setForm({ ...form, model: e.target.value }) } })),
				React.createElement('div', { className: 'field' },
					React.createElement('label', null, 'baseURL（留空用官方地址）'),
					React.createElement('input', { placeholder: 'https://api.deepseek.com', value: form.baseUrl, onChange: function (e: any) { setForm({ ...form, baseUrl: e.target.value }) } })),
				React.createElement('div', { className: 'field' },
					React.createElement('label', null, 'API Key'),
					React.createElement('input', { type: 'password', placeholder: 'sk-…', value: form.apiKey, onChange: function (e: any) { setForm({ ...form, apiKey: e.target.value }) } })),
				React.createElement('div', { className: 'actions', style: { margin: '0 0 10px' } },
					React.createElement('button', {
						disabled: form.apiKey === '' || keyTest.busy,
						onClick: checkKeyValidity,
					}, keyTest.busy ? t('common.checking') : t('common.checkKey')),
					React.createElement('button', {
						disabled: form.model === '' || form.apiKey === '',
						onClick: function () {
							act('profileCreate', { label: form.label, provider: 'deepseek', model: form.model, baseUrl: form.baseUrl, apiKey: form.apiKey })
							setForm({ label: '', model: 'deepseek-chat', baseUrl: '', apiKey: '' })
						},
					}, t('common.add')))))
			if (keyTest.result !== '') {
				children.push(React.createElement('div', { key: 'keytest', className: 'pw-hint' }, keyTest.result))
			}
			return React.createElement('div', { className: 'dshua' }, React.createElement('div', { className: 'card' }, children))
		}

		// ============ 设置导航去重（v0.7.0） ============
		// 我们的「模型」页与出厂「模型」页同名同区：内容由 priority:-1 决定（我们的胜出），
		// 但设置导航会把两行都列出来——这里把重复行收敛掉，只保留一行（点哪一行都是同一个内容）。
		function dedupeSettingsNav(key: string): void {
			if (typeof document === "undefined" || typeof MutationObserver === "undefined") return
			// 语言切换后导航标签文本会变，因此两种语言的写法都要认（否则重复行会重新冒出来）。
			var labels = [message('zh', key as never), message('en', key as never)]
			var converge = function (): void {
				var navs = document.querySelectorAll("[role=dialog] nav")
				for (var i = 0; i < navs.length; i++) {
					var buttons = navs[i].querySelectorAll("button, [role=button]")
					var kept = 0
					for (var j = 0; j < buttons.length; j++) {
						var element = buttons[j] as HTMLElement
						if (labels.indexOf((element.textContent || "").trim()) === -1) continue
						kept += 1
						if (kept > 1) {
							element.style.display = "none"
							element.setAttribute("data-dshua-dedup", "1")
						}
					}
				}
			}
			converge()
			new MutationObserver(converge).observe(document.body, { childList: true, subtree: true })
		}

		// ============ 插件管理器：普通用户只读呈现（v0.7.0） ============
		// 服务端已对 pluginManager 的安装/卸载/启停与 pluginRegistryProbe 一律 403（安全边界在此）；
		// 这一层只解决"点了才发现被拒"的体验：把出厂插件管理器里的**动作按钮**标记为不可用并给出说明。
		// 关键约束：只作用于**非 `.dshua` 区域**——我们自己注入的面板里也有「删除/添加」等同名按钮，
		// 绝不能误伤（这也是为什么按文本匹配的同时必须排除插件自己的 DOM）。
		var PLUGIN_MANAGER_ACTIONS = ['安装', '卸载', '启用', '停用', '禁用', '更新', '升级', '重载',
			'Install', 'Uninstall', 'Enable', 'Disable', 'Update', 'Reload']
		function enforcePluginManagerReadOnly(): void {
			if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return
			var mark = function (): void {
				var nodes = document.querySelectorAll('button, [role=button]')
				for (var i = 0; i < nodes.length; i++) {
					var element = nodes[i] as HTMLElement
					if (element.closest('.dshua') !== null) continue
					if (element.dataset.dshuaReadonly === '1') continue
					var label = (element.textContent || '').trim()
					if (PLUGIN_MANAGER_ACTIONS.indexOf(label) === -1) continue
					element.dataset.dshuaReadonly = '1'
					element.setAttribute('disabled', 'disabled')
					element.setAttribute('aria-disabled', 'true')
					element.setAttribute('title', '仅部署者可以安装、卸载或启停插件（服务端会拒绝该操作）')
					element.style.opacity = '0.5'
					element.style.pointerEvents = 'none'
				}
			}
			mark()
			// 出厂插件管理器是异步渲染的，观察增量节点；有界（同一节点只处理一次）。
			new MutationObserver(mark).observe(document.body, { childList: true, subtree: true })
		}

		// ============ 登录后 TOTP 提醒弹窗（未绑定且未永久忽略时；同一会话只弹一次） ============
		function showTotpReminder() {
			if (typeof document === "undefined") return
			if (document.getElementById("dshua-totp-reminder") !== null) return
			// 会话内已提醒过（刷新页面不再弹）；登出时会清除，下次登录可再提醒
			try { if (sessionStorage.getItem('dshua-totp-reminded') === '1') return } catch (e) { /* ignore */ }
			var overlay = document.createElement("div")
			overlay.id = "dshua-totp-reminder"
			overlay.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;z-index:2147483000"
			var card = document.createElement("div")
			card.style.cssText = "width:420px;max-width:calc(100vw - 40px);background:var(--dsw-alias-bg-layer-2,#171a21);border:1px solid var(--dsw-alias-border-l2,#2a2f3a);border-radius:12px;padding:24px;color:var(--dsw-alias-label-primary,#e6e6e6);font-family:system-ui,sans-serif;font-size:14px;box-shadow:0 12px 40px rgba(0,0,0,.45)"
			var title = document.createElement("div")
			title.textContent = "建议开启两步验证"
			title.style.cssText = "font-size:16px;font-weight:700;margin-bottom:10px"
			var body = document.createElement("div")
			body.textContent = "为增强账号安全，建议在【设置】→【用户管理】中添加登录因子：TOTP 动态码令牌（Google Authenticator / Microsoft Authenticator 等）或通行密钥（指纹 / 面容 / 设备 PIN）。也可以永久忽略此提醒。"
			body.style.cssText = "color:var(--dsw-alias-label-secondary,#aab2c3);line-height:22px;margin-bottom:18px"
			var row = document.createElement("div")
			row.style.cssText = "display:flex;gap:10px;justify-content:flex-end"
			function close() { try { overlay.remove() } catch (e) { if (overlay.parentNode) overlay.parentNode.removeChild(overlay) } }
			var later = document.createElement("button")
			later.textContent = "稍后再说"
			later.style.cssText = "padding:8px 14px;border-radius:7px;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-primary);cursor:pointer;font:inherit"
			later.addEventListener("click", close)
			var ignore = document.createElement("button")
			ignore.textContent = "永久忽略"
			ignore.style.cssText = "padding:8px 14px;border-radius:7px;border:0;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);cursor:pointer;font:inherit"
			ignore.addEventListener("click", function () {
				rpc('totpIgnore', { ignore: true }).catch(function () {})
				close()
			})
			row.appendChild(later)
			row.appendChild(ignore)
			card.appendChild(title)
			card.appendChild(body)
			card.appendChild(row)
			overlay.appendChild(card)
			document.body.appendChild(overlay)
			try { sessionStorage.setItem('dshua-totp-reminded', '1') } catch (e) { /* ignore */ }
		}

		// ============ 插件入口 ============
		exports.name = 'auth'
		// slots 服务在 0.1.1-rc.2 由 @deepseek-ai/dsh-client-runtime 提供，0.1.5 起改由
		// @deepseek-ai/dsh-client-ui-renderer 提供；同时 0.1.5 让客户端到达顺序变成显式
		// 依赖（dsh.client.inject 不再只是信息性元数据）。不声明 inject 时本行可能先于
		// 该服务到达 —— 旧实现此时静默 return，表现为设置面板里「用户管理」整个消失。
		import { dictionaries, message, normalizeLocale, translatePhrase } from './i18n.js'

		// ============ i18n（与 DSH 的 locale 服务联动） ============
		// DSH 客户端提供 `ctx.locale`：register 注册词典、bind 取 t、getSnapshot().active 得到当前语言；
		// 切换语言时 DSH 广播 `locale/change`，我们据此重渲染（下面这套极简订阅）。
		var localeTick: Array<() => void> = []
		function onLocaleChange(listener: () => void): () => void {
			localeTick.push(listener)
			return function () { localeTick = localeTick.filter(function (item) { return item !== listener }) }
		}
		function notifyLocaleChange(): void { localeTick.slice().forEach(function (listener) { listener() }) }
		/** t：优先用 DSH 绑定（含回退链与插值），未接上时用内置词典。 */
		var t: (key: string, params?: Record<string, unknown>) => string = function (key, params) {
			return message(normalizeLocale(typeof document !== 'undefined' ? document.documentElement.lang : 'zh'), key as never, params)
		}
		function useLocaleTick(): void {
			var state = React.useState(0)
			React.useEffect(function () {
				return onLocaleChange(function () { state[1](function (n: number) { return n + 1 }) })
			}, [])
		}

		// ===== 短语级本地化：在**我们自己的 DOM** 上按词典替换，覆盖尚未逐点 t() 的文案 =====
		// 全插件有 300+ 处中文，逐点 t() 既慢又易漏；这里对可见文本节点与
		// placeholder/aria-label/title 做子串替换，并**记住原文**以便切回中文（双向、可还原）。
		var activeLocale: 'zh' | 'en' = 'zh'
		var localeRef: LocaleService | undefined
		var TRANSLATED_ATTRS = ['placeholder', 'aria-label', 'title']
		var textOriginals = new WeakMap<Text, string>()
		var textLastApplied = new WeakMap<Text, string>()
		var attrOriginals = new WeakMap<Element, Record<string, string>>()
		var attrLastApplied = new WeakMap<Element, Record<string, string>>()

		function translateInside(root: Node): void {
			if (typeof document === 'undefined' || typeof NodeFilter === 'undefined') return
			var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
			var node = walker.nextNode() as Text | null
			while (node !== null) {
				var current = node.nodeValue ?? ''
				var original = textOriginals.get(node)
				var lastApplied = textLastApplied.get(node)
				// React may update an existing Text node. Only our own last value is safe to reuse as a baseline.
				if (original === undefined || (lastApplied !== undefined && current !== lastApplied)) {
					original = current
					textOriginals.set(node, original)
				}
				var next = activeLocale === 'en' ? translatePhrase('en', original) : original
				if (current !== next) node.nodeValue = next
				textLastApplied.set(node, next)
				node = walker.nextNode() as Text | null
			}
			var element = root as Element
			if (typeof element.querySelectorAll !== 'function') return
			var fields = element.querySelectorAll('[placeholder],[aria-label],[title]')
			for (var i = 0; i < fields.length; i++) {
				var field = fields[i] as HTMLElement
				var store = attrOriginals.get(field) ?? {}
				var written = attrLastApplied.get(field) ?? {}
				for (var j = 0; j < TRANSLATED_ATTRS.length; j++) {
					var name = TRANSLATED_ATTRS[j]
					if (typeof field.getAttribute !== 'function' || !field.hasAttribute(name)) continue
					var currentAttr = field.getAttribute(name) ?? ''
					if (store[name] === undefined || (written[name] !== undefined && currentAttr !== written[name])) {
						store[name] = currentAttr
					}
					var value = activeLocale === 'en' ? translatePhrase('en', store[name]) : store[name]
					if (currentAttr !== value) field.setAttribute(name, value)
					written[name] = value
				}
				attrOriginals.set(field, store)
				attrLastApplied.set(field, written)
			}
		}

		/** 只处理插件自己的区域；宿主对话框会动态更新，不应被插件观察器改写。 */
		function translateOurDom(): void {
			if (typeof document === 'undefined') return
			// 即时重新探测：DSH 的 locale 同步可能晚于本插件的 apply，缓存会被一次早到的 zh 覆盖。
			try { activeLocale = detectLocale() } catch (error) { /* 保持上一次的值 */ }
			var roots = document.querySelectorAll('.dshua')
			for (var i = 0; i < roots.length; i++) translateInside(roots[i])
		}

		function installLocaleObserver(): void {
			if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return
			// apply 阶段 document.body 往往还不存在，直接 observe 会静默失败（表现就是"面板里的中文没被替换"）。
			// 等待 body 就绪，并在挂上后立刻跑一次；此后的渲染由观察器覆盖。
			var attach = function (): void {
				if (document.body === null || document.body === undefined) { setTimeout(attach, 200); return }
				new MutationObserver(function () { translateOurDom() })
					.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: TRANSLATED_ATTRS })
				translateOurDom()
			}
			attach()
		}

		/**
		 * 探测当前语言。以 **DSH 绑定的 t()** 为准——它由宿主 locale 服务驱动，一定反映真实语言；
		 * 快照读取与 documentElement.lang 仅作兜底，且全程容错（任何一环抛错都不能让整套替换失效）。
		 */
		function detectLocale(): 'zh' | 'en' {
			try {
				if (t('models.title') === message('en', 'models.title')) return 'en'
				if (t('models.title') === message('zh', 'models.title')) return 'zh'
			} catch (error) { /* 落到下面的兜底 */ }
			try {
				var snapshot = localeRef?.getSnapshot?.()
				var active = snapshot === undefined || snapshot === null ? '' : String(snapshot.active ?? '')
				if (active !== '') return normalizeLocale(active)
			} catch (error) { /* ignore */ }
			try {
				var tag = typeof document !== 'undefined' ? document.documentElement.lang : ''
				if (tag !== '') return normalizeLocale(tag)
			} catch (error) { /* ignore */ }
			return 'zh'
		}

		/** 读取当前语言并立即应用（切换语言时由 locale/change 再调一次）。 */
		function refreshLocale(): void {
			try {
				activeLocale = detectLocale()
				translateOurDom()
			} catch (error) {
				// 本地化失败绝不能影响插件其余功能
			}
		}

		exports.inject = ['slots']
		exports.apply = function apply(ctx: PluginContext) {
			// 与 DSH 的 locale 服务联动：注册我们的词典并用它的 t（含 en 回退链与 {name} 插值）。
			// 宿主没有该服务时保持内置词典，插件照常工作。
			const service = ctx.get('locale') as LocaleService | undefined
			localeRef = service
			// ⚠ 必须以方法调用形式使用：宿主 locale 服务是类实例，词典表在 `this.dicts` 上，
			// 摘出来裸调会丢 receiver（0.2.3-alpha.3 实测抛 reading 'dicts'，整个插件 activation 失败）。
			// `ctx.effect` 同理按方法调用，少一个 receiver 就少一次可回收的生命周期。
			if (service !== undefined && typeof service.register === 'function'
				&& typeof service.bind === 'function' && typeof ctx.effect === 'function') {
				// 接入失败不能拖垮整个客户端插件：热重载后未先 dispose 就再次 apply 时，宿主的
				// `register` 会以「同命名空间同语言已占用」抛错；这时退回内置词典，面板其余功能照常。
				try {
					// 词典注册挂在 effect 上（随插件卸载一起回收）。effect 的回调是新作用域，
					// 属性收窄不会带入，所以这里重新确认 `register` 存在；两处都必须是方法调用。
					ctx.effect(function () {
						if (typeof service.register !== 'function') return function () { }
						return service.register('auth', dictionaries())
					})
					t = service.bind('auth')
				} catch (error) {
					console.warn('[auth] 宿主 locale 接入失败，已回退内置词典: '
						+ String(error instanceof Error ? error.message : error))
				}
			}
			// 先应用一次（首帧即按当前语言渲染），并在 DSH 广播切换时重应用 + 让页面重渲染。
			refreshLocale()
			installLocaleObserver()
			if (typeof ctx.on === 'function') {
				ctx.on('locale/change', function () { refreshLocale(); notifyLocaleChange() })
			}
			injectAuthCss()
			mountSettings(ctx, 0)
		}
		// 即便宿主未按 inject 排序，也以有界重试等待服务就绪；始终取不到则明确报错，
		// 不再静默不渲染（静默会让"菜单缺失"变成无法定位的故障）。
		function mountSettings(ctx: PluginContext, attempt: number) {
			var slots = ctx.get('slots')
			if (slots === undefined) {
				if (attempt < 40) { setTimeout(function () { mountSettings(ctx, attempt + 1) }, 250); return }
				console.error('[auth] slots 服务不可用：设置面板「用户管理」未能注册')
				return
			}
			slots.inject('settings.section', function () {
				return slots!.register(
					{ name: 'settings.section', id: 'auth-users', order: 30, label: function () { return '用户管理' } },
					function () { return React.createElement(AuthUsersPage) },
				)
			})
			// 普通用户：模型页改为**自己的**模型与 Key 面板（v0.7.0；不再隐藏出厂导航行）
			rpc('me', {}).then(function (j: RpcResult) {
				if (j.me !== undefined && j.me.role !== 'admin') {
					slots!.inject('settings.section', function () {
						return slots!.register(
							{ name: 'settings.section', id: 'models', order: 10, priority: -1, label: function () { return t('models.title') } },
							function () { return React.createElement(UserModelsPage) },
						)
					})
					dedupeSettingsNav('models.title')
				}
				// 普通用户：插件管理器只读呈现（服务端同样拒绝安装/卸载/启停）
				if (j.me !== undefined && j.me.role !== 'admin') {
					enforcePluginManagerReadOnly()
				}
				// 登录后：既没有 TOTP 也没有通行密钥且未永久忽略 → 弹窗提醒（管理员同样提醒）
				if (j.me !== undefined && j.me.totpEnabled !== true && (j.me.passkeyCount || 0) === 0 && j.me.totpIgnore !== true) {
					setTimeout(showTotpReminder, 600)
				}
			}).catch(function (e: CodedError) {
				// 401 已由 rpc 引导回登录页；其余错误保持原页面（服务端仍会拦截写入）
			})
		}
