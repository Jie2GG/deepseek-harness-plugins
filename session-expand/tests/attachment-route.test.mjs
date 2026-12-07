/**
 * 宿主半区那条「把已入库文件的字节流回浏览器」的只读路由（src/attachment-route.ts）。
 *
 * 这条路由只为一个目的存在：界面点「编辑」时要让这条提问自带的文件像初次发送那样
 * 长在 DSH 发送框的附件栏里，而宿主只给了图片公开的取字节接口。所以它的边界必须钉死：
 * 只认 GET、只有本人、参数不合规就不惊动存储、读不出来的引用不返回假字节。
 * 这里不起真宿主：假响应对象记下状态码 / 头 / 写出的字节，假存储记下它收到什么引用。
 *
 * 跑法：`pnpm test`（先 build 再 node --test）。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ATTACHMENT_ROUTE_PATH, attachmentHandler } from '../lib/attachment-route.js'

const DIGEST = 'a'.repeat(64)
const ID = `sha256:${DIGEST}`

/** 一条假响应：只记下路由做了什么响应，够断言，不碰真的 socket。 */
function fakeResponse() {
  const chunks = []
  return {
    statusCode: 0,
    headersSent: false,
    headers: {},
    chunks,
    body: '',
    ended: false,
    destroyed: false,
    setHeader(name, value) {
      this.headers[name] = value
    },
    write(chunk) {
      this.headersSent = true
      chunks.push(chunk)
      return true
    },
    end(chunk) {
      if (chunk !== undefined) chunks.push(chunk)
      this.ended = true
      this.body = chunks.map((item) => String(item)).join('')
    },
    destroy() {
      this.destroyed = true
    },
  }
}

/** 假存储：记下它被要求读哪一份引用，按脚本产出分块或直接抛。 */
function fakeStore(chunksOrError) {
  const asked = []
  return {
    asked,
    readFileStream(ref, signal) {
      asked.push({ ref, signal })
      if (chunksOrError instanceof Error) {
        return {
          async *[Symbol.asyncIterator]() {
            throw chunksOrError
          },
        }
      }
      return {
        async *[Symbol.asyncIterator]() {
          for (const chunk of chunksOrError) {
            yield chunk
          }
        },
      }
    },
  }
}

const owner = () => ({ principal: { kind: 'owner' }, signal: new AbortController().signal })
const path = (query) => `${ATTACHMENT_ROUTE_PATH}?${query}`
const good = (name) => `id=${encodeURIComponent(ID)}&name=${encodeURIComponent(name)}&bytes=3`
const bytesOf = (res) => new Uint8Array(res.chunks.reduce((sum, chunk) => sum.concat(Array.from(chunk)), []))

test('路由登记用的路径是插件命名空间下的一条，不跟宿主的路由抢', () => {
  assert.equal(ATTACHMENT_ROUTE_PATH, '/session-expand/attachment')
})

test('只认 GET：别的方法一律 405 并带上 Allow，不去读存储', async () => {
  const store = fakeStore([new Uint8Array([1])])
  const handler = attachmentHandler({ attachments: store })
  for (const method of ['POST', 'PUT', 'DELETE', 'HEAD']) {
    const res = fakeResponse()
    await handler({ method, url: path(good('说明.pdf')) }, res, owner())
    assert.equal(res.statusCode, 405, `${method} 不该被当成一次读取`)
    assert.equal(res.headers.allow, 'GET')
  }
  assert.deepEqual(store.asked, [], '方法不对就别惊动存储')
})

test('不是本人的连接读不到附件：403，不去读存储', async () => {
  const store = fakeStore([new Uint8Array([1])])
  const handler = attachmentHandler({ attachments: store })
  for (const peer of [undefined, { principal: { kind: 'guest' } }, { principal: {} }]) {
    const res = fakeResponse()
    await handler({ method: 'GET', url: path(good('note.txt')) }, res, peer)
    assert.equal(res.statusCode, 403, '要把这条路由只开给本人')
    assert.ok(res.body.includes('forbidden'), `要给出可判读的原因，实际：${res.body}`)
  }
  assert.deepEqual(store.asked, [])
})

test('参数缺一、形状不对、名字脏、字节数离谱：一律 400 且说明原因，不猜也不去读存储', async () => {
  const store = fakeStore([new Uint8Array([1, 2, 3])])
  const handler = attachmentHandler({ attachments: store })
  const bad = [
    ['', '一个参数都没有'],
    [`name=note.txt&bytes=3`, '少了 id'],
    [`id=${encodeURIComponent(ID)}&bytes=3`, '少了 name'],
    [`id=${encodeURIComponent(ID)}&name=note.txt`, '少了 bytes'],
    [`id=att-1&name=note.txt&bytes=3`, 'id 不是内容寻址的形状'],
    [`id=${encodeURIComponent(`sha256:${'z'.repeat(64)}`)}&name=note.txt&bytes=3`, 'id 里不是十六进制'],
    [`id=${encodeURIComponent(ID)}&name=${encodeURIComponent('a/b.txt')}&bytes=3`, '名字带斜杠就不是宿主的叶子名'],
    [`id=${encodeURIComponent(ID)}&name=${encodeURIComponent('..')}&bytes=3`, '名字不能是上下跳的目录'],
    [`id=${encodeURIComponent(ID)}&name=${encodeURIComponent('x'.repeat(400))}&bytes=3`, '名字长得没边'],
    [`id=${encodeURIComponent(ID)}&name=${encodeURIComponent(`坏${String.fromCharCode(0)}名`)}&bytes=3`, '名字带控制字符'],
    [`id=${encodeURIComponent(ID)}&name=note.txt&bytes=1.5`, '字节数不是整数'],
    [`id=${encodeURIComponent(ID)}&name=note.txt&bytes=-3`, '字节数是负的'],
    [`id=${encodeURIComponent(ID)}&name=note.txt&bytes=abc`, '字节数不是数'],
    [`id=${encodeURIComponent(ID)}&name=note.txt&bytes=${'9'.repeat(20)}`, '字节数超出安全整数'],
  ]
  for (const [query, label] of bad) {
    const res = fakeResponse()
    await handler({ method: 'GET', url: path(query) }, res, owner())
    assert.equal(res.statusCode, 400, `${label}：该当场拒掉`)
    assert.ok(res.body.includes('attachment-query-invalid'), `${label}：要给可判读的错误码，实际：${res.body}`)
    assert.ok(res.body.length > 40, `${label}：原因要写成人话，实际：${res.body}`)
  }
  assert.deepEqual(store.asked, [], '一条都没该去读的')
})

