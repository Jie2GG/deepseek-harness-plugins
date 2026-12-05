/**
 * 浏览器模块表的局部声明：插件的浏览器半区通过这个入口注册进宿主页面。
 * 形状核对宿主 `window.__ModuleLoader__.load({ id, factory })`（见 packages/subsystems/client-modules.md）。
 */
interface SessionModuleLoaderEntry {
  readonly id: string
  factory(require: (specifier: string) => unknown): unknown
}

interface SessionModuleLoaderTable {
  load(entry: SessionModuleLoaderEntry): void
}

declare global {
  interface Window {
    __ModuleLoader__: SessionModuleLoaderTable
  }
}

export {}
