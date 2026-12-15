import type { LinkNotice, LocationInfo, Navigation, Scheme } from '../protocol'
import { cleanTitle, destination, httpUrl, locationInfo, siteUrl } from '../routes'
import type { Browser } from './browser'
import type { CdpEvent, Send } from './pipe'

type Tab = { targetId: string; type: string; url: string; title: string; openerId?: string }
type Signals = {
  committed: () => void
  painted: () => void
  dirty: (id: number) => void
  changed: (info: LocationInfo, title: string) => void
  history: (back: boolean, forward: boolean) => void
  loading: (value: boolean) => void
  external: (link: LinkNotice) => void
  popup: (url: string) => void
  notice: (message: string) => void
  failed: (message: string) => void
}

export function networkMessage(raw: unknown): string {
  const code = String(raw).match(/ERR_[A-Z_0-9]+/)?.[0]
  if (code === 'ERR_HTTP_RESPONSE_CODE_FAILURE') return 'X 暂时拒绝了访问。请尝试专用登录窗口，或稍后再试。'
  if (code?.startsWith('ERR_CERT_')) return '浏览器无法验证 X 的证书，请检查网络和系统时间。'
  return '无法连接 X，请检查本机网络和浏览器的访问情况。' + (code ? '（' + code + '）' : '')
}

export class XPage {
  private browser: Browser
  private notify: Signals
  private target = ''
  private sid = ''
  private topFrame = ''
  private historyTimer?: ReturnType<typeof setTimeout>
  private closing = false
  private trusted = false
  private loader = ''
  private awaitPaint = false
  private paintTimer?: ReturnType<typeof setTimeout>
  private previousPopup = { url: '', at: 0 }
  private historyCount = 0

  constructor(browser: Browser, notify: Signals) {
    this.browser = browser
    this.notify = notify
    this.browser.pipe.onClose = () => {
      if (!this.closing) notify.failed('浏览器已退出。若专用登录窗口仍开着，请先关闭它，再重新连接。')
    }
    this.browser.pipe.onEvent = event => {
      void this.event(event).catch(() => {
        if (!this.closing && event.method === 'Fetch.requestPaused') notify.failed('网页跳转中断，请重试。')
      })
    }
  }

  send: Send = (method, params, timeout) => this.browser.pipe.send(method, params, this.sid, timeout)
  get canShow(): boolean { return !this.closing && this.trusted && !this.awaitPaint }

