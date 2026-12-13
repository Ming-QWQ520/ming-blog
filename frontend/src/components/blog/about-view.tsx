'use client'

/**
 * 关于我页面（/about，导航入口，后台「关于页」分组可关）
 * 高度自定义：头像（保持原色）/ 引言 / 自我介绍（Markdown）
 * / 自定义标题区块（标题样式与技术栈区一致，正文 Markdown，后台可增删排序）
 * / 技术栈（名称|说明|图标，图标彩色显示）/ 经历时间线（时间|事件）
 * 时区时钟：后台填「我的时区」即显示当地时间；访问者时区不同时，下方追加一行访问者时间
 */
import { useEffect, useState } from 'react'
import { CalendarDays, Clock, Quote, Wrench } from 'lucide-react'
import { aboutSectionIcon } from '@/lib/about-icons'
import { LANG_ICONS, langIconSrc, matchLangIcon } from '@/lib/lang-icons'
import { BrandIcon } from '@/components/blog/social-icon'
import MarkdownView from '@/components/blog/markdown-view'

interface Skill {
  name: string
  desc: string
  icon: string
}

/** 自定义标题区块：[{ title, icon, body }]，icon 为 lucide 图标名（about-icons 表） */
interface AboutSection {
  title: string
  icon: string
  body: string
}

function parseAboutSections(raw: string | undefined): AboutSection[] {
  const t = (raw || '').trim()
  if (!t) return []
  try {
    const arr: unknown = JSON.parse(t)
    if (!Array.isArray(arr)) return []
    return arr
      .map((o) => {
        const row = (o ?? {}) as Record<string, unknown>
        return {
          title: String(row.title ?? '').trim().slice(0, 40),
          icon: String(row.icon ?? '').trim().slice(0, 30),
          body: String(row.body ?? '').trim().slice(0, 4000),
        }
      })
      .filter((s) => s.title)
  } catch {
    return []
  }
}

/** 技术栈解析：about_skills JSON [{name,desc,icon}] 优先；空回退旧版行式「名称|说明」。
 *  图标三级优先：显式 icon（builtin:lang:* 内置语言图标 / 图片 URL）→ 按名称自动匹配内置语言图标 → 无图标编号 */
function renderSkillIcon(icon: string, name: string): string {
  const matched = matchLangIcon(name)
  return icon || (matched ? `builtin:lang:${matched}` : '')
}

function parseSkills(raw: string | undefined): Skill[] {
  const t = (raw || '').trim()
  if (t) {
    try {
      const arr: unknown = JSON.parse(t)
      if (Array.isArray(arr)) {
        return arr
          .map((o) => {
            const row = (o ?? {}) as Record<string, unknown>
            const name = String(row.name ?? '').trim()
            return {
              name,
              desc: String(row.desc ?? '').trim(),
              icon: renderSkillIcon(String(row.icon ?? '').trim(), name),
            }
          })
          .filter((s) => s.name)
      }
    } catch {
      /* 解析失败走旧版行式 */
    }
  }
  return (raw || '')
    .split('\n')
    .map((line) => {
      const s = line.trim()
      if (!s) return { name: '', desc: '', icon: '' }
      const i = s.indexOf('|')
      const name = i === -1 ? s : s.slice(0, i).trim()
      return {
        name,
        desc: i === -1 ? '' : s.slice(i + 1).trim(),
        icon: renderSkillIcon('', name),
      }
    })
    .filter((s) => s.name)
}

// 行式键值对解析：每行「左侧|右侧」，右侧可空
function parsePairs(raw: string | undefined): { left: string; right: string }[] {
  if (!raw) return []
  return raw
    .split('\n')
    .map((line) => {
      const t = line.trim()
      if (!t) return { left: '', right: '' }
      const i = t.indexOf('|')
      if (i === -1) return { left: t, right: '' }
      return { left: t.slice(0, i).trim(), right: t.slice(i + 1).trim() }
    })
    .filter((r) => r.left !== '' || r.right !== '')
}

