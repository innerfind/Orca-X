// Opt-in live guest run. All browser data is temporary. No X account, credentials, posting or reactions.
import { registerHooks } from 'node:module'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launchPanelBrowser, panel } from '../tests/fixtures/panel.mjs'

const src = new URL('../src/', import.meta.url).href
registerHooks({
  resolve(spec, context, next) {
    if (context.parentURL?.startsWith(src) && spec.startsWith('.') && !path.extname(spec)) spec += '.ts'
    return next(spec, context)
  }
})
const { Session } = await import('../src/worker/session.ts')
const { register } = await import('../src/worker/index.ts')
const methods = new Map()
const data = new Map()
const noop = () => ({ dispose() {} })
const browser = await launchPanelBrowser()
const dir = await mkdtemp(path.join(tmpdir(), 'orca-x-guest-'))
const shots = '.orca/smoke'
await mkdir(shots, {recursive:true})
let client
let wheels = 0
const host = {
  panels: {
    handle(method, fn) { methods.set(method,fn); return noop() },
    post(name,value) {
      if (!client || client.isClosed()) return
      void client.evaluate(([key, payload]) => window.forward?.(key, payload), [name,value]).catch(() => {})
    }
  },
  settings: { get: async () => ({ browserPath: process.env.TEST_BROWSER || '' }), onDidChange: noop },
  commands: { register: noop },
  storage: {
    get: async k => data.get(k), set: async (k,v) => data.set(k,v), delete: async k => data.delete(k)
  },
  log(message) { console.log(message) }
}
const session = new Session(host, dir)
register(host, session)
async function connect(page) {
  client = page
  await page.exposeFunction('callWorker', async (name, input) => {
    if (name === 'x.loginWindow') throw new Error('No login window during guest test')
    const result = await methods.get(name)(input)
    if (name === 'x.input' && input.events.some(e => e.t === 'wheel')) wheels++
    return result
  })
  await page.addInitScript(() => {
    const handlers = new Map()
    const store = new Map()
    const noop = () => ({ dispose() {} })
    window.forward = (key, payload) => {
      if (key === 'x.state') window.current = payload
      if (key === 'x.frame') window.frames = (window.frames || 0) + 1
      handlers.get(key)?.(payload)
    }
    window.orca = {
      plugin: { on: (name, fn) => handlers.set(name,fn), request: window.callWorker },
      on: noop, settings: { get: async () => ({}), onDidChange: noop },
      storage: {
        get: async k => store.get(k), set: async (k,v) => store.set(k,v), delete: async k => store.delete(k), onDidChange: noop
      }
    }
    document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.add('dark'))
  })
}

try {
  const { page, errors } = await panel(browser, { connect, dpr: 1.5, width: 376, height: 800 })
  page.setDefaultTimeout(32_000)
  const snapshot = async name => {
    await page.screenshot({ path: shots + '/' + name + '.png' })
    console.log(name, session.state.phase, session.state.location.kind)
  }
  const painted = () => page.waitForFunction(() => !document.querySelector('#ime').disabled)
  // X can draw an animated spinner for several seconds. Wait for populated rows on a fresh guest screen.
  const populated = () => page.waitForFunction(() => {
    const canvas = document.querySelector('#screen')
    const small = document.createElement('canvas')
    small.width = 70
    small.height = 120
    const g = small.getContext('2d')
    g.drawImage(canvas, 0, 0, 70, 120)
    const pixels = g.getImageData(0, 0, 70, 120).data
    let rows = 0
    for (let y = 0; y < 120; y++) {
      let low = 255, high = 0
      for (let x = 0; x < 70; x++) {
        const value = pixels[4 * (70 * y + x) + 1]
        low = Math.min(low, value)
        high = Math.max(high, value)
      }
      if (high - low > 55) rows++
    }
    return rows > 20
  }, null, { polling: 250, timeout: 48_000 })
  const at = async kind => {
    await page.waitForFunction(k => window.current?.phase === 'ready' && window.current?.location?.kind === k, kind)
    await painted()
  }
  await page.locator('#welcome').waitFor()
  await snapshot('start')
  await page.locator('[data-url="https://x.com/github"]').click()
  await at('profile')
  await page.waitForFunction(() => /GitHub/i.test(window.current.title))
  await populated()
  await snapshot('profile')
  await page.locator('#save').click()
  await page.locator('#library-btn').click()
  assert.equal(await page.locator('.saved-item').count(),1)
  await snapshot('saved')
  await page.locator('#library-btn').click()
  await painted()
  await page.mouse.move(150, 470)
  await page.mouse.wheel(0,390)
  await page.waitForTimeout(750)
  // The public timeline may already be at X's sign-in limit. Actual scroll offset is checked offline.
  assert.ok(wheels > 0, 'No wheel input reached the browser')
  await snapshot('scroll')
  await page.keyboard.press('Escape')
  await page.locator('#mask').waitFor()
  await snapshot('hidden')
  await page.keyboard.press('Escape')
  await painted()
  await populated()
  await snapshot('restored')
  await page.setViewportSize({ width: 315, height: 720 })
  await page.waitForTimeout(550)
  await painted()
  await snapshot('narrow')
  await page.locator('#query').fill('https://twitter.com/jack/status/20?s=21')
  await page.locator('#query').press('Enter')
  await at('post')
  await page.waitForFunction(() => !!window.current.title)
  assert.equal(session.state.location.url,'https://x.com/jack/status/20')
  await populated()
  await snapshot('post')
  await page.locator('#back').click()
  await at('profile')
  await page.waitForFunction(() => /GitHub/i.test(window.current.title))
  await populated()
  await snapshot('back')
  await page.locator('#more').click()
  await page.locator('#menu button[data-go="login"]').click()
  await at('login')
  await page.waitForFunction(() => document.querySelector('#query').placeholder.includes('搜索'))
  await page.waitForTimeout(850)
  await populated()
  await snapshot('login')
  await page.locator('#more').click()
  await page.locator('#menu button[data-act="stop"]').click()
  await page.locator('#retry').waitFor()
  await snapshot('stopped')
  await page.locator('#retry').click()
  await page.locator('#welcome').waitFor()
  await snapshot('restart')
  assert.deepEqual(errors,[])
  assert.equal(data.size,0)
} catch (err) {
  await client?.screenshot({ path: shots + '/failure.png' }).catch(() => {})
  console.error('Guest run stopped', session.state.phase, session.state.location.kind, session.state.message)
  throw err
} finally {
  await session.shutdown()
  await browser.close()
  await rm(dir, { recursive:true, force:true, maxRetries:6, retryDelay:200 })
}
