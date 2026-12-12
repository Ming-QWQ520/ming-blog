'use client'

/**
 * 黑白杂志风 Markdown 渲染（默认不渲染内联 HTML，防 XSS）
 * 代码块右上角带复制按钮（悬停显现，点击后短暂显示成功态）
 * h2/h3/h4 渲染时写入锚点 id（与 lib/toc.ts extractHeadings 同一算法），供文章页左侧目录导航跳转
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import type { Components } from 'react-markdown'
import { Check, Copy } from 'lucide-react'
import { headingBase } from '@/lib/toc'

/** 代码块容器：右侧复制按钮，复制正文纯文本 */
function CodeBlock({ children }: { children?: ReactNode }) {
  const preRef = useRef<HTMLPreElement>(null)
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )

  const onCopy = async () => {
    const pre = preRef.current
    if (!pre) return
    const text = pre.innerText.replace(/\n$/, '')
    let ok = false
    try {
      await navigator.clipboard.writeText(text)
      ok = true
    } catch {
      // 非 https / 权限受限：回退选区复制
      try {
        const sel = window.getSelection()
        const range = document.createRange()
        range.selectNodeContents(pre)
        sel?.removeAllRanges()
        sel?.addRange(range)
        ok = document.execCommand('copy')
        sel?.removeAllRanges()
      } catch {
        ok = false
      }
    }
    if (ok) {
      setCopied(true)
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => setCopied(false), 1600)
    }
  }

  return (
    <div className="code-block">
      <pre ref={preRef}>{children}</pre>
      <button
        type="button"
        onClick={onCopy}
        aria-label="复制代码"
        title={copied ? '已复制' : '复制代码'}
        className={`code-copy-btn${copied ? ' copied' : ''}`}
      >
        {copied ? <Check size={14} strokeWidth={3} aria-hidden /> : <Copy size={14} aria-hidden />}
      </button>
    </div>
  )
}

/** 提取 ReactNode 的纯文本（标题内一般是纯文本，偶有行内 code / 加粗） */
function nodeText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(nodeText).join('')
  if (typeof node === 'object' && 'props' in (node as unknown as Record<string, unknown>)) {
    const props = (node as { props?: { children?: ReactNode } }).props
    return nodeText(props?.children)
  }
  return ''
}

export default function MarkdownView({ content }: { content: string }) {
  // 锚点 id 生成：按文档顺序对重复标题追加 -1 / -2 序号（与 extractHeadings 一致）。
  // 每次渲染重置计数 —— ReactMarkdown 单次渲染完整遍历文档，序号在本次渲染内重建；
  // 若按内容变化才重置，滚动等引发的父子重渲染会让计数跨渲染累加，id 漂移导致目录锚点失配
  const occRef = useRef<Map<string, number> | null>(null)
  occRef.current = new Map()
  const idFor = (raw: ReactNode): string => {
    const base = headingBase(nodeText(raw))
    const n = occRef.current?.get(base) ?? 0
    occRef.current?.set(base, n + 1)
    return n === 0 ? base : `${base}-${n}`
  }

  const components: Components = {
    a: (props) => <a {...props} target="_blank" rel="noopener noreferrer" />,
    img: (props) => <img {...props} loading="lazy" alt={props.alt || ''} />,
    pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
    h2: ({ children }) => <h2 id={idFor(children)}>{children}</h2>,
    h3: ({ children }) => <h3 id={idFor(children)}>{children}</h3>,
    h4: ({ children }) => <h4 id={idFor(children)}>{children}</h4>,
  }

  return (
    <div className="bw-prose">
      <ReactMarkdown components={components}>{content}</ReactMarkdown>
    </div>
  )
}
