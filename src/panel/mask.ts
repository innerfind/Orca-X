// Generated example text only. The mask never reads the open workspace or terminal.
const CODE = `type Point = {
  x: number
  y: number
}

type Track = Point[]

// Linear interpolation
function lerp(
  a: number, b: number, t: number
) {
  return a + (b - a) * t
}

function between(
  a: Point, b: Point, t: number
): Point {
  return {
    x: lerp(a.x, b.x, t),
    y: lerp(a.y, b.y, t),
  }
}

// Resample each segment
export function sample(
  points: Track, steps = 8
) {
  if (points.length < 2) {
    return points.slice()
  }

  const result: Track = []
  const n = Math.max(1, steps)

  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]

    for (let j = 0; j < n; j++) {
      const p = between(a, b, j / n)
      result.push(p)
    }
  }

  result.push(points.at(-1)!)
  return result
}

export function bounds(
  points: Track
) {
  const xs = points.map(p => p.x)
  const ys = points.map(p => p.y)

  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
  }
}
`

const LOG_TEMPLATES = [
  'INFO  compile  transformed {n} modules in {ms}ms',
  'INFO  cache    hit ratio {p}% ({n} entries)',
  'DEBUG worker   task {n} dequeued, waiting={w}',
  'INFO  http     GET /api/v1/items?page={w} 200 {ms}ms',
  'INFO  http     POST /api/v1/sync 202 {ms}ms',
  'WARN  retry    upstream timeout, attempt {w}/3',
  'DEBUG gc       heap used {n}MB / 512MB',
  'INFO  watch    change detected: src/components/List.tsx',
  'INFO  compile  incremental build finished in {ms}ms',
  'DEBUG db       query ok rows={n} took {ms}ms',
  'INFO  queue    flushed {n} events'
]

function pad(value: number, length = 2): string {
  return String(value).padStart(length, '0')
}

function randomLog(): string {
  const now = new Date()
  const stamp = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}.${pad(now.getMilliseconds(), 3)}`
  const template = LOG_TEMPLATES[Math.floor(Math.random() * LOG_TEMPLATES.length)]
  const line = template
    .replace('{n}', String(Math.floor(Math.random() * 900) + 12))
    .replace('{ms}', String(Math.floor(Math.random() * 180) + 3))
    .replace('{p}', String(Math.floor(Math.random() * 30) + 68))
    .replace('{w}', String(Math.floor(Math.random() * 3) + 1))
  return `${stamp} ${line}`
}

export type BossStyle = 'code' | 'log' | 'blank'

export function startBoss(target: HTMLElement, style: BossStyle): () => void {
  target.replaceChildren()
  if (style === 'blank') return () => {}

  if (style === 'code') {
    function token(kind: string, text: string) {
      const el = document.createElement('span')
      el.className = kind
      el.textContent = text
      target.append(el)
    }
    for (const [i, line] of CODE.split('\n').entries()) {
      token('n', String(i + 1).padStart(3) + '   ')
      const parts = line.split(/(\/\/.*|\b(?:type|export|function|const|return|if|for|let|number|Point|Track)\b|\b\d+\b|\w+(?=\())/g)
      for (const [index, text] of parts.entries()) {
        if (index % 2 === 0) target.append(text)
        else token(text.startsWith('//') ? 'c' : /^(number|Point|Track)$/.test(text) ? 't' :
          /^(type|export|function|const|return|if|for|let)$/.test(text) ? 'k' : /^\d/.test(text) ? 'v' : 'fn', text)
      }
      target.append('\n')
    }
    return () => {}
  }

  const lines = Array.from({ length: 70 }, randomLog)
  function render() {
    target.textContent = lines.join('\n')
    target.scrollTop = target.scrollHeight
  }
  render()
  const timer = window.setInterval(() => {
    lines.shift()
    lines.push(randomLog())
    render()
  }, 1400)
  return () => window.clearInterval(timer)
}
