import type { LocationInfo, LocationKind } from './protocol'

export const ROOT = 'https://x.com'
export const PAGES = {
  home: ROOT + '/home',
  explore: ROOT + '/explore',
  notifications: ROOT + '/notifications',
  bookmarks: ROOT + '/i/bookmarks',
  login: ROOT + '/i/flow/login'
}
const SITES = new Set(['x.com', 'www.x.com', 'mobile.x.com', 'twitter.com', 'mobile.twitter.com', 'www.twitter.com'])
const HANDLE = /^[a-z0-9_]{1,15}$/i
const NO_PROFILE = /^(?:i|explore|login|logout|signup|account|accounts|messages|settings|search|compose|notifications|intent|home|oauth|privacy|tos|jobs|help|hashtag|download|share|sessions|password_reset|redirect|bookmarks|communities|lists|chat|grok)$/i
const SENSITIVE = /^\/(?:i\/(?:jf|flow|oauth|login|signup)|login|signup|account\/(?:begin|login)|oauth|password_reset)(?:\/|$)/i
const PRIVATE = /^\/(?:account|messages|settings|logout|compose|chat|i\/(?:chat|messages|account|settings|grok|premium|connect_people))(?:\/|$)/i

/** For outward links, a person must still click Orca's own openExternal control. */
export function httpUrl(raw: unknown): URL | null {
  if (typeof raw !== 'string' || raw.length > 4096 || /[\x00-\x1f\x7f\\]/.test(raw)) return null
  try {
    const u = new URL(raw)
    return /^https?:$/.test(u.protocol) && !u.username && !u.password ? u : null
  } catch { return null }
}

export function siteUrl(raw: unknown): URL | null {
  const u = httpUrl(raw)
  return u && u.protocol === 'https:' && !u.port && SITES.has(u.hostname) ? u : null
}

const info = (kind: LocationKind, label: string, path = ''): LocationInfo =>
  ({ kind, label, url: path ? ROOT + path : '' })

/** Retain only the useful part of a public address. No fragments, sharing ids or return URLs. */
export function locationInfo(raw: unknown): LocationInfo {
  const u = siteUrl(raw)
  if (!u) return info('other', 'X')
  const path = u.pathname.replace(/\/+$/, '') || '/'
  if (path === '/') return info('landing', 'X', '/')
  if (SENSITIVE.test(path)) return info('login', '登录 X')
  if (PRIVATE.test(path)) return info('private', 'X')
  if (path === '/home') return info('home', '主页', path)
  if (path === '/i/bookmarks' || path === '/bookmarks') return info('bookmarks', 'X 书签', '/i/bookmarks')
  if (/^\/notifications(?:\/|$)/.test(path)) return info('notifications', '通知', '/notifications')
  if (/^\/explore(?:\/|$)/.test(path)) return info('explore', '探索', '/explore')
  const post = path.match(/^\/([a-z0-9_]{1,15}|i\/web)\/status(?:es)?\/(\d{1,23})(?:\/.*)?$/i)
  if (post) {
    const author = post[1].includes('/') || post[1] === 'i' ? 'i' : post[1].toLowerCase()
    return info('post', author === 'i' ? '帖子 ' + post[2] : '@' + author + ' 的帖子', '/' + author + '/status/' + post[2])
  }
  const list = path.match(/^\/i\/lists\/(\d{1,23})$/)
  if (list) return info('list', '列表 ' + list[1], path)
  if (path === '/search' || path.startsWith('/hashtag/')) {
    let term = u.searchParams.get('q')
    if (path.startsWith('/hashtag/')) {
      try { term = '#' + decodeURIComponent(path.slice(9)) } catch { return info('other', 'X') }
    }
    if (!term) return info('explore', '探索', '/explore')
    const params = new URLSearchParams({ q: term.slice(0, 500) })
    const filter = u.searchParams.get('f') ?? ''
    if (/^(?:live|user|media|top|video|image)$/.test(filter)) params.set('f', filter)
    return info('search', term.slice(0, 100), '/search?' + params)
  }
  const handle = path.slice(1)
  if (HANDLE.test(handle) && !NO_PROFILE.test(handle)) return info('profile', '@' + handle, '/' + handle.toLowerCase())
  return info('other', 'X')
}

export function canSave(place: LocationInfo): boolean {
  return ['post', 'profile', 'list', 'search'].includes(place.kind) && place.url.length <= 1800
}

export function savedUrl(raw: unknown): string {
  const place = locationInfo(raw)
  return canSave(place) ? place.url : ''
}

/** Explicit toolbar navigation uses a closed set of destinations. Site-internal links still work on X. */
export function destination(raw: unknown): string {
  const place = locationInfo(raw)
  if (place.kind === 'login') return PAGES.login
  if (!place.url) throw Object.assign(new Error('请使用 X 的帖子、账号、列表或搜索链接。'), { code: 'invalid_params' })
  return place.url
}

export function quickOpen(value: string): string {
  const term = value.trim()
  if (!term) return PAGES.explore
  if (/^[@＠]/.test(term) && !/\s/.test(term)) {
    const handle = term.substring(1)
    if (!HANDLE.test(handle) || NO_PROFILE.test(handle)) throw new Error('请检查 @ 后的用户名。')
    return ROOT + '/' + handle.toLowerCase()
  }
  if (/^\d{15,23}$/.test(term)) return ROOT + '/i/status/' + term
  if (/^(?:(?:www|mobile)\.)?(?:x|twitter)\.com(?:[/?#]|$)/i.test(term)) return destination('https://' + term)
  if (/^(?:[a-z][\w+.-]*:\/|\/\/|javascript:|data:|file:|mailto:|blob:)/i.test(term)) {
    const u = httpUrl(term)
    if (u?.protocol === 'http:' && SITES.has(u.hostname) && !u.port) u.protocol = 'https:'
    if (!siteUrl(u?.href)) throw new Error('只支持 X 或 Twitter 链接。也可以输入关键词搜索。')
    return destination(u!.href)
  }
  if (term.length > 500) throw new Error('搜索关键词请控制在 500 字以内。')
  return ROOT + '/search?' + new URLSearchParams({ q: term })
}

export function cleanTitle(title: unknown, place: LocationInfo): string {
  if (typeof title !== 'string' || !canSave(place) || /^(?:https?:|about:|x\.com\/)/i.test(title)) return ''
  return title.replace(/^\(\d+\)\s*/, '').replace(/\s*\/\s*X\s*$/i, '')
    .replace(/[\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120)
}
