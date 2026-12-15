export type Scheme = 'light' | 'dark'
export type Viewport = { w: number; h: number; dpr: number; scheme: Scheme }
export type LocationKind = 'home' | 'landing' | 'explore' | 'bookmarks' | 'notifications' |
  'login' | 'private' | 'post' | 'profile' | 'search' | 'list' | 'other'
export type LocationInfo = { kind: LocationKind; url: string; label: string }
export type Phase = 'stopped' | 'starting' | 'ready' | 'window' | 'error'

/** The URL is a shareable, reduced route, never an authentication callback or DM address. */
export type SidebarState = {
  revision: number
  phase: Phase
  location: LocationInfo
  title: string
  hidden: boolean
  busy: boolean
  back: boolean
  forward: boolean
  message: string
  epoch: number
  documentId: number
}

export const initialState = (): SidebarState => ({
  revision: 0, phase: 'stopped', location: { kind: 'home', url: '', label: '主页' },
  title: '', hidden: false, busy: false, back: false, forward: false, message: '', epoch: 0, documentId: 0
})

export type Frame = { seq: number; epoch: number; data: string; w: number; h: number }
export type Input =
  | { t: 'mouse'; type: 'down' | 'up' | 'move'; x: number; y: number; button: number; buttons: number; clicks: number; mods: number }
  | { t: 'wheel'; x: number; y: number; dx: number; dy: number }
  | { t: 'key'; down: boolean; key: string; code: string; vk: number; mods: number }
  | { t: 'text'; text: string }

export type Navigation = { action: 'back' | 'forward' | 'reload' } | { action: 'go'; url: string }
export type LinkNotice = { url: string; login: boolean }

declare module 'orca' {
  interface PluginRequests {
    'x.open': { input: Viewport & { url?: string }; output: SidebarState }
    'x.status': { output: SidebarState }
    'x.resize': { input: Viewport; output: null }
    'x.input': { input: { epoch: number; events: Input[] }; output: null }
    'x.navigate': { input: Navigation; output: SidebarState }
    'x.hide': { input: { hidden: boolean }; output: SidebarState }
    'x.close': { output: SidebarState }
    'x.loginWindow': { output: SidebarState }
    'x.pulse': { input: { wantFrame: boolean; covered: boolean }; output: SidebarState }
  }
  interface PluginPanelEvents {
    'x.state': SidebarState
    'x.frame': Frame
    'x.external': LinkNotice
    'x.notice': { message: string }
  }
}
