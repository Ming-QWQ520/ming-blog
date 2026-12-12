'use client'

/**
 * 404 页面视图：编号大字 / 标题 / 眉标 / 说明 / 按钮文字 / Logo 全部可由后台自定义
 * 无 Logo 时不再显示默认图标，留空即纯文字排版
 * compact 模式用于后台实时预览与文章内嵌 404（尺寸缩小，布局不变）
 * 未传 onHome 时渲染跳转首页的链接（供服务端 not-found 页使用，无法传函数）
 */
import { ArrowLeft } from 'lucide-react'

interface Props {
  logo?: string
  code?: string
  title?: string
  message?: string
  hint?: string
  buttonText?: string
  onHome?: () => void
  compact?: boolean
}

const DEFAULTS = {
  code: '404',
  title: '页面未找到',
  message: '你访问的页面不存在，可能已被移动或删除。',
  buttonText: '返回首页',
}

export default function NotFoundView({
  logo,
  code,
  title,
  message,
  hint,
  buttonText,
  onHome,
  compact = false,
}: Props) {
  const codeText = (code ?? '').trim() || DEFAULTS.code
  const titleText = (title ?? '').trim() || DEFAULTS.title
  const messageText = (message ?? '').trim() || DEFAULTS.message
  const btnText = (buttonText ?? '').trim() || DEFAULTS.buttonText
  const hintText = (hint ?? '').trim()
  const logoUrl = (logo ?? '').trim()

  return (
    <div
      className={`flex flex-col items-center text-center ${compact ? 'py-12 px-4' : 'py-20 md:py-24'}`}
    >
      {/* Logo：留空不显示任何图标 */}
      {logoUrl && (
        <img
          src={logoUrl}
          alt="站点 Logo"
          className={`${compact ? 'max-h-14 mb-4' : 'max-h-24 mb-7'} max-w-[240px] object-contain`}
        />
      )}

      {hintText && <p className="bw-label mb-3">{hintText}</p>}

      <p
        className={`font-mono font-black leading-none tracking-tighter select-none ${
          compact ? 'text-6xl' : 'text-[5.5rem] md:text-[9rem]'
        }`}
      >
        {codeText}
      </p>

      <h1
        className={`font-black tracking-tight ${compact ? 'text-xl mt-4' : 'text-2xl md:text-3xl mt-6'}`}
      >
        {titleText}
      </h1>
      <p
        className={`text-muted-foreground leading-relaxed ${
          compact ? 'mt-2 max-w-xs' : 'mt-4 max-w-md'
        }`}
      >
        {messageText}
      </p>

      {onHome ? (
        <button
          onClick={onHome}
          className="bw-invert border border-foreground px-6 py-2.5 text-sm font-mono mt-8 flex items-center gap-2"
        >
          <ArrowLeft size={14} aria-hidden /> {btnText}
        </button>
      ) : (
        <a
          href="/"
          className="bw-invert border border-foreground px-6 py-2.5 text-sm font-mono mt-8 flex items-center gap-2"
        >
          <ArrowLeft size={14} aria-hidden /> {btnText}
        </a>
      )}
    </div>
  )
}
