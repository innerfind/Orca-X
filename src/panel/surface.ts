import type { Frame, Input } from '../protocol'

type SurfaceHooks = {
  painted: () => void
  onError: (message: string) => void
  history: (action: 'back' | 'forward') => void
}

async function decode(b64: string) {
  const native = (Uint8Array as typeof Uint8Array & { fromBase64?: (data: string) => Uint8Array<ArrayBuffer> }).fromBase64
  const data = native ? native(b64) : Uint8Array.from(atob(b64), char => char.charCodeAt(0))
  return createImageBitmap(new Blob([data], { type: 'image/jpeg' }))
}
const modifiers = (e: MouseEvent | KeyboardEvent) =>
  (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0)
const keys: Record<string, number> = {
  Backspace: 8, Tab: 9, Enter: 13, Escape: 27, ' ': 32, PageUp: 33, PageDown: 34, End: 35, Home: 36,
  ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Delete: 46
}

export class Surface {
  private canvas = document.querySelector<HTMLCanvasElement>('#screen')!
  private ctx = this.canvas.getContext('2d')!
  private ime = document.querySelector<HTMLTextAreaElement>('#ime')!
  private ring = document.querySelector<HTMLElement>('#click')!
  private hooks: SurfaceHooks
  private latest?: Frame
  private running = false
  private generation = 0
  private epoch = -1
  private width = 0
  private height = 0
  private lastSeq = -1
  private queue: Input[] = []
  private timer?: number
  private inFlight = false
  private pointer?: { id: number; button: number; clicks: number }
  private previous = { x: -80, y: -80, time: -1000, clicks: 0 }
  private lastMove = 0
  private held = new Map<string, Extract<Input, { t: 'key' }>>()
  private enabled = false
  private errors = 0

  constructor(hooks: SurfaceHooks) {
    this.hooks = hooks
    this.ime.disabled = true
    this.mouse()
    this.keyboard()
  }

  get painted() { return this.width > 0 }
  get focused() { return document.activeElement === this.ime }

  focus(): void { if (this.enabled) this.ime.focus({ preventScroll: true }) }

  setEnabled(enabled: boolean): void {
    if (enabled === this.enabled) return
    this.enabled = enabled
    this.ime.disabled = !enabled
    if (!enabled) this.discard()
  }

