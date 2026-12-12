'use client'

/**
 * 社交图标共享模块（前台页脚 + 后台编辑器共用）
 * - 显式选择：icon = "builtin:<key>" 时渲染对应内置图标；图片 URL 则渲染 <img>（灰度单色）
 * - 自动匹配（修复「图标未正常显示」）：未显式选择图标时，按名称 + 链接域名猜内置品牌图标
 *   （如 GitHub / Bilibili / RSS / 邮箱），猜不到才回退通用地球图标
 * - 内置图标资产：public/icons/ 下各平台官方 Logo SVG，经 CSS mask 以 currentColor 着色，
 *   黑白站点一致，深浅模式自动反色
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
  wechat: '/icons/wechat.svg',
  qq: '/icons/qq.svg',
  zhihu: '/icons/zhihu.svg',
  douban: '/icons/douban.svg',
  douyin: '/icons/douyin.svg',
  music: '/icons/music.svg',
  netease: '/icons/netease.svg',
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
 * 图形是官方 Logo 真实矢量，颜色始终跟随文本色，深浅模式零适配成本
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

/** 按名称匹配内置品牌图标（大小写 / 分隔不敏感） */
const LABEL_MATCHERS: [RegExp, string][] = [
  [/github/i, 'github'],
  [/\bx\b|twitter|推特/i, 'x'],
  [/telegram|电报|\btg\b/i, 'telegram'],
  [/rss|订阅|feed/i, 'rss'],
  [/mail|email|邮箱|电子邮件|gmail/i, 'email'],
  [/bilibili|哔哩|b站/i, 'bilibili'],
  [/youtube|油管|ytb/i, 'youtube'],
  [/instagram|ins/i, 'instagram'],
  [/linkedin|领英/i, 'linkedin'],
  [/微博|weibo/i, 'weibo'],
  [/微信|wechat|weixin/i, 'wechat'],
  [/\bqq\b/i, 'qq'],
  [/知乎|zhihu/i, 'zhihu'],
  [/豆瓣|douban/i, 'douban'],
  [/抖音|douyin|tiktok/i, 'douyin'],
  [/discord/i, 'discord'],
  [/gitlab/i, 'gitlab'],
  [/facebook|脸书/i, 'facebook'],
  [/twitch/i, 'twitch'],
  [/steam/i, 'steam'],
  [/网易云|netease/i, 'netease'],
  [/dribbble/i, 'dribbble'],
  [/figma/i, 'figma'],
  [/slack/i, 'slack'],
  [/bilibili/i, 'bilibili'],
]

/** 按链接域名匹配内置品牌图标 */
const URL_MATCHERS: [RegExp, string][] = [
  [/github\.com|github\.io|githubusercontent/i, 'github'],
  [/(^|[./@])x\.com|twitter\.com|t\.twitter/i, 'x'],
  [/t\.me|telegram\./i, 'telegram'],
  [/bilibili\.com|b23\.tv|biliapi/i, 'bilibili'],
  [/youtube\.com|youtu\.be/i, 'youtube'],
  [/instagram\.com/i, 'instagram'],
  [/linkedin\.com|lnkd\.in/i, 'linkedin'],
  [/weibo\.com|weibo\.cn/i, 'weibo'],
  [/weixin\.qq\.com|wechat/i, 'wechat'],
  [/\bqq\.com/i, 'qq'],
  [/zhihu\.com/i, 'zhihu'],
  [/douban\.com/i, 'douban'],
  [/douyin\.com|tiktok\.com/i, 'douyin'],
  [/discord\.(gg|com|net)/i, 'discord'],
  [/gitlab\.com/i, 'gitlab'],
  [/facebook\.com|fb\.com/i, 'facebook'],
  [/twitch\.tv/i, 'twitch'],
  [/steamcommunity\.com|steampowered/i, 'steam'],
  [/music\.163\.com/i, 'netease'],
  [/dribbble\.com/i, 'dribbble'],
  [/figma\.com/i, 'figma'],
  [/slack\.com/i, 'slack'],
  [/mailto:|@/i, 'email'],
  [/\/rss\.xml|\/rss|\/feed|rss/i, 'rss'],
]

/** 未显式选择图标时：先按名称猜，再按链接域名猜；均未命中返回 null（走通用地球） */
export function guessBuiltinIcon(label: string, url: string): string | null {
  for (const [re, key] of LABEL_MATCHERS) {
    if (re.test(label)) return key
  }
  if (url) {
    for (const [re, key] of URL_MATCHERS) {
      if (re.test(url)) return key
    }
  }
  return null
}

/**
 * 社交条目图标渲染：
 * builtin: 前缀 → 官方品牌 SVG（mask 着色）；图片 URL → <img>（灰度单色，加载失败回退）；
 * 未选择 → 按名称 / 链接自动匹配品牌图标（保持「图标正常显示」）；仍无 → 通用地球图标
 */
export function SocialIcon({ entry, size = 14 }: { entry: { label?: string; icon?: string; url?: string }; size?: number }) {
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
  const guessed = guessBuiltinIcon(entry.label || '', entry.url || '')
  if (guessed) return <>{builtinIcon(guessed, size)}</>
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
  { label: '微信', icon: 'builtin:wechat' },
  { label: 'QQ', icon: 'builtin:qq' },
  { label: '知乎', icon: 'builtin:zhihu' },
  { label: '网易云音乐', icon: 'builtin:netease' },
  { label: 'Discord', icon: 'builtin:discord' },
  { label: '博客 / 网站', icon: 'builtin:web' },
]
