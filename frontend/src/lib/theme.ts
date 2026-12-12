'use client'

/**
 * 深/浅模式：三态主题偏好（跟随系统 / 浅色 / 深色），全站共享
 * - 偏好持久化在 localStorage（bw-theme），默认跟随系统 prefers-color-scheme
 * - 跟随系统档位下，系统切换主题时实时同步 html.dark
 * - globals.css 的媒体查询兜底只在没有显式档位类（.dark / .light 都不存在）时生效
 * - layout.tsx 中的内联脚本会在首帧渲染前先行设置，避免闪烁
 */

export type ThemePref = 'system' | 'light' | 'dark'

export const THEME_KEY = 'bw-theme'
export const DARK_EVENT = 'bw-dark-change'

const THEME_PREFS: ThemePref[] = ['system', 'light', 'dark']

/** 当前主题偏好（localStorage，异常时回退跟随系统） */
export function getThemePref(): ThemePref {
  if (typeof window === 'undefined') return 'system'
  const v = localStorage.getItem(THEME_KEY)
  return THEME_PREFS.includes(v as ThemePref) ? (v as ThemePref) : 'system'
}

/** 系统当前是否偏好深色 */
export function systemDark(): boolean {
  if (typeof window === 'undefined') return false
  return window.matchMedia('(prefers-color-scheme: dark)').matches
}

/** 由偏好计算实际应处的暗色状态 */
export function resolveDark(pref: ThemePref): boolean {
  if (pref === 'system') return systemDark()
  return pref === 'dark'
}

/** 应用主题到 html 根节点：dark / light 类互斥标记显式档位 */
export function applyTheme(pref: ThemePref) {
  if (typeof window === 'undefined') return
  const dark = resolveDark(pref)
  const root = document.documentElement
  root.classList.toggle('dark', dark)
  root.classList.toggle('light', !dark)
  window.dispatchEvent(new CustomEvent(DARK_EVENT, { detail: dark }))
}

/** 写入偏好并立即生效 */
export function setThemePref(pref: ThemePref) {
  if (typeof window === 'undefined') return
  try {
    localStorage.setItem(THEME_KEY, pref)
  } catch {
    /* 隐私模式等存储异常：仅本次会话生效 */
  }
  applyTheme(pref)
}

/** 初始化并监听；跟随系统档位下系统主题变化时实时同步。返回取消监听的清理函数 */
export function watchTheme(onChange?: (dark: boolean) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const mq = window.matchMedia('(prefers-color-scheme: dark)')
  const sync = () => {
    const pref = getThemePref()
    applyTheme(pref)
    onChange?.(resolveDark(pref))
  }
  sync()
  mq.addEventListener('change', sync)
  return () => mq.removeEventListener('change', sync)
}
