import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { PassThrough } from 'node:stream'
import type { OrcaWorkerApi } from 'orca/worker'
import { Pipe } from '../src/worker/pipe'
import type { Send } from '../src/worker/pipe'
import { Frames, MAX_FRAME } from '../src/worker/frames'
import { findBrowser, profileDir } from '../src/worker/browser'
import { Session } from '../src/worker/session'
import { networkMessage } from '../src/worker/page'
import type { Frame, Input, Viewport } from '../src/protocol'

const view: Viewport = { w: 400, h: 720, dpr: 1.25, scheme: 'dark' }
const sample: Input = { t: 'text', text: '测试输入 🌊' }

test('CDP 管道处理跨块 UTF-8、粘连包、乱序返回和断开', async () => {
  const rx = new PassThrough()
  const tx = new PassThrough()
  const pipe = new Pipe(tx, rx)
  const result = pipe.send('Page.one', { foo: '本机' }, 'page')
  const another = pipe.send('Page.two')
  const events: string[] = []
  pipe.onEvent = e => events.push(e.params.title)
  const payload = Buffer.from('{"method":"event","params":{"title":"中文"}}\0{"id":2,"result":{"value":2}}\0{"id":1,"result":{"value":1}}\0')
  const mid = payload.indexOf('中') + 1
  rx.write(payload.subarray(0, mid))
  rx.write(payload.subarray(mid))
  assert.deepEqual(await another, { value: 2 })
  assert.deepEqual(await result, { value: 1 })
  assert.deepEqual(events, ['中文'])
  const fail = pipe.send('Input.insertText')
  rx.write('{"id":3,"error":{"message":"private text"}}\0')
  await assert.rejects(fail, e => !String(e).includes('private text'))
  await assert.rejects(pipe.send('Page.wait', {}, undefined, 5), /超时/)
  const pending = pipe.send('Page.pending')
  pipe.close()
  await assert.rejects(pending, /断开/)
  await assert.rejects(pipe.send('Page.closed'), /关闭/)
})

test('浏览器路径无效时不启动其他程序，网络报错不包含原始路径', () => {
  assert.throws(() => findBrowser('..\\browser.exe'), /路径无效/)
  assert.match(profileDir().replaceAll('\\', '/'), /OrcaX\/browser-profile$/)
  assert.match(networkMessage('net::ERR_CONNECTION_RESET'), /ERR_CONNECTION_RESET/)
  assert.doesNotMatch(networkMessage('https://x.com/?token=secret'), /secret/)
})

function frames(send: (method: string, params?: object) => Promise<unknown>) {
  const posted: Frame[] = []
  let faults = 0
  const pump = new Frames(send as Send, f => posted.push(f), () => { faults++ })
  Object.assign(pump, { running: true, layout: view, epoch: 72 })
  return { posted, pump, faults: () => faults }
}

test('图片太大时自适应缩图，保持滚动偏移、布局和点击坐标', async () => {
  const { posted, pump } = frames(async (method, params) => {
    if (method === 'Page.getLayoutMetrics') return { cssVisualViewport: { pageX: 1, pageY: 576 } }
    const { clip } = params as { clip?: { x: number; y: number; width: number; height: number; scale: number } }
    if (!clip) return { data: 'x'.repeat(MAX_FRAME + 1) }
    assert.equal(clip.y, 576)
    assert.equal(clip.width, view.w)
    assert.ok(clip.scale < 1)
    return { data: 'scaled' }
  })
  Object.assign(pump, { quality: 40 })
  await pump['capture']()
  assert.equal(posted.length, 0)
  await pump['capture']()
  assert.deepEqual(posted, [{ data: 'scaled', w: 400, h: 720, epoch: 72, seq: 1 }])
})