  async attach(): Promise<void> {
    const pipe = this.browser.pipe
    const { targetInfos } = await pipe.send<{ targetInfos: Tab[] }>('Target.getTargets')
    const tab = targetInfos.find(t => t.type === 'page' && t.url === 'about:blank')
    this.target = tab?.targetId || (await pipe.send('Target.createTarget', { url: 'about:blank' })).targetId
    this.sid = (await pipe.send('Target.attachToTarget', { targetId: this.target, flatten: true })).sessionId
    await this.send('Page.enable')
    await this.send('Page.setLifecycleEventsEnabled', { enabled: true })
    await this.send('Emulation.setFocusEmulationEnabled', { enabled: true })
    this.topFrame = (await this.send('Page.getFrameTree')).frameTree.frame.id
    const { userAgent } = await pipe.send<{ userAgent: string }>('Browser.getVersion')
    // Match the local browser's normal desktop UA, as Orca WeRead does. Keep its actual version.
    await this.send('Emulation.setUserAgentOverride', {
      userAgent: userAgent.replace('HeadlessChrome/', 'Chrome/'), acceptLanguage: 'zh-CN,zh;q=0.9,en;q=0.8'
    })
    await this.send('Fetch.enable', { patterns: [{ urlPattern: '*', resourceType: 'Document', requestStage: 'Request' }] })
    await pipe.send('Browser.setDownloadBehavior', { behavior: 'deny' })
    await this.send('Page.setInterceptFileChooserDialog', { enabled: true }).catch(() => {})
    await pipe.send('Target.setDiscoverTargets', { discover: true })
    // Pause other top-level targets and close them; popups must never take over the stream.
    await pipe.send('Target.setAutoAttach', {
      autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: 'page' }, { exclude: true }]
    })
  }

  async setTheme(theme: Scheme): Promise<void> {
    await this.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] })
  }

  async setSize(layout: { w: number; h: number; dpr: number }): Promise<void> {
    await this.send('Emulation.setDeviceMetricsOverride', {
      // Use desktop input coordinates even on narrow panels. Mobile emulation can zoom a focused input.
      width: layout.w, height: layout.h, deviceScaleFactor: layout.dpr, mobile: false
    })
  }

  async navigate(nav: Navigation): Promise<void> {
    switch (nav.action) {
      case 'go': {
        const url = destination(nav.url)
        const result = await this.send('Page.navigate', { url }, 25_000)
        if (result?.errorText && result.errorText !== 'net::ERR_ABORTED') throw new Error(networkMessage(result.errorText))
        break
      }
      case 'reload':
        await this.send('Page.reload')
        break
      case 'back':
      case 'forward': {
        const { entries, currentIndex } = await this.send('Page.getNavigationHistory')
        const entry = entries[currentIndex + (nav.action === 'back' ? -1 : 1)]
        if (entry && siteUrl(entry.url)) await this.send('Page.navigateToHistoryEntry', { entryId: entry.id })
        break
      }
      default: throw new Error('未知导航操作。')
    }
    this.refreshHistory()
  }

  private refreshHistory(): void {
    clearTimeout(this.historyTimer)
    const n = ++this.historyCount
    this.historyTimer = setTimeout(() => {
      void this.send('Page.getNavigationHistory').then(({ entries, currentIndex }) => {
        if (this.closing || n !== this.historyCount) return
        this.notify.history(Boolean(siteUrl(entries[currentIndex - 1]?.url)), Boolean(siteUrl(entries[currentIndex + 1]?.url)))
      }).catch(() => {})
    }, 110)
  }

  private link(raw: unknown): void {
    const url = httpUrl(raw)
    if (this.closing || !url) return
    if (url.href === this.previousPopup.url && Date.now() - this.previousPopup.at < 1600) return
    this.previousPopup = { url: url.href, at: Date.now() }
    if (siteUrl(url.href)) {
      const place = locationInfo(url.href)
      if (place.url || place.kind === 'login') this.notify.popup(destination(url.href))
      else this.notify.notice('这个页面需要在 X 网页中直接打开。')
      return
    }
    // Never forward an OAuth callback or partial sign-in flow to another browser.
    const login = /^(?:accounts\.google\.com|appleid\.apple\.com|account\.apple\.com)$/.test(url.hostname) ||
      /\/(?:oauth2?|authorize|signin)(?:\/|$)/i.test(url.pathname)
    this.notify.external({ url: login ? '' : url.href, login })
  }

  private see(url: string, title: string): void {
    if (this.closing || !siteUrl(url)) return
    const place = locationInfo(url)
    this.notify.changed(place, cleanTitle(title, place))
    this.refreshHistory()
  }

  private painted(): void {
    if (!this.awaitPaint || this.closing || !this.trusted) return
    clearTimeout(this.paintTimer)
    this.awaitPaint = false
    this.notify.painted()
  }

  private afterPaint(ms: number): void {
    // The compositor may still be handling input against the old surface on the first paint tick.
    if (!this.awaitPaint || this.paintTimer) return
    this.paintTimer = setTimeout(() => {
      this.paintTimer = undefined
      this.painted()
    }, ms)
  }

  private async event({ sessionId, method, params: p }: CdpEvent): Promise<void> {
    if (this.closing) return
    if (!sessionId) {
      if (method === 'Target.attachedToTarget' && p.targetInfo?.type === 'page') {
        if (p.targetInfo.targetId !== this.target) {
          if (p.targetInfo.openerId === this.target) this.link(p.targetInfo.url)
          await this.browser.pipe.send('Target.closeTarget', { targetId: p.targetInfo.targetId })
        } else if (p.waitingForDebugger) {
          await this.browser.pipe.send('Runtime.runIfWaitingForDebugger', {}, p.sessionId)
        }
      } else if (method === 'Target.targetInfoChanged' && p.targetInfo?.targetId === this.target) {
        this.see(p.targetInfo.url, p.targetInfo.title)
      } else if ((method === 'Target.targetDestroyed' || method === 'Target.targetCrashed') && p.targetId === this.target) {
        this.notify.failed('X 标签页已关闭，请重新打开。')
      }
      return
    }
    if (sessionId !== this.sid) return
    switch (method) {
      case 'Fetch.requestPaused': {
        // Top-level documents only. Embedded images, media, subframes and requests stay under site control.
        const raw = p.request?.url
        const external = p.frameId === this.topFrame && !siteUrl(raw)
        if (external) this.link(raw)
        await this.send(external ? 'Fetch.failRequest' : 'Fetch.continueRequest', external
          ? { requestId: p.requestId, errorReason: 'Aborted' } : { requestId: p.requestId })
        return
      }
      case 'Page.frameNavigated': {
        if (p.frame.parentId) return
        this.topFrame = p.frame.id
        this.trusted = !!siteUrl(p.frame.url)
        if (this.trusted) {
          // An address can change before Chromium swaps out the previous compositor surface.
          // Start each document with a fresh input epoch and wait for its own paint.
          this.loader = p.frame.loaderId
          this.awaitPaint = true
          clearTimeout(this.paintTimer)
          this.paintTimer = undefined
          this.notify.committed()
          this.see(p.frame.url, '')
          // A bfcache restore may not emit a new firstPaint event.
          if (p.type === 'BackForwardCacheRestore') this.afterPaint(120)
        }
        else if (p.frame.url !== 'about:blank') this.notify.failed(networkMessage(p.frame.url))
        return
      }
      case 'Page.lifecycleEvent':
        if (p.frameId === this.topFrame && p.loaderId === this.loader && (p.name === 'firstPaint' || p.name === 'firstContentfulPaint'))
          this.afterPaint(100)
        return
      case 'Page.navigatedWithinDocument':
        if (p.frameId === this.topFrame) this.see(p.url, '')
        return
      case 'Page.frameStartedLoading':
      case 'Page.frameStoppedLoading':
        if (p.frameId === this.topFrame) {
          this.notify.loading(method === 'Page.frameStartedLoading')
          if (this.awaitPaint && method === 'Page.frameStoppedLoading') this.afterPaint(180)
        }
        return
      case 'Page.screencastFrame':
        this.notify.dirty(p.sessionId)
        return
      case 'Page.windowOpen':
        this.link(p.url)
        return
      case 'Page.javascriptDialogOpening':
        await this.send('Page.handleJavaScriptDialog', { accept: false })
        this.notify.notice('已取消网页对话框。需要此操作时请使用浏览器。')
        return
      case 'Page.fileChooserOpened':
        this.notify.notice('侧栏不支持文件选择，请在系统浏览器操作。')
        return
    }
  }

  async stop(): Promise<void> {
    this.closing = true
    this.trusted = false
    clearTimeout(this.paintTimer)
    clearTimeout(this.historyTimer)
    await this.browser.stop()
  }
}
