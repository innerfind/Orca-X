import { canSave, cleanTitle, locationInfo, savedUrl } from '../routes'
import type { SidebarState } from '../protocol'
import { icon } from './icons'
import { $ } from './preferences'

const KEY = 'read-later'
const MAX = 80
type Item = { url: string; title: string }
const matches = (item: Item, term: string) => {
  const place = locationInfo(item.url)
  return [item.title, item.url, place.label].join(' ').toLowerCase().includes(term.trim().toLowerCase())
}

export function parseItems(raw: unknown): Item[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const items: Item[] = []
  for (const entry of raw) {
    const url = savedUrl(entry?.url)
    if (!url || seen.has(url)) continue
    const place = locationInfo(url)
    items.push({ url, title: cleanTitle(entry?.title, place) || place.label })
    seen.add(url)
    if (items.length >= MAX) break
  }
  return items
}

function openButton(item: Item, short: boolean) {
  const place = locationInfo(item.url)
  const button = document.createElement('button')
  button.dataset.url = item.url
  button.title = item.title + '\n' + item.url
  button.append(icon(place.kind))
  const text = document.createElement('span')
  text.className = 'text'
  if (short) text.textContent = item.title
  else {
    const title = document.createElement('strong')
    title.textContent = item.title
    const subtitle = document.createElement('small')
    subtitle.textContent = place.kind === 'search' ? 'X 搜索' : item.url.slice(8)
    text.append(title, subtitle)
  }
  button.append(text)
  return button
}

export class Library {
  private list: Item[] = []
  private getState: () => SidebarState
  private notify: (text: string) => void
  private saving = false
  private readId = 0
  private filter = $<HTMLInputElement>('filter')
  private button = $<HTMLButtonElement>('save')

  constructor(state: () => SidebarState, notify: (text: string) => void) {
    this.getState = state
    this.notify = notify
    this.filter.addEventListener('input', () => this.render())
    orca.storage.onDidChange(({ key }) => { if (key === KEY && !this.saving) void this.load() })
  }

  async load() {
    const id = ++this.readId
    try {
      const data = await orca.storage.get(KEY)
      if (id !== this.readId) return
      this.list = parseItems(data)
      this.render()
    } catch { this.notify('暂时无法读取稍后读。') }
  }

  private async update(list: Item[], message: string) {
    if (this.saving) return
    if (list.length > MAX) { this.notify('稍后读已满，请先移除一些条目。'); return }
    this.saving = true
    this.readId++
    this.renderButton()
    try {
      if (list.length) await orca.storage.set(KEY, list)
      else await orca.storage.delete(KEY)
      this.list = list
      this.notify(message)
    } catch { this.notify('保存失败，稍后读没有改变。') }
    finally { this.saving = false; this.render() }
  }

  remove(url: string) { return this.update(this.list.filter(item => item.url !== url), '已从稍后读移除') }

  toggle() {
    const { location, title, phase } = this.getState()
    if (!canSave(location) || phase !== 'ready' || this.saving) return
    if (this.list.some(item => item.url === location.url)) return this.remove(location.url)
    const next = { url: location.url, title: cleanTitle(title, location) || location.label }
    return this.update([next, ...this.list], '已加入本机稍后读')
  }

  renderButton() {
    const { location, phase } = this.getState()
    const saved = this.list.some(item => item.url === location.url)
    this.button.hidden = phase !== 'ready' || !canSave(location)
    this.button.disabled = this.saving
    this.button.setAttribute('aria-pressed', String(saved))
    const label = saved ? '从稍后读移除' : '加入稍后读'
    this.button.setAttribute('aria-label', label)
    this.button.title = label + ' · Alt + S'
  }

  show(open: boolean) {
    $('library').hidden = !open
    $('library-btn').setAttribute('aria-expanded', String(open))
    if (open) {
      this.filter.value = ''
      this.render()
      if (this.list.length) this.filter.focus()
      else $('library').querySelector('button')?.focus()
    }
  }

  suggestions(term: string) {
    const items = this.list.filter(item => matches(item, term)).slice(0, 4)
    const el = $('suggest-saved')
    el.replaceChildren()
    if (!items.length) return
    const head = document.createElement('div')
    head.className = 'subheading'
    head.textContent = '稍后读'
    el.append(document.createElement('hr'), head, ...items.map(item => openButton(item, true)))
  }

  private render() {
    this.renderButton()
    const count = this.list.length
    $('count').textContent = String(count)
    $('count').hidden = count === 0
    $('total').textContent = count + ' / ' + MAX
    $('filter-bar').hidden = count === 0
    const items = this.list.filter(item => matches(item, this.filter.value))
    const list = $('saved-list')
    list.replaceChildren()
    list.hidden = !items.length
    $('empty').hidden = !!items.length
    $('empty-title').textContent = count ? '没有匹配的收藏' : '还没有收藏'
    $('empty-detail').textContent = count ? '换个关键词试试。' : '打开帖子、账号或搜索结果，点工具栏的星标保存到本机。'
    for (const item of items) {
      const row = document.createElement('div')
      row.className = 'saved-item'
      const remove = document.createElement('button')
      remove.dataset.remove = item.url
      remove.title = '移除'
      remove.setAttribute('aria-label', '移除 ' + item.title)
      remove.append(icon('close'))
      row.append(openButton(item, false), remove)
      list.append(row)
    }
    if (!$('suggest').hidden) this.suggestions($<HTMLInputElement>('query').value)
  }
}
