import type { OrcaWorkerApi } from 'orca/worker'
import type { Input, Navigation, SidebarState, Viewport } from '../protocol'
import { initialState } from '../protocol'
import { PAGES, destination, savedUrl } from '../routes'
import { findBrowser, launch, openLoginWindow, profileDir } from './browser'
import { Frames, metrics } from './frames'
import { XPage } from './page'
import type { Send } from './pipe'
import { dispatch, validateInput } from './input'
import { readSettings, settings } from './settings'

const LAST = 'resume-url'
const unavailable = (message: string, code = 'unavailable') => Object.assign(new Error(message), { code })
const errorMessage = (e: unknown) => e instanceof Error && !/\b(?:https?:|[A-Z]:\\)/i.test(e.message)
  ? e.message.slice(0, 160) : '浏览器连接失败，请检查设置后重试。'

export class Session {
  private orca: OrcaWorkerApi
  private dir: string
  private page?: XPage
  private frames?: Frames
  private prefs = settings()
  private view: Viewport = { w: 400, h: 740, dpr: 1, scheme: 'dark' }
  private layout = metrics(this.view, 100)
  private generation = 0
  private inputChain: Promise<void> = Promise.resolve()
  private closing: Promise<void> = Promise.resolve()
  private starting?: Promise<void>
  private resizing?: Promise<void>
  private timer?: ReturnType<typeof setInterval>
  private lastAction = 0
  private lastSeen = 0
  private suspended = false
  private disposed = false
  private saved = ''
  private activeWindow = false
  private returnPending = false
  private startWindow = (custom: string) => openLoginWindow(findBrowser(custom), this.dir)
  private latestSettings = 0
  private navigation = 0
  private loadTimer?: ReturnType<typeof setTimeout>
  private covered = false
  state: SidebarState = { ...initialState(), revision: Date.now(), epoch: Date.now() }

  constructor(orca: OrcaWorkerApi, dir = profileDir()) {
    this.orca = orca
    this.dir = dir
  }

  private patch(values: Partial<SidebarState>): void {
    if (this.disposed) return
    this.state = { ...this.state, ...values, revision: Math.max(this.state.revision + 1, Date.now()) }
    this.orca.panels.post('x.state', this.state)
  }

  announce(): void { this.patch({}) }

  private get live(): boolean {
    return !this.disposed && !this.suspended && !this.state.hidden && this.state.phase === 'ready' && !!this.page
  }

  private touch(): void { this.lastSeen = this.lastAction = Date.now() }

  private invalidate(): void {
    this.frames?.stop()
    this.patch({ epoch: this.state.epoch + 1 })
  }

  private async resume(): Promise<void> {
    if (!this.live || this.covered || !this.page?.canShow) return
    const page = this.page
    try { await this.frames?.start(this.state.epoch, this.layout) }
    catch { if (page === this.page && this.live) this.fail('无法开始传输，请重新连接。') }
  }

  private async firstPage(): Promise<string> {
    const stored = await this.orca.storage.get(LAST).catch(() => null)
    if (this.prefs.start !== 'resume') {
      if (stored !== null) await this.orca.storage.delete(LAST).catch(() => {})
      return PAGES[this.prefs.start]
    }
    this.saved = savedUrl(stored)
    return this.saved || PAGES.home
  }

  private remember(url: string): void {
    if (this.prefs.start !== 'resume') return
    const safe = savedUrl(url)
    if (!safe || safe === this.saved) return
    this.saved = safe
    void this.orca.storage.set(LAST, safe).catch(() => { this.saved = '' })
  }

  private setBusy(busy: boolean): void {
    clearTimeout(this.loadTimer)
    if (busy) this.loadTimer = setTimeout(() => this.setBusy(false), 12_000)
    if (this.state.busy !== busy) this.patch({ busy })
    if (!busy && this.live) this.frames?.wake()
  }

  private bind(): XPage {
    const browser = launch(findBrowser(this.prefs.browser), this.dir)
    const page = new XPage(browser, {
      committed: () => {
        this.frames?.stop()
        this.patch({ epoch: this.state.epoch + 1, documentId: this.state.documentId + 1, title: '' })
      },
      painted: () => { void this.resume() },
      dirty: id => this.frames?.changed(id),
      changed: (place, title) => {
        const previous = this.state.location
        const changed = previous.kind !== place.kind || previous.url !== place.url
        const current = title || (changed ? '' : this.state.title)
        if (changed || current !== this.state.title) this.patch({ location: place, title: current })
        if (changed) this.remember(place.url)
      },
      history: (back, forward) => {
        if (back !== this.state.back || forward !== this.state.forward) this.patch({ back, forward })
      },
      loading: busy => this.setBusy(busy),
      external: link => { if (this.live) this.orca.panels.post('x.external', link) },
      notice: message => { if (this.live) this.orca.panels.post('x.notice', { message }) },
      popup: url => {
        if (this.live) void this.navigate({ action: 'go', url }).catch(() => {
          if (this.live) this.orca.panels.post('x.notice', { message: '暂时无法打开此链接。' })
        })
      },
      failed: message => { if (page === this.page) this.fail(message) }
    })
    this.page = page
    this.frames = new Frames(page.send, frame => {
      if (this.page === page && this.live && !this.covered && page.canShow && frame.epoch === this.state.epoch)
        this.orca.panels.post('x.frame', frame)
    }, () => { if (page === this.page) this.fail('浏览器没有返回画面，请重试或缩小侧栏。') })
    this.frames.configure(this.prefs.quality, this.prefs.fps)
    return page
  }