test('查询串过长直接按无效处理，不拿它去拼引用', async () => {
  const store = fakeStore([new Uint8Array([1])])
  const handler = attachmentHandler({ attachments: store })
  const res = fakeResponse()
  await handler({ method: 'GET', url: path(`${good('note.txt')}&junk=${'y'.repeat(5000)}`) }, res, owner())
  assert.equal(res.statusCode, 400)
  assert.deepEqual(store.asked, [])
})

test('正常读一份文件：把引用原样交回宿主存储，按块写出，头里报准字节数', async () => {
  const store = fakeStore([new Uint8Array([1, 2]), new Uint8Array([3])])
  const handler = attachmentHandler({ attachments: store })
  const res = fakeResponse()
  const peer = owner()
  await handler({ method: 'GET', url: path(good('说明.pdf')) }, res, peer)
  assert.equal(res.statusCode, 200)
  assert.equal(res.headers['content-type'], 'application/octet-stream')
  assert.equal(res.headers['content-length'], '3', '字节数照 durable 引用报，浏览器那边好核对')
  assert.match(String(res.headers['cache-control']), /immutable/u, '内容寻址的对象可以长期缓存')
  assert.deepEqual(Array.from(bytesOf(res)), [1, 2, 3], '分块要按顺序拼回原样')
  assert.equal(store.asked.length, 1)
  assert.deepEqual(store.asked[0].ref, { attachmentId: ID, name: '说明.pdf', bytes: 3 },
    '名字要照 durable 引用原样给回去：宿主按它定位那份只读硬链接，改一个字都读不出')
  assert.equal(store.asked[0].signal, peer.signal, '要把这条连接的取消信号交给存储')
})

test('零字节的文件也算读成：200、content-length 0、不写任何字节', async () => {
  const store = fakeStore([])
  const handler = attachmentHandler({ attachments: store })
  const res = fakeResponse()
  await handler({ method: 'GET', url: path(`id=${encodeURIComponent(ID)}&name=empty.bin&bytes=0`) }, res, owner())
  assert.equal(res.statusCode, 200)
  assert.equal(res.headers['content-length'], '0')
  assert.deepEqual(res.chunks, [])
  assert.equal(res.ended, true)
})

test('引用读不出来（摘要或名字对不上）：第一块都没拿到时就改口成 500', async () => {
  const store = fakeStore(new Error('File attachment reference is invalid.'))
  const handler = attachmentHandler({ attachments: store })
  const res = fakeResponse()
  await handler({ method: 'GET', url: path(good('note.txt')) }, res, owner())
  assert.equal(res.statusCode, 500)
  assert.ok(res.body.includes('attachment_read_failed'), `要给可判读的错误码，实际：${res.body}`)
  assert.equal(res.headersSent, false, '没写出字节之前不该先落响应头')
})

test('读一半才失败：已经开流了就断掉这条响应，不再补 JSON', async () => {
  const chunks = [new Uint8Array([1])]
  let seen = 0
  const store = {
    asked: [],
    readFileStream() {
      return {
        async *[Symbol.asyncIterator]() {
          for (const chunk of chunks) {
            seen += 1
            yield chunk
          }
          throw new Error('digest mismatch')
        },
      }
    },
  }
  const handler = attachmentHandler({ attachments: store })
  const res = fakeResponse()
  await handler({ method: 'GET', url: path(good('note.txt')) }, res, owner())
  assert.equal(seen, 1, '至少写出了一块')
  assert.equal(res.headersSent, true, '响应头已经发出去了')
  assert.equal(res.destroyed, true, '这时只能断掉这条响应：浏览器按这次 fetch 失败处理')
  assert.equal(res.body.includes('digest mismatch'), false, '不能再往已开流的响应里塞 JSON')
})

test('客户端中途取消：断掉响应，不报 500', async () => {
  const controller = new AbortController()
  controller.abort()
  const store = {
    asked: [],
    readFileStream() {
      return {
        async *[Symbol.asyncIterator]() {
          throw Object.assign(new Error('aborted'), { name: 'AbortError' })
        },
      }
    },
  }
  const handler = attachmentHandler({ attachments: store })
  const res = fakeResponse()
  await handler(
    { method: 'GET', url: path(good('note.txt')) },
    res,
    { principal: { kind: 'owner' }, signal: controller.signal },
  )
  assert.equal(res.statusCode !== 500, true, '客户端自己走了，不该记在宿主头上')
  assert.equal(res.destroyed, true)
})
