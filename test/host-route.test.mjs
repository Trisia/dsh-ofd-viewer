/**
 * 字体路由注册 lifecycle 测试：路由必须随插件 fiber 注销，插件重载后能再次注册；
 * 旧版本残留在根上下文上的同前缀路由应被复用，不能因此让插件激活失败。
 * 运行：pnpm build 之后执行 `node --test test/*.test.mjs`
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

/** 字体路由前缀，与 src/host/index.ts 保持一致。 */
const PREFIX = '/ofd-viewer-plugin/fonts'

/**
 * 构造只实现 register 的 webServer 服务桩，重复注册同一路径时抛出与宿主一致的错误。
 *
 * @returns 路由表与 register 实现
 */
function createWebServerStub() {
  /** 已注册路由：路径 → 路由 */
  const routes = new Map()
  return {
    routes,
    /**
     * 注册路由。
     *
     * @param route 路由描述
     * @returns 撤销注册的函数
     */
    register(route) {
      if (routes.has(route.path)) throw new Error(`webserver: duplicate ${route.kind} route "${route.path}"`)
      routes.set(route.path, route)
      return () => {
        routes.delete(route.path)
      }
    },
  }
}

/**
 * 用桩服务拉起一个 Cordis 上下文。
 *
 * @returns 上下文与 webServer 桩
 */
async function createContext() {
  const cordis = await import('@deepseek-ai/cordis')
  const ctx = new cordis.Context()
  const webServer = createWebServerStub()
  ctx.provide('webServer', webServer)
  ctx.provide('tools', { register() {} })
  ctx.provide('fs', {})
  ctx.provide('workingDirectory', {})
  ctx.provide('clientModules', {})
  return { ctx, webServer }
}

test('字体路由随插件卸载注销，重载后重新注册', async () => {
  const { ctx, webServer } = await createContext()
  const plugin = await import('../lib/host/index.js')
  const fiber = ctx.plugin(plugin)
  await fiber
  assert.ok(webServer.routes.has(PREFIX), '激活后应注册字体路由')
  assert.equal(webServer.routes.get(PREFIX).auth, 'anonymous', '字体静态资源应声明匿名访问')

  await fiber.dispose()
  assert.ok(!webServer.routes.has(PREFIX), '插件卸载后应注销字体路由')

  const again = ctx.plugin(plugin)
  await again
  assert.ok(webServer.routes.has(PREFIX), '重载后应能再次注册字体路由')

  await again.dispose()
  await ctx.fiber.dispose()
})

test('已有同前缀路由时复用既有路由并继续激活', async () => {
  const { ctx, webServer } = await createContext()
  /** 旧版本残留在根上下文上的路由 */
  const stale = { kind: 'prefix', path: PREFIX, handler() {} }
  webServer.register(stale)

  const plugin = await import('../lib/host/index.js')
  const fiber = ctx.plugin(plugin)
  await fiber
  assert.equal(webServer.routes.get(PREFIX), stale, '应复用既有路由而不是替换或报错')

  await fiber.dispose()
  assert.equal(webServer.routes.get(PREFIX), stale, '插件卸载不应撤销不属于自己的路由')
  await ctx.fiber.dispose()
})