  async open(view: Viewport & { url?: string }): Promise<SidebarState> {
    const url = view.url ? destination(view.url) : ''
    this.covered = false
    this.touch()
    this.suspended = false
    if (this.activeWindow || this.disposed) return this.state
    this.returnPending = false
    if (this.starting) {
      const previous = this.generation
      await this.starting
      if (previous !== this.generation) return this.state
    }
    if (this.state.phase === 'ready' && this.page) {
      await this.resize(view)
      if (url) return this.navigate({ action: 'go', url })
      await this.resume()
    } else if (!this.disposed && !this.activeWindow) {
      this.view = view
      const id = ++this.generation
      const task = this.start(id, url)
      this.starting = task
      try { await task } finally { if (this.starting === task) this.starting = undefined }
    }
    return this.state
  }

  private async start(id: number, url: string): Promise<void> {
    this.patch({ phase: 'starting', busy: true, message: '', title: '', back: false, forward: false, epoch: this.state.epoch + 1 })
    try {
      await this.closing
      const prefs = await readSettings(this.orca)
      if (id !== this.generation) return
      this.prefs = prefs
      const initial = url || await this.firstPage()
      if (id !== this.generation) return
      const page = this.bind()
      await page.attach()
      if (id !== this.generation) return
      await page.setTheme(this.scheme())
      this.layout = metrics(this.view, this.prefs.zoom)
      await page.setSize(this.layout)
      await page.navigate({ action: 'go', url: initial })
      if (id !== this.generation) return
      this.patch({ phase: 'ready', message: '', busy: false })
      this.timer = setInterval(() => this.maintenance(), 3000)
      this.timer.unref?.()
      await this.resume()
    } catch (e) {
      if (id === this.generation) this.fail(errorMessage(e))
    }
  }

  async resize(view: Viewport): Promise<void> {
    const was = this.scheme()
    this.view = view
    const page = this.page
    if (!page || this.state.phase !== 'ready') return
    if (was !== this.scheme()) await page.setTheme(this.scheme())
    const next = metrics(view, this.prefs.zoom)
    if (this.layout.w === next.w && this.layout.h === next.h && this.layout.dpr === next.dpr) return
    this.layout = next
    this.invalidate()
    // A screenshot may temporarily alter the viewport. Serialize size changes with that capture.
    const apply = async () => {
      await this.frames?.settle()
      if (next !== this.layout || page !== this.page) return
      await page.setSize(next)
      if (next === this.layout && page === this.page) await this.resume()
    }
    const current = (this.resizing ?? Promise.resolve()).then(apply)
    this.resizing = current.catch(() => {})
    try { await current } catch { if (page === this.page && next === this.layout) this.fail('无法调整网页尺寸，请重新连接。') }
  }

  private scheme() {
    return this.prefs.theme === 'auto' ? (this.view.scheme === 'light' ? 'light' : 'dark') : this.prefs.theme
  }

  async updateSettings(): Promise<void> {
    const version = ++this.latestSettings
    const next = await readSettings(this.orca)
    if (version !== this.latestSettings || this.disposed) return
    const prev = this.prefs
    this.prefs = next
    if (prev.start === 'resume' && next.start !== 'resume') {
      this.saved = ''
      await this.orca.storage.delete(LAST)
    } else if (next.start === 'resume') this.remember(this.state.location.url)
    if (next.quality !== prev.quality || next.fps !== prev.fps) this.frames?.configure(next.quality, next.fps)
    if (next.theme !== prev.theme && this.page) {
      await this.page.setTheme(this.scheme())
      this.frames?.wake(true)
    }
    if (next.zoom !== prev.zoom) await this.resize(this.view)
  }

  async navigate(nav: Navigation): Promise<SidebarState> {
    if (nav?.action === 'go') nav = { action: 'go', url: destination(nav.url) }
    const page = this.page
    if (!page || this.state.hidden || this.state.phase !== 'ready') throw unavailable('请先恢复侧栏浏览。')
    const id = ++this.navigation
    this.touch()
    if (this.suspended) { this.suspended = false; await this.resume() }
    this.setBusy(true)
    try {
      await page.navigate(nav)
      if (page === this.page && this.live) this.frames?.wake(true)
    } finally {
      if (id === this.navigation && page === this.page) this.setBusy(false)
    }
    return this.state
  }

