import type { Frame, Viewport } from '../protocol'
import type { Send } from './pipe'
import { delay } from './browser'

export const MAX_FRAME = 250_000 // Leave space for the envelope inside Orca's 256 KiB post limit.
export const clamp = (value: unknown, min: number, max: number, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback

/** CSS layout and input use the same viewport. Zoom changes the layout, not just the image. */
export function metrics(raw: Viewport, zoom: number) {
  const width = Math.round(clamp(raw.w, 160, 2400, 400))
  const height = Math.round(clamp(raw.h, 120, 3200, 740))
  const w = Math.max(320, Math.round(width * 100 / clamp(zoom, 70, 140, 100)))
  const h = Math.max(160, Math.round(height * w / width))
  const ratio = clamp(raw.dpr, 1, 3, 1) * width / w
  return { w, h, dpr: Math.min(ratio, Math.sqrt(6_000_000 / (w * h))) }
}

export class Frames {
  private send: Send
  private post: (frame: Frame) => void
  private failure: () => void
  private quality = 88
  private targetQuality = 88
  private fps = 12
  private scale = 1
  private same = 0
  private quiet = 0
  private failures = 0
  private seq = 0
  private lastData = ''
  private lastAt = 0
  private timer?: ReturnType<typeof setTimeout>
  private active?: Promise<void>
  private running = false
  private dirty = false
  private version = 0
  private epoch = 0
  private layout = { w: 400, h: 740 }
  private chain: Promise<void> = Promise.resolve()

  constructor(send: Send, post: (frame: Frame) => void, failure: () => void) {
    this.send = send
    this.post = post
    this.failure = failure
  }

  configure(quality: number, fps: number): void {
    this.fps = clamp(fps, 2, 15, 12)
    this.targetQuality = clamp(quality, 40, 95, 88)
    this.reset()
    this.wake()
  }

  private reset(): void {
    this.quality = this.targetQuality
    this.scale = 1
    this.quiet = this.failures = this.same = 0
    this.lastData = ''
  }

  stop(): void {
    this.version++
    clearTimeout(this.timer)
    this.timer = undefined
    this.dirty = false
    this.lastData = ''
    if (this.running) void this.send('Page.stopScreencast').catch(() => {})
    this.running = false
  }

  async settle(): Promise<void> { await this.active }

  /** A small screencast is just a change signal. The full frame preserves the screen's DPR. */
  start(epoch: number, layout: { w: number; h: number }): Promise<void> {
    this.stop()
    const version = this.version
    const run = this.chain.then(async () => {
      await this.active
      if (this.version !== version) return
      this.epoch = epoch
      this.layout = layout
      this.reset()
      this.running = true
      for (let i = 0; i < 5 && version === this.version; i++) {
        try {
          await this.send('Page.startScreencast', { format: 'jpeg', quality: 16, maxWidth: 96, maxHeight: 96 })
          break
        } catch (e) {
          if (/already active/i.test(String(e))) break
          if (!/page not active/i.test(String(e)) || i === 4) throw e
          await delay(60 * 2 ** i)
        }
      }
      if (version === this.version) this.wake(true)
    })
    this.chain = run.catch(() => {})
    return run
  }

  changed(id: number): void {
    void this.send('Page.screencastFrameAck', { sessionId: id }).catch(() => {})
    if (!this.running) return
    this.dirty = true
    this.schedule()
  }

  wake(force = false): void {
    if (!this.running) return
    if (force) this.lastData = ''
    if (this.same >= 3) { clearTimeout(this.timer); this.timer = undefined }
    this.same = 0
    this.dirty = true
    this.schedule()
  }

  private schedule(): void {
    if (!this.running || !this.dirty || this.timer || this.active) return
    const interval = Math.max(Math.ceil(1000 / this.fps), this.same >= 3 ? 400 : 0)
    this.timer = setTimeout(() => {
      this.timer = undefined
      if (!this.running) return
      this.active = this.capture().finally(() => {
        this.active = undefined
        this.schedule()
      })
    }, Math.max(0, this.lastAt + interval - Date.now()))
  }

  private async capture(): Promise<void> {
    const version = this.version
    this.dirty = false
    this.lastAt = Date.now()
    const { w, h } = this.layout
    const scale = this.scale
    const opts: Record<string, unknown> = { format: 'jpeg', quality: this.quality, fromSurface: true, optimizeForSpeed: true }
    try {
      if (scale < 1) {
        const { cssVisualViewport } = await this.send('Page.getLayoutMetrics')
        if (version !== this.version) return
        opts.clip = { x: cssVisualViewport.pageX, y: cssVisualViewport.pageY, width: w, height: h, scale }
      }
      const { data } = await this.send<{ data: string }>('Page.captureScreenshot', opts, 4500)
      if (version !== this.version) return
      if (!data) throw new Error('empty frame')
      if (data.length > MAX_FRAME) {
        this.quiet = 0
        const ratio = MAX_FRAME / data.length
        if (this.quality > 45) this.quality = Math.max(40, Math.floor(this.quality * Math.min(0.85, Math.sqrt(ratio))))
        else if (scale > 0.08) this.scale = Math.max(0.08, scale * Math.sqrt(ratio) * 0.87)
        else throw new Error('frame too large')
        this.dirty = true
        return
      }
      this.failures = 0
      if (data !== this.lastData) {
        this.same = 0
        this.post({ data, seq: ++this.seq, epoch: this.epoch, w, h })
        this.lastData = data
      } else this.same++
      // Recover definition after a media-heavy post scrolls away, even on a now-static timeline.
      if (data.length < MAX_FRAME * 0.52 && (scale < 1 || this.quality < this.targetQuality)) {
        if (++this.quiet >= 4) {
          this.quiet = 0
          if (scale < 1) this.scale = Math.min(1, scale * 1.25)
          else this.quality = Math.min(this.targetQuality, this.quality + 8)
          this.same = 0
        }
        this.dirty = true
      } else this.quiet = 0
    } catch {
      if (version !== this.version) return
      if (++this.failures < 3) this.dirty = true
      else { this.stop(); this.failure() }
    }
  }
}
