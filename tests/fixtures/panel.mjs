import { chromium } from 'playwright-core'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('../../', import.meta.url))
const programs = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/chromium','/usr/bin/chromium-browser','/usr/bin/google-chrome','/usr/bin/microsoft-edge-stable']
export const executablePath = process.env.TEST_BROWSER || programs.find(f => f && existsSync(f))
export async function launchPanelBrowser() {
  if (!executablePath) throw new Error('请设置 TEST_BROWSER')
  return chromium.launch({ executablePath, headless: true, chromiumSandbox: true, args: ['--headless=new','--lang=zh-CN','--mute-audio'] })
}

function mockHost({ theme, saved, mockImage, location, prefs }) {
  const listeners = new Map()
  const store = new Map([['read-later', saved]])
  const state = { phase: 'ready', hidden: false, revision: 1, epoch: 30, documentId: 1, title: '', busy: false, back: false,
    forward: false, message: '', location: location || { kind: 'landing', url: 'https://x.com/', label: 'X' } }
  const settings = { brightness: 100, pageTheme: 'dark', zoom: 100, grayscale: false, ...prefs }
  const canvas = document.createElement('canvas')
  canvas.width = 340; canvas.height = 675
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#16243a'
  ctx.fillRect(0, 0, 340, 675)
  ctx.fillStyle = '#61cdff'
  ctx.fillRect(100, 100, 120, 100)
  const data = mockImage || canvas.toDataURL('image/jpeg', .9).split(',')[1]
  let seq = 0
  const on = (name, fn) => {
    if (!listeners.has(name)) listeners.set(name, new Set())
    listeners.get(name).add(fn)
    return { dispose: () => listeners.get(name).delete(fn) }
  }
  const emit = (name, value) => {
    for (const fn of listeners.get(name) || []) fn(structuredClone(value))
  }
  const change = patch => {
    Object.assign(state, patch, { revision: state.revision + 1 })
    emit('x.state', state)
  }
  const calls = []
  function frame(epoch = state.epoch) {
    emit('x.frame', { seq: ++seq, epoch, data, w: 340, h: 675 })
  }
  function nextFrame() {
    setTimeout(() => {
      if (state.phase === 'ready' && !state.hidden && !window.fixture.freeze) frame()
    }, 10)
  }
  document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.add(theme))
  window.fixture = { state, calls, settings, store, emit, change, frame, freeze: false, events: [],
    nav: url => {
      const place = window.fixture.locate(url)
      change({ phase: 'ready', location: place, title: '', busy: false, back: true })
      nextFrame()
    } }
  window.orca = {
    on,
    plugin: {
      on, async request(name, input) {
        calls.push({name, input})
        if (window.fixture.reject === name) throw new Error('模拟操作失败')
        if (name === 'x.open') {
          if (input.url) window.fixture.nav(input.url)
          else change({ phase: 'ready', message: '' })
          nextFrame()
        }
        if (name === 'x.pulse' && input.wantFrame) nextFrame()
        if (name === 'x.close') change({ phase: 'stopped', message: '已关闭', epoch: state.epoch + 1 })
        if (name === 'x.hide') {
          change({ hidden: input.hidden, epoch: state.epoch + 1 })
          if (!input.hidden) nextFrame()
        }
        if (name === 'x.resize') { change({epoch: state.epoch+1}); nextFrame(); return null }
        if (name === 'x.input') { window.fixture.events.push(...input.events); return null }
        if (name === 'x.navigate' && input.action === 'go') window.fixture.nav(input.url)
        if (name === 'x.loginWindow') change({ phase: 'window', epoch: state.epoch + 1 })
        return structuredClone(state)
      }
    },
    settings: {
      async get() { return { ...settings } },
      async set(key, value) { settings[key] = value; emit('settings-change', { key }) },
      onDidChange(fn) { return on('settings-change', fn) }
    },
    storage: {
      async get(key) { return structuredClone(store.get(key) ?? null) },
      async set(key,value) { if (window.fixture.readonly) throw new Error('readonly'); store.set(key, value); emit('store-change',{key}) },
      async delete(key) { store.delete(key); emit('store-change',{key}) },
      onDidChange(fn) { return on('store-change', fn) }
    },
    shell: { async openExternal(url) { calls.push({ name: 'external', url }); return { opened: true } } }
  }
}

export async function panel(browser, options = {}) {
  const { width = 365, height = 760, theme = 'dark', saved = [], mockImage, location, prefs, dpr = 1 } = options
  const ctx = await browser.newContext({ viewport: { width, height }, locale:'zh-CN',
    deviceScaleFactor: dpr, colorScheme: theme, reducedMotion: 'reduce' })
  const page = await ctx.newPage()
  page.setDefaultTimeout(4500)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', e => { if (e.type() === 'error') errors.push(e.text()) })
  if (options.connect) await options.connect(page)
  else await page.addInitScript(mockHost, { theme, saved, mockImage, location, prefs })
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin !== 'https://panel.test' || !/^\/src\/(?:panel\/)?[\w-]+(?:\.(?:ts|css|html))?$/.test(url.pathname)) {
      if (url.pathname === '/favicon.ico') return route.fulfill({ status:204 })
      return route.abort()
    }
    let file = url.pathname.slice(1)
    if (!path.extname(file)) file += '.ts'
    let body = await readFile(path.join(root, file), 'utf8')
    if (file.endsWith('.ts')) body = stripTypeScriptTypes(body)
    const type = file.endsWith('.ts') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html'
    return route.fulfill({body, contentType:type+'; charset=utf-8'})
  })
  await page.goto('https://panel.test/src/panel/index.html')
  if (!options.connect) {
    await page.evaluate(async () => { window.fixture.locate = (await import('/src/routes')).locationInfo })
    await page.waitForFunction(() => window.fixture.calls.some(c => c.name === 'x.open'))
    await page.waitForSelector('#overlay', { state: 'hidden' })
  }
  return { page, errors, close: () => ctx.close() }
}