  input(epoch: number, events: Input[]): Promise<void> {
    const page = this.page
    const valid = () => page === this.page && page?.canShow && this.live && !this.covered && epoch === this.state.epoch
    if (!page || !valid()) return Promise.reject(unavailable('已暂停本次输入。', 'cancelled'))
    const { w, h } = this.layout
    if (!Array.isArray(events) || !events.length || events.length > 96 || !events.every(e => validateInput(e, w, h)))
      return Promise.reject(unavailable('输入格式无效。', 'invalid_params'))
    const active = events.some(e => e.t !== 'mouse' || e.type !== 'move' || e.buttons !== 0)
    if (active) this.touch()
    const guarded: Send = (method, params, timeout) => {
      if (!valid()) throw unavailable('画面已切换。', 'cancelled')
      return page.send(method, params, timeout)
    }
    const task = this.inputChain.then(async () => {
      for (const e of events) await dispatch(guarded, e)
      if (valid() && active) this.frames?.wake()
    })
    this.inputChain = task.catch(() => {})
    return task
  }

  async hide(hidden: boolean): Promise<SidebarState> {
    if (hidden === this.state.hidden) return this.state
    this.lastAction = Date.now()
    this.frames?.stop()
    this.patch({ hidden, epoch: this.state.epoch + 1 })
    if (!hidden) await this.resume()
    return this.state
  }

  /** The host can destroy a hidden panel with no unload signal. A heartbeat is not user input. */
  private maintenance(): void {
    const now = Date.now()
    if (now - this.lastAction > this.prefs.idle) {
      void this.close('长时间没有操作，后台浏览器已关闭。')
    } else if (!this.suspended && now - this.lastSeen > 12_000) {
      this.suspended = true
      this.invalidate()
    }
  }

  async pulse(wantFrame: boolean, covered = false): Promise<SidebarState> {
    this.lastSeen = Date.now()
    const resume = this.suspended || (this.covered && !covered)
    const pause = !this.covered && covered
    this.suspended = false
    this.covered = covered
    if (this.returnPending && !this.state.hidden && !covered) {
      void this.open({ ...this.view, url: PAGES.home })
      return this.state
    }
    if (pause) this.frames?.stop()
    if (resume && !covered) await this.resume()
    else if (wantFrame && this.live && !covered) this.frames?.wake(true)
    return this.state
  }

  async loginWindow(): Promise<SidebarState> {
    if (this.activeWindow || this.disposed || this.state.hidden) return this.state
    this.touch()
    this.activeWindow = true
    this.covered = false
    this.release()
    const id = this.generation
    this.patch({ phase: 'window', busy: false, title: '', back: false, forward: false, message: '', epoch: this.state.epoch + 1 })
    try {
      await this.closing
      const { browser } = await readSettings(this.orca)
      if (id !== this.generation) return this.state
      const win = await this.startWindow(browser)
      void win.exited.then(async () => {
        if (id !== this.generation) return
        this.activeWindow = false
        if (!this.state.hidden && !this.covered && Date.now() - this.lastSeen < 12_000) {
          await this.open({ ...this.view, url: PAGES.home })
        } else {
          // Avoid launching a hidden browser when the user switched panels during sign-in.
          this.returnPending = true
          this.patch({ phase: 'stopped', message: '专用窗口已关闭，返回侧栏后将恢复浏览。' })
        }
      }).catch(() => { if (id === this.generation) this.fail('请关闭专用窗口，然后重新连接。') })
    } catch (e) {
      this.activeWindow = false
      if (id === this.generation) this.fail(errorMessage(e))
    }
    return this.state
  }

  private release(): void {
    this.returnPending = false
    this.generation++
    this.navigation++
    this.starting = undefined
    clearInterval(this.timer)
    clearTimeout(this.loadTimer)
    this.frames?.stop()
    this.frames = undefined
    const page = this.page
    this.page = undefined
    if (page) this.closing = page.stop().catch(() => {})
  }

  private fail(message: string): void {
    this.release()
    this.patch({ phase: 'error', message, busy: false, title: '', back: false, forward: false, epoch: this.state.epoch + 1 })
  }

  async close(message: string): Promise<SidebarState> {
    if (this.activeWindow) return this.state
    this.release()
    this.patch({ phase: 'stopped', message, location: initialState().location, busy: false, title: '', back: false, forward: false, epoch: this.state.epoch + 1 })
    await this.closing
    return this.state
  }

  async shutdown(): Promise<void> {
    this.disposed = true
    this.release()
    await this.closing
  }
}