test('静态帧去重，画面变小时恢复质量，重复取帧失败报告一次', async () => {
  const { posted, pump } = frames(async () => ({ data: 'same' }))
  Object.assign(pump, { quality: 48 })
  for (let i = 0; i < 6; i++) await pump['capture']()
  assert.equal(posted.length, 1)
  assert.ok(pump['quality'] > 48)
  const failed = frames(async () => { throw new Error('timeout') })
  for (let i = 0; i < 3; i++) await failed.pump['capture']()
  assert.equal(failed.faults(), 1)
  assert.equal(failed.pump['running'], false)
})

test('隐藏时丢弃尚未返回的截图，恢复后不显示旧帧', async () => {
  const { posted, pump } = frames(async m => {
    if (m === 'Page.captureScreenshot') pump.stop()
    return { data: 'stale' }
  })
  await pump['capture']()
  assert.equal(posted.length, 0)
})

function setup(send = async (_method: string, _args?: object): Promise<unknown> => ({})) {
  const log: string[] = []
  const store = new Map<string, string>()
  const prefs = { startPage: 'home' }
  const orca = {
    log: (line: string) => log.push(line),
    panels: { post() {} },
    storage: {
      get: async (key: string) => store.get(key),
      set: async (key: string, value: string) => store.set(key, value),
      delete: async (key: string) => store.delete(key)
    },
    settings: { get: async () => prefs }
  } as unknown as OrcaWorkerApi
  const instance = new Session(orca)
  const size: number[] = []
  let started = 0
  let stopped = 0
  Object.assign(instance, {
    page: { canShow: true, send, setSize: async (next: { w: number }) => size.push(next.w), stop: async () => {} },
    frames: { wake() {}, stop() { stopped++ }, start: async () => { started++ }, settle: async () => {} }
  })
  instance.state.phase = 'ready'
  instance['touch']()
  return { instance, size, store, prefs, log, started: () => started, stopped: () => stopped }
}

test('输入有序传送，错误回传而不记录输入，之后能继续操作', async t => {
  const sent: string[] = []
  const { instance, log } = setup(async method => {
    sent.push(method)
    if (sent.length === 1) throw new Error('failed')
  })
  t.after(() => instance.shutdown())
  const epoch = instance.state.epoch
  await assert.rejects(instance.input(epoch, [sample]), /failed/)
  await instance.input(epoch, [sample])
  assert.deepEqual(sent, ['Input.insertText', 'Input.insertText'])
  assert.equal(log.length, 0)
  await assert.rejects(instance.input(epoch, [{ ...sample, text: 'x'.repeat(8193) }]), /格式/)
  await assert.rejects(instance.input(epoch, [{ t: 'wheel', x: -30, y: 4, dx: 0, dy: 50 }]), /格式/)
  await assert.rejects(instance.input(epoch, [{ t: 'wheel', x: 30, y: 4, dx: NaN, dy: 50 }]), /格式/)
})

test('快速隐藏和恢复会取消旧的批量输入以及排队输入', async t => {
  let calls = 0
  const { instance } = setup(async () => {
    calls++
    if (calls === 1) {
      await instance.hide(true)
      await instance.hide(false)
    }
  })
  t.after(() => instance.shutdown())
  const epoch = instance.state.epoch
  await Promise.all([assert.rejects(instance.input(epoch, [sample, sample]), /切换/),
    assert.rejects(instance.input(epoch, [sample]), /切换/)])
  assert.equal(calls, 1)
  await instance.hide(true)
  await assert.rejects(instance.input(instance.state.epoch, [sample]), /暂停/)
  await assert.rejects(instance.navigate({ action: 'reload' }), /恢复/)
  await instance.hide(false)
  await assert.rejects(instance.input(epoch, [sample]), /暂停/)
})

test('按下鼠标前隐藏时，只转发定位，绝不会重发点击', async t => {
  const calls: unknown[] = []
  const { instance } = setup(async (_method, args) => {
    calls.push((args as { type: string }).type)
    await instance.hide(true)
  })
  t.after(() => instance.shutdown())
  await assert.rejects(instance.input(instance.state.epoch, [{
    t: 'mouse', type: 'down', button: 0, buttons: 1, x: 20, y: 70, clicks: 1, mods: 0
  }]), /切换/)
  assert.deepEqual(calls, ['mouseMoved'])
})

