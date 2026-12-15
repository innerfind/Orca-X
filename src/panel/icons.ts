// Small local glyphs. All paths use the same 24px stroke grid.
const glyphs = {
  back: 'm14.5 5-7 7 7 7',
  forward: 'm9.5 5 7 7-7 7',
  enter: 'M20 5v9H4m6-6-6 6 6 6',
  arrow: 'M4 12h16m-7-7 7 7-7 7',
  close: 'm6 6 12 12M6 18 18 6',
  more: 'M4.5 12h.01M12 12h.01m7.49 0h.01',
  home: 'M3.5 10 12 3l8.5 7v9a2 2 0 0 1-2 2H15v-7H9v7H5.5a2 2 0 0 1-2-2Z',
  search: 'M17.5 10.5a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 5.5 5.5',
  book: 'M6 4.5a1.5 1.5 0 0 1 1.5-1.5h9A1.5 1.5 0 0 1 18 4.5V21l-6-4-6 4Z',
  explore: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM16.3 7.7l-2.6 6-6 2.6 2.6-6Z',
  later: 'M5 3h14a2 2 0 0 1 2 2v6a9 9 0 0 1-18 0V5a2 2 0 0 1 2-2ZM8 9.5l4 4 4-4',
  star: 'm12 2.7 2.94 5.96 6.58.96-4.76 4.64 1.13 6.55L12 17.72l-5.89 3.09 1.13-6.55-4.76-4.64 6.58-.96Z',
  mask: 'm7 7-5 5 5 5m10-10 5 5-5 5m-3-14-4 18',
  focus: 'M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5',
  restore: 'M9 4v5H4m11-5v5h5M4 15h5v5m6 0v-5h5',
  refresh: 'M20 4v6h-6M4 20v-6h6m9.7-4a8 8 0 0 0-14-3.1M4.3 14a8 8 0 0 0 14 3.1',
  display: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 3v18m3-16v14m3-11v8',
  outside: 'M14 4h6v6m0-6L10 14M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
  copy: 'M9 14h-4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v4m-3 0h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Z',
  power: 'M12 2v9m-5-6a9 9 0 1 0 10 0',
  window: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm-2 5h18M7 6.5h.2M10 6.5h.2',
  bell: 'M5 10a7 7 0 1 1 14 0c0 4 2 5 2 7H3c0-2 2-3 2-7Zm4.5 10q2.5 3 5 0',
  profile: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21a8 7 0 0 1 16 0',
  post: 'M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-9l-5 3v-3a2 2 0 0 1-2-2ZM8 9h8m-8 4h5',
  list: 'M5 5h14M5 12h14M5 19h9',
  plus: 'M5 12h14M12 5v14',
  minus: 'M5 12h14',
  git: 'M6 3v12m0 0a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm12-6a3 3 0 1 0 0-6 3 3 0 1 0 0 6Zm0 0a9 9 0 0 1-9 9',
  code: 'm8 6-6 6 6 6m8-12 6 6-6 6m-2-16-4 20',
  orbit: 'M19 12a7 7 0 1 1-14 0 7 7 0 0 1 14 0ZM5 11C-4 19 3 22 14 15s10-12 4-10',
  check: 'm4.5 12 5 5 10-10',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 11v5m0-9v.2',
  desktop: 'M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm8 14v3m-4 0h8'
}

export function icon(name: string) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('class', 'icon')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(ns, 'path')
  path.setAttribute('d', glyphs[name as keyof typeof glyphs] || glyphs.post)
  if (name === 'more') path.setAttribute('stroke-width', '3.6')
  svg.append(path)
  return svg
}

export function mountIcons() {
  for (const slot of document.querySelectorAll<HTMLElement>('[data-icon]')) slot.replaceWith(icon(slot.dataset.icon!))
}
