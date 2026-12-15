import { initialState } from '../protocol'
import type { Navigation, SidebarState, Viewport } from '../protocol'
import { httpUrl, locationInfo, PAGES, quickOpen } from '../routes'
import { startBoss } from './mask'
import { mountIcons } from './icons'
import { Surface } from './surface'
import { Library } from './library'
import { $, Preferences } from './preferences'

mountIcons()
const stage = $('stage')
const query = $<HTMLInputElement>('query')
const overlay = $('overlay')
const libraryView = $('library')
const welcome = $('welcome')
const modal = $('confirm')
const app = $('app')
const mask = $('mask')
let state = initialState()
let focusMode = false
let showOriginal = false
let desiredHidden: boolean | null = null
let hideVersion = 0
let stopMask = () => {}
let popup: HTMLElement | undefined
let noticeTimer: number | undefined
let external: { url: string; login: boolean } | undefined
let missingTimer: number | undefined
let frameLate = false
let holdingImage = false
let openId = 0
let navigating = false
let started = false
let scheme: Viewport['scheme'] = document.documentElement.classList.contains('light') ? 'light' : 'dark'
let covered = false
let restoreKeyboard = false
const prefs = new Preferences(notice)
const library = new Library(() => state, notice)
const surface = new Surface({
  painted() {
    render()
    if (restoreKeyboard && document.activeElement === document.body) surface.focus()
    restoreKeyboard = false
  },
  onError: notice,
  history: action => void navigate({ action })
})

const textOf = (error: unknown) => error instanceof Error ? error.message : '操作未完成，请重试。'
const isHidden = () => !mask.hidden
const isReady = () => state.phase === 'ready' && !isHidden()
const inWindow = () => state.phase === 'window'
const isLanding = () => state.location.kind === 'landing'
const showStart = () => isReady() && isLanding() && !showOriginal && !focusMode

function dismiss() {
  window.clearTimeout(noticeTimer)
  $('notice').hidden = true
  $('notice-text').textContent = ''
  $('notice-text').title = ''
  $<HTMLInputElement>('copy-value').value = ''
  external = undefined
}

function notice(text: string, link?: { url: string; login: boolean }, copy = '') {
  if (isHidden()) return
  dismiss()
  external = link
  $('notice-text').textContent = text
  $('notice-text').title = link?.url || ''
  $('notice-open').hidden = !link
  $('notice-open').textContent = link?.login ? '专用窗口' : '在浏览器打开'
  const field = $<HTMLInputElement>('copy-value')
  field.hidden = !copy
  field.value = copy
  $('notice').hidden = false
  if (copy) { field.focus(); field.select() }
  if (!link && !copy) noticeTimer = window.setTimeout(dismiss, 3000)
}

function hidePopup(returnFocus = false) {
  const old = popup
  if (!old) return
  old.hidden = true
  popup = undefined
  $('more').setAttribute('aria-expanded', 'false')
  if (returnFocus) {
    if (old.id === 'suggest') query.blur()
    else $('more').focus()
  }
}

function showPopup(id: string) {
  if (popup?.id === id) return
  hidePopup()
  popup = $(id)
  popup.hidden = false
  if (id !== 'suggest') {
    $('more').setAttribute('aria-expanded', 'true')
    popup.querySelector<HTMLElement>('button:not(:disabled)')?.focus()
  }
}

function openLibrary(open: boolean) {
  hidePopup()
  if (open) { dismiss(); setFocus(false) }
  library.show(open)
  $('toolbar').inert = open
  stage.inert = open
  $('login-tip').inert = open
  render()
}

function loginConfirm(active: boolean) {
  hidePopup()
  dismiss()
  modal.hidden = !active
  for (const id of ['toolbar', 'stage', 'dock', 'login-tip']) $(id).inert = active
  if (active) modal.querySelector('button')?.focus()
  render()
}

function setFocus(value: boolean) {
  if (value && !isReady()) return
  hidePopup()
  focusMode = value
  render()
  if (value) surface.focus()
}

function showOverlay(kind: string, title: string, text: string) {
  overlay.dataset.kind = kind
  $('headline').textContent = title
  $('message').textContent = text
  $('retry').hidden = kind === 'loading' || kind === 'window'
  $('retry').textContent = kind === 'stopped' ? '重新打开' : '重试'
  $('rehome').hidden = kind !== 'error'
  $('login-fallback').hidden = kind !== 'error'
  overlay.hidden = false
}

function clearFrame(preserve = false) {
  holdingImage = preserve && (surface.painted || holdingImage)
  restoreKeyboard = preserve && (restoreKeyboard || surface.focused)
  surface.clear(state.epoch, preserve)
  window.clearTimeout(missingTimer)
  missingTimer = undefined
  frameLate = false
}

