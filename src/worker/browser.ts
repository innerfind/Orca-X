import { spawn } from 'node:child_process'
import { mkdirSync, statSync } from 'node:fs'
import { homedir, platform } from 'node:os'
import path from 'node:path'
import type { Readable, Writable } from 'node:stream'
import { Pipe } from './pipe'
import { PAGES } from '../routes'

export const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

export function profileDir(): string {
  const home = homedir()
  const base = platform() === 'win32' ? process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local')
    : platform() === 'darwin' ? path.join(home, 'Library', 'Application Support')
    : process.env.XDG_DATA_HOME || path.join(home, '.local', 'share')
  return path.join(base, 'OrcaX', 'browser-profile')
}

function isFile(file: string): boolean {
  try { return statSync(file).isFile() } catch { return false }
}

export function findBrowser(custom = ''): string {
  if (custom.trim()) {
    const file = custom.trim().replace(/^"(.*)"$/, '$1')
    if (!path.isAbsolute(file) || !isFile(file) || (platform() === 'win32' && !/\.exe$/i.test(file))) {
      throw new Error('浏览器路径无效。请填写 Edge 或 Chrome 可执行文件的完整路径，或留空自动查找。')
    }
    return file
  }
  const candidates: string[] = []
  if (platform() === 'win32') {
    const dirs = new Set([process.env['ProgramFiles(x86)'], process.env.ProgramFiles, 'C:\\Program Files (x86)',
      'C:\\Program Files', process.env.LOCALAPPDATA, path.join(homedir(), 'AppData', 'Local')])
    for (const app of ['Microsoft\\Edge\\Application\\msedge.exe', 'Google\\Chrome\\Application\\chrome.exe']) {
      for (const dir of dirs) if (dir) candidates.push(path.join(dir, app))
    }
  } else if (platform() === 'darwin') {
    for (const app of ['Microsoft Edge', 'Google Chrome', 'Chromium']) {
      for (const dir of ['/Applications', path.join(homedir(), 'Applications')])
        candidates.push(path.join(dir, app + '.app', 'Contents', 'MacOS', app))
    }
  } else {
    for (const app of ['microsoft-edge', 'microsoft-edge-stable', 'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'])
      candidates.push('/usr/bin/' + app)
  }
  const executable = candidates.find(isFile)
  if (!executable) throw new Error('找不到 Edge 或 Chrome。请在 Orca 的插件设置中填写浏览器路径。')
  return executable
}

function args(dir: string): string[] {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  return ['--user-data-dir=' + dir, '--no-first-run', '--no-default-browser-check', '--disable-background-mode',
    '--disable-extensions', '--disable-sync', '--lang=zh-CN']
}

export type Browser = { pipe: Pipe; stop: () => Promise<void> }

export function launch(exe: string, dir: string): Browser {
  const child = spawn(exe, [
    ...args(dir), '--headless=new', '--remote-debugging-pipe', '--hide-scrollbars',
    '--mute-audio', '--window-size=900,1000', 'about:blank'
  ], { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] })
  const tx = child.stdio[3] as Writable | null
  const rx = child.stdio[4] as Readable | null
  if (!child.pid || !tx || !rx) {
    child.on('error', () => {})
    if (child.pid) child.kill()
    throw new Error('浏览器启动失败。请检查路径和执行权限。')
  }
  const pipe = new Pipe(tx, rx)
  let done = false
  const exited = new Promise<void>(resolve => {
    const finish = () => { done = true; pipe.close(); resolve() }
    child.once('exit', finish)
    child.once('error', finish)
  })
  let closing: Promise<void> | undefined
  async function close(): Promise<void> {
    pipe.onEvent = undefined
    pipe.onClose = undefined
    // Allow Chromium to flush its own profile before releasing the pipe. Never enumerate or kill other browsers.
    if (!pipe.closed) void pipe.send('Browser.close', {}, undefined, 1000).catch(() => {})
    await Promise.race([exited, delay(1200)])
    pipe.close()
    if (!done) {
      child.kill('SIGKILL')
      await Promise.race([exited, delay(350)])
    }
  }
  return { pipe, stop: () => closing ??= close() }
}

export type LoginWindow = { exited: Promise<void> }

/** Explicit user gesture only. A normal dedicated window, without a CDP connection. */
export async function openLoginWindow(exe: string, dir: string): Promise<LoginWindow> {
  const child = spawn(exe, [...args(dir), '--new-window', PAGES.login], {
    stdio: 'ignore', windowsHide: false, detached: true
  })
  const exited = new Promise<void>(resolve => {
    child.once('exit', () => resolve())
    child.once('error', () => resolve())
  })
  await new Promise<void>((resolve, reject) => {
    child.once('spawn', () => resolve())
    child.once('error', () => reject(new Error('无法启动专用窗口，请检查浏览器设置。')))
  })
  child.unref()
  return { exited }
}
