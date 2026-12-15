import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { httpUrl, siteUrl, quickOpen, destination, locationInfo, savedUrl, cleanTitle, PAGES } from '../src/routes'
import { parseItems } from '../src/panel/library'
import { settings } from '../src/worker/settings'
import { metrics } from '../src/worker/frames'

test('快速输入区分账号、话题、中文、搜索语法和帖子 ID', () => {
  assert.equal(quickOpen(' @GitHUB '), 'https://x.com/github')
  assert.equal(quickOpen('＠user_2'), 'https://x.com/user_2')
  assert.equal(quickOpen('1883000000000000000'), 'https://x.com/i/status/1883000000000000000')
  for (const term of ['#TypeScript', 'from:github since:2024-05-01', 'Orca 与 X 🔎 + & ?', '2026', '@github is:reply']) {
    assert.equal(new URL(quickOpen(term)).searchParams.get('q'), term)
  }
  assert.equal(quickOpen('  '), PAGES.explore)
  assert.throws(() => quickOpen('@bad-handle'))
  assert.throws(() => quickOpen('@settings'))
  assert.throws(() => quickOpen('a'.repeat(501)))
})

test('旧 Twitter、移动端、媒体地址归一到帖子并移除分享跟踪参数', () => {
  for (const input of ['twitter.com/Jack/status/20', 'https://x.com/jack/status/20/video/1?s=99&t=abc',
                       'http://mobile.twitter.com/Jack/statuses/20#tracking','www.x.com/Jack/status/20/photo/1']) {
    assert.equal(quickOpen(input), 'https://x.com/jack/status/20')
  }
  assert.equal(destination('https://x.com/i/web/status/234'), 'https://x.com/i/status/234')
  assert.equal(quickOpen('https://twitter.com/hashtag/test?src=hashtag_click'), 'https://x.com/search?q=%23test')
  assert.equal(quickOpen('x.com/search?q=a%20b&src=top&f=live&token=secret'), 'https://x.com/search?q=a+b&f=live')
  assert.equal(savedUrl('https://x.com/i/lists/314159?ref=share'), 'https://x.com/i/lists/314159')
})

test('阻止凭据地址、脚本、相似域名、非 HTTPS 和开放重定向', () => {
  for (const link of ['https://x.com.evil.test/home','https://user:pass@x.com/home','https://x.com@evil.test/home',
    'https://x.com:8443/home','javascript:alert(1)','file:///etc/passwd','https://fake.x.com/home',
    'https://x.com\\@test/home','data:text/html,abc','//twitter.com/me','https://twitter.com./name']) {
    assert.equal(siteUrl(link), null, link)
    assert.throws(() => destination(link), link)
    assert.throws(() => quickOpen(link), link)
  }
  assert.equal(siteUrl('http://x.com/'), null)
  assert.equal(httpUrl('https://guest@example.org/'), null)
  assert.equal(httpUrl('https://example.org/a')?.host, 'example.org')
  assert.throws(() => destination('https://x.com/redirect?url=https://example.org/'))
})

test('敏感页面不生成可分享链接，也不进入续读或稍后读', () => {
  for (const path of ['/messages/123', '/i/chat/abc', '/i/flow/login?token=test', '/i/jf/onboarding/web?mode=login',
    '/settings', '/oauth/authorize?code=secret', '/compose/post', '/login', '/grok', '/account/access', '/i/settings']) {
    const url = 'https://x.com' + path
    const info = locationInfo(url)
    assert.equal(info.url, '', path)
    assert.equal(savedUrl(url), '')
    assert.equal(cleanTitle('private text', info), '')
  }
  for (const url of Object.values(PAGES)) assert.equal(savedUrl(url), '')
  assert.equal(destination(PAGES.login + '?redirect_after_login=secret'), PAGES.login)
})

test('本机收藏过滤损坏记录、同一链接及标题中的双向控制符', () => {
  const good = { url: 'https://twitter.com/Orca/status/123?s=1', title: '(3) HELLO\u202e / X' }
  assert.deepEqual(parseItems([null, {}, { url: 'https://x.com/i/chat/abc' }, good, good, { url: 'https://example.org' }]),
    [{ url: 'https://x.com/orca/status/123', title: 'HELLO' }])
  assert.equal(parseItems(Array.from({length: 90}, (_, i) => ({ url: 'https://x.com/t' + i }))).length, 80)
})

test('异常配置收敛到合理范围，画面缩放保留宽高比和像素预算', () => {
  const prefs = settings({ zoom: 900, maxFps: 160, frameQuality: -5, idleMinutes: NaN, pageTheme: true })
  assert.equal(prefs.zoom, 140)
  assert.equal(prefs.fps, 15)
  assert.equal(prefs.quality, 40)
  assert.equal(prefs.idle, 15 * 60_000)
  assert.equal(prefs.theme, 'dark')
  for (const w of [260, 320, 346, 600, 1560]) {
    for (const zoom of [70, 100, 140]) {
      const m = metrics({ w, h: 780, dpr: 2.5, scheme: 'dark' }, zoom)
      assert.ok(m.w >= 320)
      assert.ok(Math.abs(780 / w * m.w - m.h) <= .5)
      assert.ok(m.w * m.h * m.dpr ** 2 <= 6_000_001)
    }
  }
})