function render() {
  const ready = isReady()
  const start = showStart()
  const waiting = ready && !surface.painted && !start
  if (state.phase !== 'ready') focusMode = false
  for (const id of ['toolbar', 'dock']) $(id).hidden = focusMode
  $('login-tip').hidden = !ready || focusMode || state.location.kind !== 'login'
  $('exit-focus').hidden = !focusMode
  $('progress').hidden = !state.busy && !navigating
  welcome.hidden = !start
  $('screen').style.visibility = ready && !start ? 'visible' : 'hidden'
  surface.setEnabled(ready && !start && surface.painted && libraryView.hidden && modal.hidden)
  const nextCover = start || !libraryView.hidden
  if (covered !== nextCover) {
    covered = nextCover
    if (ready) void pulse()
  }
  query.disabled = inWindow()
  query.placeholder = ready && ['post', 'profile', 'search', 'list'].includes(state.location.kind)
    ? state.location.label : window.innerWidth < 340 ? '搜索 X 或链接' : '搜索 X 或粘贴链接'
  for (const button of document.querySelectorAll<HTMLButtonElement>('button[data-act]')) {
    switch (button.dataset.act) {
      case 'back': button.disabled = !ready || !state.back || navigating; break
      case 'forward': button.disabled = !ready || !state.forward || navigating; break
      case 'reload': case 'focus': button.disabled = !ready; break
      case 'copy': case 'outside': button.disabled = !ready || !state.location.url; break
      case 'stop': button.disabled = state.phase === 'stopped' || inWindow(); break
      case 'window': button.disabled = inWindow() || state.phase === 'starting'; break
    }
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>('button[data-go]')) {
    button.disabled = inWindow() || navigating || state.phase === 'starting'
    if (ready && libraryView.hidden && button.dataset.go === (isLanding() ? 'home' : state.location.kind))
      button.setAttribute('aria-current', 'page')
    else button.removeAttribute('aria-current')
  }
  library.renderButton()
  if (!waiting) {
    window.clearTimeout(missingTimer)
    missingTimer = undefined
    frameLate = false
  }
  if (isHidden()) return
  if (state.phase === 'window') showOverlay('window', '请在专用窗口登录', '登录后关闭该窗口的所有标签页。浏览器退出时侧栏会自动恢复。')
  else if (state.phase === 'error') showOverlay('error', '暂时无法打开 X', state.message)
  else if (state.phase === 'stopped' && state.message) showOverlay('stopped', '浏览已暂停', state.message)
  else if (!ready) showOverlay('loading', '正在连接 X', '正在启动专用浏览器…')
  else if (!waiting) { overlay.hidden = true; holdingImage = false }
  else if (frameLate) showOverlay('error', '还没有收到画面', '请检查网络或重试连接。')
  else {
    if (holdingImage && overlay.hidden) {
      // Avoid a full loading flash on every drag of the sidebar edge.
      overlay.dataset.kind = 'resize'
    } else showOverlay('loading', '正在打开 X', '等待网页返回画面…')
    if (missingTimer === undefined) missingTimer = window.setTimeout(() => {
      if (!surface.painted && isReady() && !showStart()) { frameLate = true; render() }
    }, 12_000)
  }
}

function localHide(hidden: boolean) {
  if (hidden === isHidden()) return
  stopMask()
  hidePopup()
  dismiss()
  app.inert = hidden
  mask.hidden = !hidden
  if (hidden) {
    clearFrame()
    if (!modal.hidden) loginConfirm(false)
    if (!libraryView.hidden) openLibrary(false)
    stopMask = startBoss($('mask-text'), prefs.mask)
    mask.focus({ preventScroll: true })
  } else {
    $('mask-text').textContent = ''
    stopMask = () => {}
    if (state.phase === 'ready') restoreKeyboard = true
  }
  render()
}

function apply(next: SidebarState) {
  if (!next || next.revision < state.revision) return
  const previous = state
  state = next
  if (next.location.kind !== 'landing') showOriginal = false
  const samePage = previous.phase === 'ready' && next.phase === 'ready' && !previous.hidden && !next.hidden &&
    previous.documentId === next.documentId
  if (previous.epoch !== next.epoch || previous.phase !== next.phase) clearFrame(samePage)
  localHide(desiredHidden ?? next.hidden)
  render()
}

async function toggleHide() {
  const hidden = !isHidden()
  const id = ++hideVersion
  desiredHidden = hidden
  localHide(hidden)
  try {
    const next = await orca.plugin.request('x.hide', { hidden })
    if (id !== hideVersion) return
    desiredHidden = null
    apply(next)
  } catch {
    if (id !== hideVersion) return
    // Failure must not reveal the previous canvas. The local cover remains until explicitly dismissed.
    desiredHidden = hidden ? true : null
    if (!hidden) notice('恢复连接失败，请重新打开侧栏。')
  }
}

