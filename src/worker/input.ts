import type { Input } from '../protocol'
import type { Send } from './pipe'

const int = (value: number, from: number, to: number) => Number.isInteger(value) && value >= from && value <= to
const delta = (v: number) => Number.isFinite(v) && Math.abs(v) <= 100_000

export function validateInput(input: Input, w: number, h: number): boolean {
  if (!input || typeof input !== 'object') return false
  if (input.t === 'text') return typeof input.text === 'string' && input.text.length > 0 && input.text.length <= 8192
  if (input.t === 'key') {
    return typeof input.down === 'boolean' && typeof input.key === 'string' && input.key.length <= 24 &&
      typeof input.code === 'string' && input.code.length <= 32 && int(input.vk, 0, 255) && int(input.mods, 0, 15)
  }
  if (!int(input.x, 0, w - 1) || !int(input.y, 0, h - 1)) return false
  if (input.t === 'wheel') return delta(input.dx) && delta(input.dy)
  return input.t === 'mouse' && ['down', 'move', 'up'].includes(input.type) &&
    int(input.button, 0, 2) && int(input.buttons, 0, 7) && int(input.clicks, 0, 3) && int(input.mods, 0, 15)
}

export async function dispatch(send: Send, event: Input): Promise<void> {
  switch (event.t) {
    case 'mouse':
      // The pointer can enter the canvas and press in the same frame. Establish its position on
      // Chromium's current surface first, including after a resize. Never retry an actual click.
      if (event.type === 'down') {
        await send('Input.dispatchMouseEvent', {
          type: 'mouseMoved', button: 'none', buttons: 0, x: event.x, y: event.y, modifiers: event.mods
        })
      }
      await send('Input.dispatchMouseEvent', {
        type: event.type === 'down' ? 'mousePressed' : event.type === 'up' ? 'mouseReleased' : 'mouseMoved',
        x: event.x, y: event.y, buttons: event.buttons, clickCount: event.clicks, modifiers: event.mods,
        button: event.type === 'move' && !event.buttons ? 'none' : ['left', 'middle', 'right'][event.button]
      })
      return
    case 'wheel':
      await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: event.x, y: event.y, deltaX: event.dx, deltaY: event.dy })
      return
    case 'key': {
      const text = event.down && !(event.mods & 7) ? (event.key === 'Enter' ? '\r' : event.key.length === 1 ? event.key : '') : ''
      await send('Input.dispatchKeyEvent', {
        type: event.down ? (text ? 'keyDown' : 'rawKeyDown') : 'keyUp',
        key: event.key, code: event.code, windowsVirtualKeyCode: event.vk, nativeVirtualKeyCode: event.vk,
        modifiers: event.mods, ...(text ? { text, unmodifiedText: text } : {})
      })
      return
    }
    case 'text':
      await send('Input.insertText', { text: event.text })
  }
}