test('侧栏连续调整大小仅应用最后的尺寸，旧画面输入失效', async t => {
  const { instance, size } = setup()
  t.after(() => instance.shutdown())
  const epoch = instance.state.epoch
  await Promise.all([412, 450, 522, 522].map(w => instance.resize({ ...view, w })))
  assert.deepEqual(size, [522])
  await assert.rejects(instance.input(epoch, [sample]), /暂停/)
})

test('切走后中止取帧，收回可见状态会重开，心跳不会阻止闲置关闭', async t => {
  const { instance, started, stopped } = setup()
  t.after(() => instance.shutdown())
  await instance.pulse(false, true)
  assert.equal(stopped(), 1)
  await assert.rejects(instance.input(instance.state.epoch, [sample]), /暂停/)
  await instance.pulse(false, false)
  assert.equal(started(), 1)
  instance['lastSeen'] = Date.now() - 15_000
  instance['maintenance']()
  assert.equal(stopped(), 2)
  await instance.pulse(false)
  assert.equal(started(), 2)
  instance['lastAction'] = 0
  await instance.pulse(false)
  instance['maintenance']()
  assert.equal(instance.state.phase, 'stopped')
  assert.match(instance.state.message, /长时间/)
})

test('续读须显式开启，关闭后删除已记住的链接', async t => {
  const { instance, prefs, store } = setup()
  t.after(() => instance.shutdown())
  const save = (url: string) => instance['remember'](url)
  save('https://x.com/user/status/12345')
  assert.equal(store.size, 0)
  prefs.startPage = 'resume'
  await instance.updateSettings()
  save('https://x.com/i/flow/login?secret=abc')
  assert.equal(store.size, 0)
  save('https://x.com/user/status/12345?s=22')
  assert.equal(store.get('resume-url'), 'https://x.com/user/status/12345')
  prefs.startPage = 'home'
  await instance.updateSettings()
  assert.equal(store.size, 0)
})

function mockWindow() {
  const { instance } = setup()
  const opened: string[] = []
  let exit!: () => void
  const exited = new Promise<void>(resolve => { exit = resolve })
  let windows = 0
  Object.assign(instance, {
    startWindow: async () => { windows++; return { exited } },
    start: async (_id: number, url: string) => { opened.push(url); instance.state.phase = 'ready' }
  })
  return { instance, opened, windows: () => windows, exit: async () => { exit(); await exited } }
}

test('确认登录只开一个窗口，退出后回到主页，手动关闭不会终止登录窗口', async t => {
  const { instance, opened, windows, exit } = mockWindow()
  t.after(() => instance.shutdown())
  await instance.pulse(false, true)
  await instance.loginWindow()
  await instance.loginWindow()
  await instance.close('手动停止')
  assert.equal(instance.state.phase, 'window')
  assert.equal(windows(), 1)
  await exit()
  assert.deepEqual(opened, ['https://x.com/home'])
  await instance.pulse(true)
  assert.equal(opened.length, 1)
})

test('专用窗口退出后等待可见侧栏，已停止或已卸载的插件不重开', async t => {
  for (const action of ['restore', 'stop', 'unload']) {
    const { instance, opened, exit } = mockWindow()
    t.after(() => instance.shutdown())
    await instance.loginWindow()
    await instance.hide(true)
    instance['lastSeen'] = 0
    if (action === 'unload') await instance.shutdown()
    await exit()
    if (action === 'unload') {
      assert.equal(opened.length, 0)
      continue
    }
    await instance.pulse(true)
    assert.equal(opened.length, 0)
    if (action === 'stop') await instance.close('手动停止')
    await instance.hide(false)
    await instance.pulse(false, true)
    assert.equal(opened.length, 0)
    await instance.pulse(true)
    assert.equal(opened.length, action === 'restore' ? 1 : 0)
  }
})
