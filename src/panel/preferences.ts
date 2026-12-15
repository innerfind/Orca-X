import type { BossStyle } from './mask'
export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

export class Preferences {
  mask: BossStyle = 'code'
  private error: (msg: string) => void
  private brightness = $<HTMLInputElement>('brightness')
  private gray = $<HTMLInputElement>('grayscale')
  private currentZoom = 100
  private readId = 0

  constructor(error: (msg: string) => void) {
    this.error = error
    orca.settings.onDidChange(() => { void this.load() })
    this.brightness.addEventListener('input', () => this.preview())
    this.brightness.addEventListener('change', () => { void this.save('brightness', this.brightness.valueAsNumber) })
    this.gray.addEventListener('change', () => { this.preview(); void this.save('grayscale', this.gray.checked) })
    for (const button of document.querySelectorAll<HTMLButtonElement>('[data-theme]')) {
      button.addEventListener('click', () => {
        this.theme(button.dataset.theme!)
        void this.save('pageTheme', button.dataset.theme!)
      })
    }
  }

  private preview() {
    $('screen').style.filter = 'brightness(' + this.brightness.value + '%) grayscale(' + (this.gray.checked ? 1 : 0) + ')'
    $('level').textContent = this.brightness.value + '%'
  }

  private theme(key: string) {
    for (const item of document.querySelectorAll<HTMLElement>('[data-theme]'))
      item.setAttribute('aria-pressed', String(item.dataset.theme === key))
  }

  private zoom(value: number) {
    this.currentZoom = Math.max(70, Math.min(140, value))
    $('zoom').textContent = this.currentZoom + '%'
    document.querySelector<HTMLButtonElement>('[data-act="smaller"]')!.disabled = this.currentZoom <= 70
    document.querySelector<HTMLButtonElement>('[data-act="larger"]')!.disabled = this.currentZoom >= 140
  }

  adjust(step: number) {
    this.zoom(this.currentZoom + step)
    void this.save('zoom', this.currentZoom)
  }

  async reset() {
    await Promise.all([this.save('pageTheme', 'dark'), this.save('zoom', 100), this.save('brightness', 100), this.save('grayscale', false)])
    await this.load()
  }

  private async save(key: string, value: boolean | number | string) {
    try { await orca.settings.set(key, value) }
    catch { await this.load(); this.error('设置保存失败，请到 Orca 插件设置中重试。') }
  }

  async load() {
    const id = ++this.readId
    try {
      const values = await orca.settings.get()
      if (id !== this.readId) return
      this.mask = values.maskStyle === 'blank' || values.maskStyle === 'log' ? values.maskStyle : 'code'
      this.brightness.valueAsNumber = typeof values.brightness === 'number' ? values.brightness : 100
      this.gray.checked = values.grayscale === true
      this.theme(String(values.pageTheme || 'dark'))
      this.zoom(typeof values.zoom === 'number' ? values.zoom : 100)
      this.preview()
    } catch { this.error('暂时无法读取显示设置。') }
  }
}