function measure(): Viewport {
  const rect = stage.getBoundingClientRect()
  return { w: Math.floor(rect.width), h: Math.floor(rect.height), dpr: window.devicePixelRatio || 1, scheme }
}

let measured = ''
async function open(url?: string) {
  const view = measure()
  if (view.w < 50 || view.h < 50 || inWindow()) return
  const id = ++openId
  started = true
  measured = JSON.stringify(view)
  showOverlay('loading', '正在连接 X', '正在启动专用浏览器…')
  try {
    const input = url ? { ...view, url } : view
    const next = await orca.plugin.request('x.open', input, { timeoutMs: 56_000 })
    if (id === openId) { apply(next); scheduleResize() }
  } catch (e) {
    if (id === openId) apply({ ...state, phase: 'error', message: textOf(e), busy: false })
  }
}

async function navigate(action: Navigation) {
  if (navigating || isHidden() || inWindow() || state.phase === 'starting') return
  hidePopup()
  dismiss()
  if (!libraryView.hidden) openLibrary(false)
  query.blur()
  if (action.action === 'go') query.value = ''
  if (action.action === 'go' && action.url === PAGES.home) showOriginal = false
  if (!isReady()) { if (action.action === 'go') await open(action.url); return }
  navigating = true
  render()
  try {
    apply(await orca.plugin.request('x.navigate', action, { timeoutMs: 32_000 }))
  } catch (e) { notice(textOf(e)) }
  finally { navigating = false; render() }
}

function visit(url: string) { return navigate({ action: 'go', url }) }

function suggest() {
  const term = query.value.trim()
  const match = $<HTMLButtonElement>('match')
  $('search-help').hidden = !!term
  match.hidden = !term
  if (term) {
    try {
      const place = locationInfo(quickOpen(term))
      $('suggest-text').textContent = (place.kind === 'search' ? '搜索  ' : '打开  ') + place.label
      match.disabled = false
    } catch (e) { $('suggest-text').textContent = textOf(e); match.disabled = true }
  }
  library.suggestions(term)
  showPopup('suggest')
}

function submit() {
  try { void visit(quickOpen(query.value)) }
  catch (e) { notice(textOf(e)); query.focus() }
}

async function browser(url: string) {
  if (!orca.shell || !httpUrl(url)) { notice('当前环境无法打开此链接。'); return }
  try {
    const res = await orca.shell.openExternal(url)
    if (res.opened) dismiss()
    else if (res.reason === 'consent-unavailable') notice('请让 Orca 窗口保持可见后重试。')
  } catch { notice('无法在系统浏览器打开链接。') }
}

async function copyLink() {
  const url = state.location.url
  if (!url) return
  try {
    await navigator.clipboard.writeText(url)
    notice('链接已复制')
  } catch {
    notice('按 Ctrl+C 复制', undefined, url)
    try { if (document.execCommand('copy')) notice('链接已复制') } catch { /* URL is selected for manual copy. */ }
  }
}

async function act(button: HTMLButtonElement) {
  const { act, go, url, remove, example } = button.dataset
  if (example) { query.value = example; query.focus(); query.select(); suggest(); return }
  if (remove) { await library.remove(remove); return }
  if (url) return visit(url)
  if (go) return visit(PAGES[go as keyof typeof PAGES])
  if (!act) return
  if (act === 'more') {
    if (popup?.id === 'menu') hidePopup(true)
    else showPopup('menu')
    return
  }
  if (act === 'appearance') { showPopup('appearance'); return }
  if (!['smaller','larger','reset'].includes(act)) hidePopup()
  switch (act) {
    case 'back': case 'forward': case 'reload': return navigate({ action: act })
    case 'original':
      showOriginal = true
      render()
      void pulse()
      return
    case 'focus': setFocus(!focusMode); return
    case 'hide': return toggleHide()
    case 'retry': return open(state.phase === 'error' ? state.location.url || undefined : undefined)
    case 'match': submit(); return
    case 'copy': return copyLink()
    case 'outside': return browser(state.location.url)
    case 'library': openLibrary(libraryView.hidden); return
    case 'save': return library.toggle()
    case 'reset': return prefs.reset()
    case 'smaller': prefs.adjust(-10); return
    case 'larger': prefs.adjust(10); return
    case 'stop': apply(await orca.plugin.request('x.close')); return
    case 'window': loginConfirm(true); return
    case 'cancel': loginConfirm(false); return
    case 'confirm': loginConfirm(false); apply(await orca.plugin.request('x.loginWindow')); return
    case 'dismiss': dismiss(); return
    case 'link':
      if (external?.login) loginConfirm(true)
      else if (external?.url) await browser(external.url)
  }
}

