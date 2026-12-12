'use client'

/**
 * 自定义右键菜单（纯黑白 · 高频操作直达）
 * - 选中文字时动态出现"复制选中文本"
 * - 贴屏幕边缘自动翻转
 * - Shift+右键 = 浏览器原版菜单；禁用后 Shift+右键可恢复本站菜单
 * - Esc / 点击空白处关闭
 * - 后台入口不对外暴露：仅可通过后台端点地址访问
 */
import { useEffect, useRef, useState } from 'react'

interface Props {
  onSearch: () => void
  onRandom: () => void
}

interface MenuItem {
  label?: string
  act?: () => void
  when?: () => boolean
  sep?: boolean
}

export default function RightClickMenu({ onSearch, onRandom }: Props) {
  const menuRef = useRef<HTMLDivElement>(null)
  const toastRef = useRef<HTMLDivElement>(null)
  const [enabled, setEnabled] = useState(true)

  const toast = (msg: string) => {
    const el = toastRef.current
    if (!el) return
    el.textContent = msg
    el.style.display = 'block'
    clearTimeout((el as HTMLDivElement & { _t?: ReturnType<typeof setTimeout> })._t)
    ;(el as HTMLDivElement & { _t?: ReturnType<typeof setTimeout> })._t = setTimeout(() => {
      el.style.display = 'none'
    }, 1800)
  }

  useEffect(() => {
    const menu = menuRef.current
    if (!menu) return

    const hasSel = () => !!String(window.getSelection()).trim()

    const buildItems = (disabledMode: boolean): MenuItem[] =>
      disabledMode
        ? [
            {
              label: '恢复本站右键菜单',
              act: () => {
                localStorage.setItem('bw-menu', 'on')
                setEnabled(true)
                toast('已恢复本站右键菜单')
              },
            },
          ]
        : [
            { label: '复制选中文本', act: () => navigator.clipboard.writeText(String(window.getSelection())).then(() => toast('已复制选中文本')), when: hasSel },
            { label: '复制本文链接', act: () => navigator.clipboard.writeText(location.href).then(() => toast('本文链接已复制')) },
            { sep: true },
            { label: '站内搜索', act: onSearch },
            { label: '随机文章', act: onRandom },
            { sep: true },
            { label: '回到顶部', act: () => window.scrollTo({ top: 0, behavior: 'smooth' }) },
            { sep: true },
            {
              label: '使用原版菜单',
              act: () => {
                localStorage.setItem('bw-menu', 'off')
                setEnabled(false)
                toast('已切换原版菜单，Shift+右键可恢复')
              },
            },
          ]

    const close = () => {
      menu.style.display = 'none'
    }

    const open = (x: number, y: number, disabledMode: boolean) => {
      menu.innerHTML = ''
      for (const it of buildItems(disabledMode)) {
        if (it.when && !it.when()) continue
        if (it.sep) {
          const s = document.createElement('div')
          s.className = 'bw-menu-sep'
          menu.appendChild(s)
          continue
        }
        const d = document.createElement('div')
        d.className = 'bw-menu-item'
        d.textContent = it.label || ''
        d.addEventListener('click', () => {
          close()
          it.act?.()
        })
        menu.appendChild(d)
      }
      menu.style.display = 'block'
      const w = menu.offsetWidth
      const h = menu.offsetHeight
      menu.style.left = `${x + w > window.innerWidth ? x - w : x}px`
      menu.style.top = `${y + h > window.innerHeight ? y - h : y}px`
    }

    const onContext = (e: MouseEvent) => {
      if (e.target instanceof Element && e.target.closest('.bw-menu')) return
      const disabledMode = localStorage.getItem('bw-menu') === 'off'
      if (disabledMode && !e.shiftKey) {
        setEnabled(false)
        return // 浏览器原版菜单
      }
      e.preventDefault()
      if (disabledMode && e.shiftKey) {
        setEnabled(true)
      }
      open(e.clientX, e.clientY, disabledMode && e.shiftKey)
    }

    const onClick = (e: MouseEvent) => {
      if (e.target instanceof Element && e.target.closest('.bw-menu')) return
      close()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }

    document.addEventListener('contextmenu', onContext)
    document.addEventListener('click', onClick)
    document.addEventListener('keydown', onKey)
    window.addEventListener('blur', close)
    return () => {
      document.removeEventListener('contextmenu', onContext)
      document.removeEventListener('click', onClick)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('blur', close)
    }
  }, [onSearch, onRandom])

  return (
    <>
      <div ref={menuRef} className="bw-menu" aria-label="自定义右键菜单" />
      <div ref={toastRef} className="bw-toast" role="status" />
    </>
  )
}
