import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { delay, findBrowser, launch } from '../src/worker/browser'
import { Frames } from '../src/worker/frames'
import { dispatch } from '../src/worker/input'
import { XPage } from '../src/worker/page'
import type { Frame, LinkNotice } from '../src/protocol'

const fixture = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Offline Demo</title>' +
  '<link rel="icon" href="data:,"><style>html { height:3000px } body { margin:0 } input { position:absolute; left:30px; top:80px; height:36px; width:270px }</style>' +
  '<input aria-label="测试输入"><a href="https://example.org/fixture" id="outside">link</a>' +
  '<a target="_blank" href="https://x.com/demo/status/123" id="popup">post</a>'

async function until(check: () => boolean | Promise<boolean>, timeout = 3500) {
  const end = Date.now() + timeout
  do {
    if (await check()) return
    await delay(40)
  } while (Date.now() < end)
  assert.fail('等待浏览器结果超时')
}

test('真实浏览器管道，离线页面的输入、滚动、站外确认、弹窗、缩放及恢复', { timeout: 35_000 }, async t => {
  let exe: string
  try { exe = findBrowser(process.env.TEST_BROWSER) } catch {
    if (process.env.TEST_BROWSER) assert.fail('请检查 TEST_BROWSER')
    t.skip('本机未找到测试浏览器')
    return
  }
  const dir = await mkdtemp(path.join(tmpdir(), 'orca-x-test-'))
  const browser = launch(exe, dir)
  const problems: string[] = []
  const frames: Frame[] = []
  const external: LinkNotice[] = []
  const popups: string[] = []
  const page = new XPage(browser, {
    dirty: id => pump.changed(id), changed() {}, history() {}, loading() {}, committed() {}, painted() {},
    failed: s => problems.push(s), notice: s => problems.push(s), external: item => external.push(item),
    popup: url => popups.push(url)
  })
  const pump = new Frames(page.send, frame => frames.push(frame), () => problems.push('取帧失败'))
  t.after(async () => {
    pump.stop()
    await page.stop()
    await rm(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 })
  })
  await page.attach()
  // Only the test process serves these documents. There is no network login or access to a personal profile.
  const onEvent = browser.pipe.onEvent!
  browser.pipe.onEvent = event => {
    if (event.method === 'Fetch.requestPaused' && event.params.request.url.startsWith('https://x.com/')) {
      void browser.pipe.send('Fetch.fulfillRequest', {
        requestId: event.params.requestId,
        responseCode: 200,
        responseHeaders: [{ name: 'Content-Type', value: 'text/html;charset=UTF-8' }],
        body: Buffer.from(fixture).toString('base64')
      }, event.sessionId).catch(e => problems.push(String(e)))
    } else onEvent(event)
  }
  const read = async (expression: string) => (await page.send('Runtime.evaluate', { expression, returnByValue: true })).result.value
  const view = { w: 384, h: 633, dpr: 1.5 }
  await page.setTheme('dark')
  await page.setSize(view)
  await page.navigate({ action: 'go', url: 'https://x.com/home' })
  await until(() => page.canShow)
  await pump.start(1, view)
  await until(async () => frames.length > 0 && await read('document.title') === 'Offline Demo')
  assert.equal(frames[0].w, 384)
  assert.ok(Buffer.from(frames[0].data, 'base64').subarray(0, 2).equals(Buffer.from([255, 216])))
  assert.equal(await read('matchMedia("(prefers-color-scheme:dark)").matches'), true)
  assert.equal(await read('document.elementFromPoint(90,100)?.tagName'), 'INPUT')
  for (const type of ['down', 'up'] as const) await dispatch(page.send,
    { t: 'mouse', type, x: 90, y: 100, button: 0, buttons: type === 'down' ? 1 : 0, clicks: 1, mods: 0 })
  assert.equal(await read('document.activeElement.tagName'), 'INPUT')
  await dispatch(page.send, { t: 'text', text: '远程画面 🐋' })
  for (const down of [true, false]) await dispatch(page.send, { t: 'key', key: 'x', code: 'KeyX', down, vk: 88, mods: 0 })
  assert.equal(await read('document.querySelector("input").value'), '远程画面 🐋x')
  await dispatch(page.send, { t: 'wheel', dx: 0, dy: 285, x: 210, y: 355 })
  await until(async () => await read('window.scrollY') > 200)
  pump.stop()
  await pump.settle()
  const frozen = frames.length
  await page.setSize({ w: 355, h: 610, dpr: 2 })
  await page.setTheme('light')
  assert.equal(await read('innerWidth'), 355)
  await delay(150)
  assert.equal(frames.length, frozen)
  await pump.start(3, { w: 355, h: 610 })
  await until(() => frames.at(-1)?.epoch === 3)
  assert.equal(frames.at(-1)?.w, 355)
  await read('document.querySelector("#outside").click()')
  await until(() => external.length > 0)
  assert.deepEqual(external[0], { url: 'https://example.org/fixture', login: false })
  assert.equal(await read('document.title'), 'Offline Demo')
  await read('document.querySelector("#popup").click()')
  await until(() => popups.length > 0)
  assert.equal(popups[0], 'https://x.com/demo/status/123')
  await until(async () => (await browser.pipe.send('Target.getTargets')).targetInfos.filter((p: any) => p.type === 'page').length === 1)
  assert.deepEqual(problems, [])
})
