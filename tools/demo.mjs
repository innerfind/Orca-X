// Rebuilds the static marketplace artwork from the actual panel, a local fixture and original SVG.
// No requests to X, no real account screenshots.
import { strict as assert } from 'node:assert'
import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { panel, launchPanelBrowser } from '../tests/fixtures/panel.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const assets = path.join(root, 'assets/marketplace')
await mkdir(assets, { recursive: true })
const browser = await launchPanelBrowser()
const mark = `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 256 256">
<defs>
<linearGradient id="field" x2="0.4" y2="1"><stop stop-color="#163a60"/><stop offset=".48" stop-color="#091523"/><stop offset="1" stop-color="#03070e"/></linearGradient>
<linearGradient id="beam" x1="0" y1="1" x2="1" y2=".25"><stop stop-color="#2982f6"/><stop offset="1" stop-color="#70e6ff"/></linearGradient>
</defs>
<rect width="256" height="256" rx="58" fill="url(#field)"/>
<rect x="2" y="2" width="252" height="252" rx="56" stroke="#85b2ee" opacity=".22" stroke-width="4"/>
<g transform="rotate(-22 128 128)">
 <ellipse cx="128" cy="128" rx="133" ry="36" stroke="#55bfff" stroke-width="2" opacity=".48"/>
 <ellipse cx="128" cy="128" rx="137" ry="45" stroke="#55bfff" opacity=".25"/>
 <circle cx="212" cy="156" r="6" fill="#77daff"/>
</g>
<path d="M55 202 181 54H205L79 202Z" fill="url(#beam)"/>
<path d="M53 54H103L206 202H156L53 54ZM81 69 164 188H178L95 69Z" fill="#f7fbff" fill-rule="evenodd"/>
</svg>`
const base = `*{box-sizing:border-box}body{margin:0;overflow:hidden;font:16px/1.4 'Segoe UI','Microsoft YaHei UI','Microsoft YaHei',sans-serif;color:#f6f9fc}
main{position:relative;isolation:isolate;width:100vw;height:100vh;overflow:hidden;background:radial-gradient(ellipse at 77% 51%,#173657 0%,#0b1c32 36%,#060d17 78%)}
main:before{content:"";position:absolute;inset:0;background:radial-gradient(circle,#89beff25 1px,transparent 1.6px) 0 0 / 28px 28px;mask-image:linear-gradient(120deg,#000,transparent 55%,#000);z-index:-1}
.screen{border:1.5px solid #b3daff42;box-shadow:0 25px 50px #0107147a,0 2px 2px #07091840;border-radius:20px;display:block;object-fit:cover}
.screens{display:flex;justify-content:center;align-items:center;gap:58px;padding-top:88px}
figure{margin:0;position:relative}
figure img{width:420px;height:816px}
figcaption{position:absolute;bottom:calc(100% + 16px);font-weight:560;font-size:24px;left:0;display:flex;align-items:center;gap:13px}
figcaption:before{content:"";width:8px;height:8px;border-radius:50%;background:#75d6ff;box-shadow:0 0 13px #0079e4}
.foot{position:absolute;bottom:28px;left:111px;right:111px;display:flex;justify-content:space-between;font-size:17px;color:#9cb3c8}
.foot b{font-weight:550;color:#c6d9ed}
.hero{position:absolute;left:126px;top:220px}
.brand{display:flex;gap:20px;align-items:center;font-size:29px;font-weight:520;letter-spacing:.01em}
.brand svg{width:68px;height:68px}
h1{font-size:134px;letter-spacing:-.06em;line-height:1.1;font-weight:700;margin:48px 0 28px}
h1 span{color:#71c8ff;font-size:1.04em}
.copy{font-size:37px;line-height:1.5;color:#cbd9eb;letter-spacing:-.02em}
.shortcuts{margin-top:64px;display:flex;align-items:center;gap:14px;font-size:22px;color:#b8d0e8}
.shortcuts span{margin-right:15px}
kbd{font:500 21px/1.3 'Segoe UI',system-ui;border-radius:9px;background:#96cfff0a;box-shadow:0 2px 0 #80cbfc36;border:1px solid #93c9ff47;padding:8px 15px;color:#b7e3ff}
.preview{position:absolute;width:452px;height:879px;top:60px;right:154px;border-radius:25px;box-shadow:0 20px 90px #0008,0 0 0 8px #a3d4ff08}
.orbits{position:absolute;inset:0;width:100%;height:100%;z-index:-1}
.note{position:absolute;bottom:45px;left:126px;font-size:17px;letter-spacing:.045em;color:#87a4bd}`
const orbits = `<svg class="orbits" viewBox="0 0 1600 1000" fill="none">
<defs><linearGradient id="t"><stop stop-color="#479dfe" stop-opacity=".3"/><stop offset=".53" stop-color="#3bbaff"/><stop offset="1" stop-color="#81e2ff" stop-opacity=".2"/></linearGradient></defs>
<g transform="rotate(-23 917 570)" stroke="url(#t)">
${Array.from({length: 14}, (_,i)=>'<ellipse cx="917" cy="570" rx="'+(904+i*14)+'" ry="'+(172+11*i)+'" opacity="'+(i===4?.85:.10+i*.014)+'" stroke-width="'+(i===4?2:1)+'"/>').join('')}
</g>
<g fill="#6ed4ff"><circle cx="883" cy="283" r="5"/><circle cx="566" cy="828" r="6"/><circle cx="1534" cy="438" r="5"/></g>
</svg>`
const data = b => 'data:image/png;base64,' + b.toString('base64')
const saves = [
  { url:'https://x.com/polyline_demo/status/100000013', title:'折线实验室 · 用几条曲线画了一座会呼吸的山' },
  { url:'https://x.com/search?q=%23SVG', title:'#SVG' },
  { url:'https://x.com/code',title:'Visual Studio Code (@code)' },
  { url:'https://x.com/tidal_demo/status/100000014',title:'潮汐手记 · 追着月亮走过海岸线' },
  { url:'https://x.com/github',title:'GitHub (@github)' },
  { url:'https://x.com/search?q=TypeScript+canvas',title:'TypeScript canvas' }
]
const place = { kind:'post', label:'@polyline_demo 的帖子', url:saves[0].url }
const screen = { width: 400, height: 778, dpr: 2 }
const screenshots = {}
try {
  const icon = await browser.newPage({ viewport: {width:256,height:256} })
  await icon.setContent('<body style="margin:0">'+mark+'</body>')
  await icon.screenshot({ path: path.join(assets,'icon.png'), omitBackground:true })
  await icon.close()

  async function post(height) {
    const scene = await browser.newPage({ viewport:{ width:400,height }, deviceScaleFactor:2 })
    const issues = []
    scene.on('pageerror', e => issues.push(e.message))
    await scene.setContent(await readFile(path.join(root,'tests/fixtures/feed.html'),'utf8'))
    assert.deepEqual(issues,[])
    const frame = (await scene.screenshot({type:'jpeg',quality:96})).toString('base64')
    await scene.close()
    return frame
  }
  async function shot(key, options, act) {
    const {page, errors, close} = await panel(browser,{...screen,...options})
    if (act) await act(page)
    await page.mouse.move(2,2)
    await page.evaluate(() => document.activeElement?.blur())
    await page.waitForTimeout(160)
    screenshots[key] = data(await page.screenshot())
    assert.deepEqual(errors,[])
    await close()
  }
  const feed = {location:place, mockImage:await post(screen.height-89), saved:saves}
  await shot('start',{})
  await shot('post',feed)
  await shot('library',{...feed,theme:'light'},page=>page.locator('#library-btn').click())
  await shot('appearance',feed,async page=>{
    await page.locator('#more').click()
    await page.locator('#menu [data-act="appearance"]').click()
    await page.locator('#brightness').fill('77')
  })
  await shot('focus',{ ...feed, mockImage:await post(screen.height) },page=>page.keyboard.press('Alt+f'))
  await shot('mask',feed,page=>page.keyboard.press('Escape'))
  const page = await browser.newPage({ viewport:{ width:1600,height:1000 } })
  async function art(file,html) {
    await page.setContent('<!doctype html><meta charset="utf-8"><style>'+base+'</style><main>'+html+'</main>')
    await page.evaluate(()=>Promise.all([...document.images].map(i=>i.decode())))
    const jpg = file.endsWith('.jpg')
    await page.screenshot({path:path.join(assets,file),...(jpg?{quality:95}:{})})
  }
  await art('cover.jpg',orbits+`<section class="hero">
    <div class="brand">${mark} For Orca</div>
    <h1><span>X</span> 侧栏</h1>
    <div class="copy">打开帖子，搜索话题，留到稍后读。</div>
    <div class="shortcuts"><kbd>Alt K</kbd><span>搜索</span><kbd>Alt F</kbd><span>专注</span><kbd>Esc</kbd><span>隐藏</span></div>
    </section><img class="screen preview" src="${screenshots.post}"><div class="note">非官方插件　·　演示帖子为虚构内容</div>`)
  async function montage(file,items,summary){
    await art(file,'<div class="screens">'+items.map(([key,label])=>
      '<figure><figcaption>'+label+'</figcaption><img class="screen" src="'+screenshots[key]+'"></figure>').join('')+
      '</div><footer class="foot"><b>'+summary+'</b><span>X 侧栏　/　虚构演示内容</span></footer>')
  }
  await montage('browse.png',[['start','快速访问'],['post','浏览帖子'],['library','本机稍后读']], '在搜索栏输入 @用户名，或直接粘贴 X、Twitter 帖子链接。')
  await montage('display.png',[['appearance','显示设置'],['focus','专注模式'],['mask','临时隐藏']], 'Alt + F 收起工具栏，Esc 隐藏或恢复整个面板。')
  console.log('Generated icon, cover and two screenshots.')
} finally { await browser.close() }
