/**
 * 浏览器模块表的登记面：只声明本插件浏览器半区用到的那一点。
 *
 * 出处是宿主自己的实现与契约（`packages/client/modules/src/client/manifest.ts` 的 row 登记、
 * `packages/client/modules/src/client/system.ts:382,587` 那句 "loaded without registering …
 * via __ModuleLoader__.load"），不是本仓库自造的形状。工厂参数里的 `require` 由模块表给，
 * 所以 `react` 与宿主通用组件包都从它取，不 inline 第二份。
 */
interface ClientModuleManifest {
  /** 浏览器模块表里的 row id，等于包名。 */
  id: string
  /** 分片文件名；本插件的产物只有一个入口文件，不给这一项。 */
  chunk?: string
  /** 工厂：拿到模块表的 `require`，返回宿主插件行要的形状。 */
  factory: (require: (specifier: string) => unknown) => ClientPluginModule
}

/** 工厂返回的客户端插件模块（宿主 cordis-client-runner 读的两项）。 */
interface ClientPluginModule {
  /** 要用别的客户端包提供的服务，就得把这些服务键声明出来。 */
  inject?: readonly string[]
  apply(ctx: import('@deepseek-ai/cordis').Context): void | Promise<void>
}

interface Window {
  /** 模块表的登记入口；facade 没装起来时（非 web 载体）本插件的产物也不会被加载。 */
  readonly __ModuleLoader__?: {
    load(module: ClientModuleManifest): void
  }
}
