'use client'

/**
 * 社交图标共享模块（前台页脚 + 后台编辑器共用）
 * - 内置图标：仅当条目显式选择预设（icon = "builtin:<key>"）才渲染，绝不按名称自动猜
 * - 内置图标资产：public/icons/ 下的各平台官方 Logo SVG（真实品牌图，非代码绘制），
 *   经 CSS mask 以 currentColor 着色 —— 黑白站点一致性，深浅模式自动反色
 * - 自定义图标：图片 URL（后台上传或外链），灰度化处理保持单色，加载失败回退通用图标
 * - SOCIAL_PRESETS：后台「社交链接」分组的预设芯片，点击即新增一条带内置图标的条目
 */

import { useState } from 'react'

type IconComp = (p: { size?: number }) => React.ReactNode

/** 内置图标资产路径（public/icons/ 下的官方品牌 SVG） */
export const BUILTIN_ICON_ASSETS: Record<string, string> = {
  github: '/icons/github.svg',
  x: '/icons/x.svg',
  twitter: '/icons/x.svg',
  telegram: '/icons/telegram.svg',
  rss: '/icons/rss.svg',
  email: '/icons/mail.svg',
  mail: '/icons/mail.svg',
  bilibili: '/icons/bilibili.svg',
  youtube: '/icons/youtube.svg',
  instagram: '/icons/instagram.svg',
  facebook: '/icons/facebook.svg',
  linkedin: '/icons/linkedin.svg',
  gitlab: '/icons/gitlab.svg',
  twitch: '/icons/twitch.svg',
  discord: '/icons/discord.svg',
  weibo: '/icons/sinaweibo.svg',
  douban: '/icons/douban.svg',
  douyin: '/icons/douyin.svg',
  music: '/icons/music.svg',
  steam: '/icons/steam.svg',
  game: '/icons/device-gamepad.svg',
  dribbble: '/icons/dribbble.svg',
  figma: '/icons/figma.svg',
  slack: '/icons/slack.svg',
  blog: '/icons/book-2.svg',
  web: '/icons/world.svg',
  website: '/icons/world.svg',
  link: '/icons/link.svg',
  camera: '/icons/camera.svg',
  coffee: '/icons/coffee.svg',
  star: '/icons/star.svg',
  heart: '/icons/heart.svg',
  zap: '/icons/bolt.svg',
}

/**
 * 品牌图标渲染：真实 SVG 资产经 CSS mask 以 currentColor 填充。
 * 好处：图形是官方 Logo 真实矢量（非代码绘制近似），颜色始终跟随文本色，深浅模式零适配成本
 */
export function BrandIcon({ src, size = 14 }: { src: string; size?: number }) {
  return (
    <span
      aria-hidden
      style={{
        display: 'inline-block',
        width: size,
        height: size,
        flexShrink: 0,
        backgroundColor: 'currentColor',
        WebkitMask: `url(${src}) no-repeat center / contain`,
        mask: `url(${src}) no-repeat center / contain`,
      }}
    />
  )
}

/** 内置图标映射（icon = "builtin:<key>" 时按 key 渲染；未命中回退通用地球图标） */
export const BUILTIN_ICON_MAP: Record<string, IconComp> = Object.fromEntries(
  Object.entries(BUILTIN_ICON_ASSETS).map(([key, src]) => [
    key,
    ({ size = 14 }) => <BrandIcon src={src} size={size} />,
  ]),
)

/** 通用兜底图标（地球） */
export function GenericIcon({ size = 14 }: { size?: number }) {
  return <BrandIcon src="/icons/world.svg" size={size} />
}

export function builtinIcon(key: string, size = 14): React.ReactNode {
  const asset = BUILTIN_ICON_ASSETS[key.toLowerCase()]
  return asset ? <BrandIcon src={asset} size={size} /> : <GenericIcon size={size} />
}

/**
 * 社交条目图标渲染：
 * builtin: 前缀 → 官方品牌 SVG（mask 着色）；图片 URL → <img>（灰度单色处理，加载失败回退）；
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