  clear(epoch: number, preserve = false): void {
    this.generation++
    this.setEnabled(false)
    this.epoch = epoch
    this.latest = undefined
    this.width = this.height = 0
    this.lastSeq = -1
    if (!preserve) this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height)
    this.discard()
  }

  frame(frame: Frame): void {
    if (frame.epoch !== this.epoch || frame.seq <= this.lastSeq) return
    this.lastSeq = frame.seq
    this.latest = frame
    if (!this.running) void this.drain()
  }

  private async drain(): Promise<void> {
    this.running = true
    while (this.latest) {
      const frame = this.latest
      this.latest = undefined
      const gen = this.generation
      try {
        const bitmap = await decode(frame.data)
        if (gen !== this.generation) { bitmap.close(); continue }
        const first = !this.painted
        if (this.canvas.width !== bitmap.width || this.canvas.height !== bitmap.height) {
          this.canvas.width = bitmap.width
          this.canvas.height = bitmap.height
        }
        this.ctx.drawImage(bitmap, 0, 0)
        bitmap.close()
        this.width = frame.w
        this.height = frame.h
        this.errors = 0
        if (first) this.hooks.painted()
      } catch {
        if (gen === this.generation && ++this.errors === 3) this.hooks.onError('画面解码失败，请刷新网页。')
      }
    }
    this.running = false
  }

  private discard(): void {
    this.queue.length = 0
    this.pointer = undefined
    this.held.clear()
    window.clearTimeout(this.timer)
    this.timer = undefined
    this.ime.value = ''
    this.ring.classList.remove('pulse')
  }

  private push(input: Input): void {
    if (!this.enabled || !this.painted) return
    const last = this.queue.at(-1)
    if (input.t === 'mouse' && input.type === 'move' && last?.t === 'mouse' && last.type === 'move') {
      this.queue[this.queue.length - 1] = input
    } else if (input.t === 'wheel' && last?.t === 'wheel') {
      last.dx = Math.max(-8000, Math.min(8000, last.dx + input.dx))
      last.dy = Math.max(-8000, Math.min(8000, last.dy + input.dy))
      last.x = input.x
      last.y = input.y
    } else if (this.queue.length < 192) this.queue.push(input)
    if (!this.timer && !this.inFlight) this.timer = window.setTimeout(() => void this.flush(), 17)
  }

  private async flush(): Promise<void> {
    window.clearTimeout(this.timer)
    this.timer = undefined
    if (this.inFlight || !this.enabled || !this.queue.length) return
    const generation = this.generation
    // The request limit is 64 KiB. Budget for worst-case JSON escapes, metadata and envelope.
    const events: Input[] = []
    let budget = 60 * 1024
    while (this.queue.length && events.length < 48) {
      const e = this.queue[0]
      const cost = e.t === 'text' ? 64 + 6 * e.text.length : 512
      if (cost > budget) break
      budget -= cost
      events.push(this.queue.shift()!)
    }
    this.inFlight = true
    try {
      await orca.plugin.request('x.input', { events, epoch: this.epoch }, { timeoutMs: 10_000 })
    } catch (error) {
      if (generation === this.generation && this.enabled && (error as {code?: string})?.code !== 'cancelled')
        this.hooks.onError('输入未能送达，请检查连接。')
    } finally {
      this.inFlight = false
      if (this.queue.length) void this.flush()
    }
  }

  private point(e: MouseEvent) {
    const rect = this.canvas.getBoundingClientRect()
    const x = Math.max(0, Math.min(this.width - 1, Math.floor((e.clientX - rect.left) * this.width / rect.width)))
    const y = Math.max(0, Math.min(this.height - 1, Math.floor((e.clientY - rect.top) * this.height / rect.height)))
    return { x, y }
  }

  private mouse(): void {
    const canvas = this.canvas
    canvas.addEventListener('pointerdown', e => {
      if (!this.enabled || !e.isPrimary || !this.painted) return
      e.preventDefault()
      if (e.button === 3 || e.button === 4) {
        this.hooks.history(e.button === 3 ? 'back' : 'forward')
        return
      }
      if (e.button > 2 || e.button < 0) return
      const p = this.point(e)
      const quick = e.timeStamp - this.previous.time < 420 && Math.hypot(p.x - this.previous.x, p.y - this.previous.y) < 5
      const clicks = quick ? this.previous.clicks % 3 + 1 : 1
      this.previous = { ...p, time: e.timeStamp, clicks }
      this.pointer = { id: e.pointerId, button: e.button, clicks }
      canvas.setPointerCapture(e.pointerId)
      // Place the composition anchor by the click without scrolling or retaining the typed string.
      this.ime.style.left = Math.max(1, Math.min(e.offsetX, canvas.clientWidth - 10)) + 'px'
      this.ime.style.top = Math.max(1, Math.min(e.offsetY, canvas.clientHeight - 10)) + 'px'
      this.focus()
      this.push({ t: 'mouse', type: 'down', ...p, button: e.button, buttons: e.buttons, clicks, mods: modifiers(e) })
    })
    canvas.addEventListener('pointerup', e => {
      if (e.pointerId !== this.pointer?.id) return
      e.preventDefault()
      const p = this.point(e)
      this.push({ t: 'mouse', type: 'up', ...p, button: this.pointer.button, buttons: e.buttons, clicks: this.pointer.clicks, mods: modifiers(e) })
      this.pointer = undefined
      void this.flush()
      if (e.button !== 0 || Math.hypot(p.x - this.previous.x, p.y - this.previous.y) > 7) return
      this.ring.style.left = e.offsetX + 'px'
      this.ring.style.top = e.offsetY + 'px'
      this.ring.classList.remove('pulse')
      void this.ring.offsetWidth
      this.ring.classList.add('pulse')
    })
    canvas.addEventListener('pointermove', e => {
      if (!e.isPrimary || !this.enabled || !this.painted || (e.buttons && e.pointerId !== this.pointer?.id)) return
      if (!e.buttons && e.timeStamp - this.lastMove < 80) return
      this.lastMove = e.timeStamp
      this.push({ t: 'mouse', type: 'move', ...this.point(e), button: this.pointer?.button || 0, buttons: e.buttons, clicks: 0, mods: modifiers(e) })
    })
    const cancel = () => {
      if (this.pointer) {
        this.push({ t: 'mouse', type: 'up', x: 0, y: 0, button: this.pointer.button, buttons: 0, clicks: 0, mods: 0 })
        this.pointer = undefined
      }
    }
    canvas.addEventListener('pointercancel', cancel)
    canvas.addEventListener('lostpointercapture', cancel)
    window.addEventListener('blur', cancel)
    canvas.addEventListener('contextmenu', e => e.preventDefault())
    canvas.addEventListener('wheel', e => {
      e.preventDefault()
      if (!this.enabled || !this.painted) return
      const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.height : this.height / canvas.clientHeight
      this.push({ t: 'wheel', ...this.point(e), dx: e.deltaX * scale, dy: e.deltaY * scale })
    }, { passive: false })
  }

  escape(): void {
    const key = { t: 'key', key: 'Escape', code: 'Escape', mods: 0, vk: 27 } as const
    this.push({ ...key, down: true })
    this.push({ ...key, down: false })
  }

  private keyboard(): void {
    const ime = this.ime
    ime.addEventListener('keydown', e => {
      if (e.isComposing || e.key === 'Process' || e.keyCode === 229 || e.altKey || e.key === 'Escape') return
      if (e.key === 'Tab' && e.shiftKey) return
      const ctrl = e.ctrlKey || e.metaKey
      if (ctrl && !/^(?:[aczxy]|ArrowLeft|ArrowRight|Backspace|Delete)$/i.test(e.key)) return
      const printable = e.key.length === 1 && /^[\x20-\x7e]$/.test(e.key)
      const vk = keys[e.key] || (printable ? e.keyCode || e.key.toUpperCase().charCodeAt(0) : 0)
      if (!vk) return
      e.preventDefault()
      const key: Extract<Input, { t: 'key' }> = { t: 'key', key: e.key, code: e.code, vk, mods: modifiers(e), down: true }
      this.held.set(e.code || e.key, key)
      this.push(key)
    })
    ime.addEventListener('keyup', e => {
      const key = this.held.get(e.code || e.key)
      if (!key) return
      this.held.delete(e.code || e.key)
      this.push({ ...key, down: false })
    })
    ime.addEventListener('blur', () => {
      for (const key of this.held.values()) this.push({ ...key, down: false })
      this.held.clear()
      ime.value = ''
    })
    const commit = () => {
      const text = ime.value
      ime.value = ''
      if (!text) return
      if (text.length > 32_000) { this.hooks.onError('一次最多粘贴 32,000 个字符。'); return }
      for (let i = 0; i < text.length;) {
        let end = Math.min(i + 4000, text.length)
        if (end < text.length && /[\ud800-\udbff]/.test(text[end - 1])) end--
        this.push({ t: 'text', text: text.slice(i, end) })
        i = end
      }
    }
    ime.addEventListener('input', e => { if (!(e as InputEvent).isComposing) commit() })
    ime.addEventListener('compositionend', commit)
  }
}
