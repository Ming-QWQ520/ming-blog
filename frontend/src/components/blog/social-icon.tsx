'use client'

/**
 * 社交图标共享模块（前台页脚 + 后台编辑器共用）—— 内联 SVG 版
 *
 * 修复「社交链接中的图标未正常显示」：
 * - 旧方案：<span> CSS mask url(/icons/xx.svg) + backgroundColor —— mask 图像受 CSP /
 *   浏览器兼容 / 缓存影响，mask 不加载时表现为整块色板（图标空白）；
 * - 新方案：lib/brand-icons.ts 内联真实品牌 SVG 矢量，渲染 <svg fill="currentColor">，
 *   颜色跟随文本色（黑白站点深浅模式零适配），无任何外部请求，必定渲染；
 * - 内置图标：仅当条目显式选择预设（icon = "builtin:<key>"）才渲染，绝不按名称自动猜；
 * - 自定义图标：图片 URL（后台上传或外链），灰度化处理保持单色，加载失败回退通用图标。
 */

import { useState } from 'react'
import { BRAND_ICONS } from '@/lib/brand-icons'

/** 内置图标键 → 内联 SVG 定义映射（builtin:<key> 渲染真实品牌矢量） */
export const BUILTIN_ICON_ASSETS: Record<string, string> = Object.fromEntries(
  Object.keys(BRAND_ICONS).map((k) => [k, k]),
)

/** 品牌图标渲染：内联 SVG + currentColor 着色（黑白一致、深浅模式自动反色） */
export function BrandIcon({ name, size = 14 }: { name: string; size?: number }) {
  const def = BRAND_ICONS[name] ?? BRAND_ICONS.world
  if (!def) return null
  return (
    <svg
      aria-hidden
      focusable="false"
      viewBox={def.viewBox}
      width={size}
      height={size}
      fill="currentColor"
      style={{ flexShrink: 0, display: 'inline-block', verticalAlign: '-0.12em' }}
      dangerouslySetInnerHTML={{ __html: def.inner }}
    />
  )
}

/** 通用兜底图标（地球） */
export function GenericIcon({ size = 14 }: { size?: number }) {
  return <BrandIcon name="world" size={size} />
}

export function builtinIcon(key: string, size = 14): React.ReactNode {
  const k = key.toLowerCase()
  return BRAND_ICONS[k] ? <BrandIcon name={k} size={size} /> : <GenericIcon size={size} />
}

/**
 * 社交条目图标渲染：
 * builtin: 前缀 → 内联品牌 SVG；图片 URL → <img>（灰度单色处理，加载失败回退）；
 * 其余（未选择预设、未上传图标）→ 通用地球图标，不再按名称自动猜
 */
export function SocialIcon({ entry, size = 14 }: { entry: { label?: string; icon?: string }; size?: number }) {
  const [broken, setBroken] = useState(false)
  const icon = (entry.icon || '').trim()
  // 图标地址变化时重置加载失败状态（渲染期调整状态，官方推荐模式）
  const [prevIcon, setPrevIcon] = useState(icon)
  if (prevIcon !== icon) {
    setPrevIcon(icon)
    if (broken) setBroken(false)
  }

  if (icon.startsWith('builtin:')) {
    return <>{builtinIcon(icon.slice(8), size)}</>
  }
  if (icon && !broken) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={icon}
        alt=""
        aria-hidden
        onError={() => setBroken(true)}
        className="object-contain"
        style={{ width: size, height: size, filter: 'grayscale(1) contrast(1.05)' }}
      />
    )
  }
  return <GenericIcon size={size} />
}

/** 后台社交预设芯片：自带官方品牌图标平台，点击才新增条目（用户选择后才显示图标） */
export const SOCIAL_PRESETS: { label: string; icon: string }[] = [
  { label: 'GitHub', icon: 'builtin:github' },
  { label: 'X / Twitter', icon: 'builtin:x' },
  { label: 'Telegram', icon: 'builtin:telegram' },
  { label: 'RSS 订阅', icon: 'builtin:rss' },
  { label: '邮箱', icon: 'builtin:email' },
  { label: 'Bilibili', icon: 'builtin:bilibili' },
  { label: 'YouTube', icon: 'builtin:youtube' },
  { label: 'Instagram', icon: 'builtin:instagram' },
  { label: 'LinkedIn', icon: 'builtin:linkedin' },
  { label: '微博', icon: 'builtin:weibo' },
  { label: 'Discord', icon: 'builtin:discord' },
  { label: '博客 / 网站', icon: 'builtin:web' },
]