app.addEventListener('click', e => {
  const target = (e.target as Element).closest<HTMLButtonElement>('button')
  if (target && !target.disabled && !isHidden()) void act(target).catch(err => notice(textOf(err)))
})
$('search-form').addEventListener('submit', e => { e.preventDefault(); submit() })
query.addEventListener('focus', () => { query.select(); suggest() })
query.addEventListener('input', suggest)
for (const name of ['pointerdown', 'focusin']) document.addEventListener(name, e => {
  if (popup && !(e.target as Element).closest('.popover, #more, #search-form')) hidePopup()
})

document.addEventListener('keydown', e => {
  if (e.isComposing || e.keyCode === 229) return
  if (e.key === 'Escape' && e.shiftKey && isReady()) {
    e.preventDefault()
    if (!e.repeat) surface.escape()
    return
  }
  if (e.key === 'Escape' || (e.ctrlKey && e.altKey && e.code === 'KeyX')) {
    e.preventDefault()
    if (!e.repeat) void toggleHide()
    return
  }
  if (isHidden() || !modal.hidden) return
  if (popup && ['ArrowUp', 'ArrowDown'].includes(e.key) && (popup.id === 'suggest' || popup.id === 'menu')) {
    const controls = [...popup.querySelectorAll<HTMLButtonElement>('button:not([hidden]):not(:disabled)')].filter(btn => btn.offsetHeight)
    if (!controls.length) return
    e.preventDefault()
    const at = controls.indexOf(document.activeElement as HTMLButtonElement)
    if (at === 0 && e.key === 'ArrowUp' && popup.id === 'suggest') { query.focus(); return }
    const idx = at < 0 ? (e.key === 'ArrowDown' ? 0 : controls.length - 1) : (at + (e.key === 'ArrowDown' ? 1 : -1)) % controls.length
    controls.at(idx)?.focus()
  }
  if (!e.altKey || e.ctrlKey || e.metaKey || e.repeat) return
  switch (e.code) {
    case 'KeyK': openLibrary(false); setFocus(false); query.focus(); query.select(); break
    case 'KeyF': openLibrary(false); setFocus(!focusMode); break
    case 'KeyR': void navigate({ action: 'reload' }); break
    case 'KeyS': void library.toggle(); break
    case 'ArrowLeft': void navigate({ action: 'back' }); break
    case 'ArrowRight': void navigate({ action: 'forward' }); break
    default: return
  }
  e.preventDefault()
})

orca.plugin.on('x.frame', frame => { if (isReady() && !showStart()) surface.frame(frame) })
orca.plugin.on('x.state', next => {
  apply(next)
  if (next.phase === 'stopped' && !next.message && started && !isHidden()) void open()
})
orca.plugin.on('x.external', link => {
  if (link.login) notice('请在专用窗口中完成第三方登录。', link)
  else {
    const url = httpUrl(link.url)
    if (url) notice('站外链接 · ' + url.host, link)
  }
})
orca.plugin.on('x.notice', ({ message }) => notice(message))

let resizeTimer: number | undefined
function scheduleResize() {
  window.clearTimeout(resizeTimer)
  resizeTimer = window.setTimeout(() => {
    if (!started) return
    const view = measure()
    const next = JSON.stringify(view)
    if (view.w < 50 || view.h < 50 || next === measured || state.phase !== 'ready') return
    measured = next
    void orca.plugin.request('x.resize', view).catch(() => { measured = ''; notice('调整网页尺寸失败，请重试。') })
  }, 125)
}

let pendingPulse = false
let queuedPulse = false
async function pulse() {
  if (!started || document.visibilityState === 'hidden') return
  if (pendingPulse) { queuedPulse = true; return }
  pendingPulse = true
  try {
    const next = await orca.plugin.request('x.pulse', { wantFrame: isReady() && !covered && !surface.painted, covered }, { timeoutMs: 8500 })
    if (next.revision !== state.revision) apply(next)
  } catch { /* A reloaded worker announces its state when ready. */ }
  finally {
    pendingPulse = false
    if (queuedPulse) { queuedPulse = false; void pulse() }
  }
}

orca.on('theme', theme => { scheme = theme.colorScheme; scheduleResize() })
new ResizeObserver(scheduleResize).observe(stage)
document.addEventListener('visibilitychange', () => { if (!document.hidden) { void pulse(); scheduleResize() } })
window.addEventListener('resize', scheduleResize)
window.setInterval(() => void pulse(), 4000)
async function init() {
  render()
  await Promise.all([prefs.load(), library.load()])
  try { apply(await orca.plugin.request('x.status')) } catch { /* open reports startup problems */ }
  if (inWindow()) { started = true; return }
  if (state.phase === 'stopped' && state.message) { started = true; render(); void pulse(); return }
  await open()
  if (!started) {
    const observer = new ResizeObserver(() => {
      if (measure().w > 50 && measure().h > 50) { observer.disconnect(); void open() }
    })
    observer.observe(stage)
  }
}
void init()