/** IANA 时区名是否有效 */
function isValidTz(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

function timeIn(tz: string, now: Date | null): string {
  if (!now) return '--:--:--'
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      hour12: false,
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(now)
  } catch {
    return '--:--:--'
  }
}

interface Props {
  settings: Record<string, string>
  onHome: () => void
}

export default function AboutView({ settings, onHome }: Props) {
  void onHome
  const title = settings.about_title || '关于我'
  const quote = (settings.about_quote || '').trim()
  const avatar = (settings.about_avatar || '').trim()
  const intro = (settings.about_intro || '').trim()
  const skills = parseSkills(settings.about_skills)
  const customSections = parseAboutSections(settings.about_sections)
  const timeline = parsePairs(settings.about_timeline)
  const stackTitle = settings.about_stack_title || '技术栈'
  const timelineTitle = settings.about_timeline_title || '经历'
  const authorName = settings.author_name || title

  // ============ 时区时钟：我的时间 + （时区不同时的）你的时间 ============
  const ownerTz = (settings.about_timezone || '').trim()
  const ownerTzValid = Boolean(ownerTz) && isValidTz(ownerTz)
  const visitorTz =
    typeof window !== 'undefined'
      ? Intl.DateTimeFormat().resolvedOptions().timeZone || ''
      : ''
  // SSR 无 window：时区比较与时间在挂载后计算，避免 hydration 不一致
  const [mounted, setMounted] = useState(false)
  const [now, setNow] = useState<Date | null>(null)
  useEffect(() => {
    const kick = setTimeout(() => {
      setMounted(true)
      setNow(new Date())
    }, 0)
    const t = setInterval(() => setNow(new Date()), 1000)
    return () => {
      clearTimeout(kick)
      clearInterval(t)
    }
  }, [])
  const tzDiff = mounted && visitorTz && ownerTzValid && visitorTz !== ownerTz

  return (
    <div className="max-w-3xl mx-auto px-6 py-14">
      {/* 页首：头像 + 标题 + 引言 */}
      <header className="flex flex-col items-center text-center gap-5">
        {avatar ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={avatar} alt="头像" className="w-24 h-24 md:w-28 md:h-28 object-cover" />
        ) : (
          <span
            aria-hidden
            className="w-24 h-24 md:w-28 md:h-28 bg-foreground text-background flex items-center justify-center text-4xl font-black select-none"
          >
            {authorName.charAt(0).toUpperCase()}
          </span>
        )}
        <div>
          <p className="bw-label">ABOUT · ME</p>
          <h1 className="mt-2 text-3xl md:text-5xl font-black tracking-tight">{title}</h1>
        </div>
        {quote && (
          <p className="flex items-center gap-2 text-muted-foreground text-sm md:text-base max-w-xl leading-relaxed border-l-2 border-foreground pl-4 text-left">
            <Quote size={14} className="shrink-0" aria-hidden />
            {quote}
          </p>
        )}
        {/* 时区时钟：填写了「我的时区」才显示；访问者时区不同时追加一行 */}
        {ownerTzValid && (
          <div className="border border-foreground px-5 py-3.5 flex flex-col items-center gap-1 min-w-[240px]">
            <p className="bw-label flex items-center gap-1.5">
              <Clock size={11} aria-hidden />
              LOCAL TIME
            </p>
            <p className="font-mono text-2xl font-bold tabular-nums leading-none">
              {timeIn(ownerTz, now)}
            </p>
            <p className="bw-label normal-case">{ownerTz} · 我的时间</p>
            {tzDiff && (
              <>
                <span className="h-px w-full bg-input my-1.5" aria-hidden />
                <p className="font-mono text-lg tabular-nums text-muted-foreground leading-none">
                  {timeIn(visitorTz, now)}
                </p>
                <p className="bw-label normal-case">{visitorTz} · 你所在时区</p>
              </>
            )}
          </div>
        )}
      </header>

      <div className="h-px bg-foreground my-12" aria-hidden />

      {/* 自我介绍（Markdown） */}
      {intro && (
        <section aria-label="自我介绍" className="about-intro">
          <MarkdownView content={intro} />
        </section>
      )}

      {/* 自定义标题区块：标题样式与技术栈/经历区一致（lucide 图标 + 黑体标题），正文 Markdown */}
      {customSections.map((sec, i) => {
        const Icon = aboutSectionIcon(sec.icon)
        return (
          <section key={`${sec.title}-${i}`} aria-label={sec.title} className="mt-14">
            <h2 className="flex items-center gap-2.5 text-xl font-black tracking-tight">
              <Icon size={16} aria-hidden />
              {sec.title}
            </h2>
            {sec.body && <MarkdownView content={sec.body} />}
          </section>
        )
      })}

      {/* 技术栈：图标（上传/外链，彩色显示）+ 名称 + 说明 */}
      {skills.length > 0 && (
        <section aria-label="技术栈" className="mt-14">
          <h2 className="flex items-center gap-2.5 text-xl font-black tracking-tight">
            <Wrench size={16} aria-hidden />
            {stackTitle}
            <span className="bw-label ml-2">{skills.length} ITEMS</span>
          </h2>
          <div className="grid sm:grid-cols-2 gap-3 mt-6">
            {skills.map((s, i) => (
              <div key={i} className="bw-invert group border border-foreground p-4 flex items-center gap-3.5">
                {s.icon ? (
                  s.icon.startsWith('builtin:lang:') ? (
                    /* 内置编程语言图标：官方 SVG 经 CSS mask 单色化（黑白一致性，深浅模式自动适配） */
                    <span
                      aria-hidden
                      className="shrink-0 inline-flex items-center justify-center w-8 h-8 border border-foreground/25"
                      title={LANG_ICONS.find((l) => l.key === s.icon.slice(13))?.label || ''}
                    >
                      <BrandIcon src={langIconSrc(s.icon.slice(13))} size={18} />
                    </span>
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={s.icon}
                      alt={`${s.name} 图标`}
                      className="w-8 h-8 object-contain shrink-0"
                    />
                  )
                ) : (
                  <span
                    aria-hidden
                    className="font-mono text-xs opacity-40 shrink-0 tabular-nums w-8 text-center"
                  >
                    {String(i + 1).padStart(2, '0')}
                  </span>
                )}
                <div className="min-w-0">
                  <p className="font-bold text-sm">{s.name}</p>
                  {s.desc && <p className="text-xs text-muted-foreground mt-1 leading-relaxed">{s.desc}</p>}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 经历时间线 */}
      {timeline.length > 0 && (
        <section aria-label="经历" className="mt-14">
          <h2 className="flex items-center gap-2.5 text-xl font-black tracking-tight">
            <CalendarDays size={16} aria-hidden />
            {timelineTitle}
            <span className="bw-label ml-2">TIMELINE</span>
          </h2>
          <ol className="mt-8 relative border-l border-foreground ml-3 space-y-8">
            {timeline.map((t, i) => (
              <li key={i} className="relative pl-8">
                <span
                  aria-hidden
                  className="absolute -left-[6px] top-1.5 w-[11px] h-[11px] bg-background border-2 border-foreground"
                />
                <p className="bw-label">{t.left}</p>
                <p className="mt-1.5 text-sm leading-relaxed whitespace-pre-wrap">{t.right}</p>
              </li>
            ))}
          </ol>
        </section>
      )}

      {!intro && customSections.length === 0 && skills.length === 0 && timeline.length === 0 && (
        <p className="py-16 text-center font-mono text-sm text-muted-foreground border border-dashed border-input px-4">
          这里还很空 —— 到后台「设置 - 关于页」写点什么吧。
        </p>
      )}
    </div>
  )
}
