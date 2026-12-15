// CDP over Chromium's inherited pipes. No TCP port, endpoint file or shared server.
import type { Readable, Writable } from 'node:stream'

export type CdpEvent = { method: string; params: Record<string, any>; sessionId?: string }
export type Send = <T = any>(method: string, params?: object, timeoutMs?: number) => Promise<T>
type Pending = {
  method: string
  timer: ReturnType<typeof setTimeout>
  resolve: (value: any) => void
  reject: (reason: Error) => void
}

export class Pipe {
  private writer: Writable
  private reader: Readable
  private nextId = 0
  private pending = new Map<number, Pending>()
  private parts: Buffer[] = []
  private size = 0
  closed = false
  onEvent?: (event: CdpEvent) => void
  onClose?: () => void

  constructor(writer: Writable, reader: Readable) {
    this.writer = writer
    this.reader = reader
    writer.on('error', () => this.close())
    reader.on('error', () => this.close())
    reader.on('close', () => this.close())
    reader.on('end', () => this.close())
    reader.on('data', (data: Buffer) => this.receive(data))
  }

  send<T = any>(method: string, params: object = {}, sessionId?: string, timeoutMs = 8000): Promise<T> {
    if (this.closed) return Promise.reject(new Error('浏览器连接已关闭。'))
    const id = ++this.nextId
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error('浏览器响应超时（' + method + '）。'))
      }, timeoutMs)
      this.pending.set(id, { method, timer, resolve, reject })
      try {
        this.writer.write(JSON.stringify({ id, method, params, sessionId }) + '\0')
      } catch { this.close() }
    })
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.writer.destroy()
    this.reader.destroy()
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer)
      entry.reject(new Error('浏览器连接已断开。'))
    }
    this.pending.clear()
    this.parts = []
    this.onClose?.()
  }

  private receive(chunk: Buffer): void {
    // NUL separates messages. Split bytes before decoding to preserve multi-byte characters.
    let start = 0
    while (start < chunk.length && !this.closed) {
      const end = chunk.indexOf(0, start)
      const part = chunk.subarray(start, end === -1 ? undefined : end)
      this.size += part.length
      if (this.size > 48 * 1024 * 1024) return this.close()
      this.parts.push(part)
      if (end === -1) return
      const json = this.parts.length === 1 ? part.toString() : Buffer.concat(this.parts, this.size).toString()
      this.parts = []
      this.size = 0
      start = end + 1
      if (!json) continue
      let msg
      try { msg = JSON.parse(json) } catch { continue }
      if (typeof msg?.id === 'number') {
        const task = this.pending.get(msg.id)
        if (!task) continue
        clearTimeout(task.timer)
        this.pending.delete(msg.id)
        if (msg.error) {
          // CDP errors can echo an input or an address. Only report the operation.
          const reason = /not attached to an active page/i.test(msg.error.message) ? 'page not active' :
            /already active/i.test(msg.error.message) ? 'already active' : '操作失败'
          task.reject(new Error(task.method + ' · ' + reason))
        } else task.resolve(msg.result ?? {})
      } else if (typeof msg?.method === 'string') {
        this.onEvent?.({ method: msg.method, params: msg.params ?? {}, sessionId: msg.sessionId })
      }
    }
  }
}
