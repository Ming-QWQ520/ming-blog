'use client'

/**
 * 文章编辑器：Markdown 编辑 + 左右分屏实时预览 + .md 文件上传 + Ctrl/Cmd+S 保存
 */
import { useEffect, useRef, useState } from 'react'
import { Eye, Loader2, PencilLine, Upload } from 'lucide-react'
import MarkdownView from './markdown-view'
import { apiFetch, ApiError } from '@/lib/api-client'
import type { ArticleFull, ArticleMeta } from '@/types'

export interface EditorArticle {
  id?: string
  title: string
  pageTitle: string
  slug: string
  category: string
  tags: string
  summary: string
  content: string
  published: boolean
}

interface Props {
  initial: EditorArticle
  onCancel: () => void
  onSaved: () => void
}

const EMPTY: EditorArticle = {
  title: '',
  pageTitle: '',
  slug: '',
  category: '',
  tags: '',
  summary: '',
  content: '',
  published: true,
}

const inputCls =
  'w-full bg-transparent border border-input px-3 py-2.5 text-sm outline-none focus:border-foreground transition-colors'

export default function AdminEditor({ initial, onCancel, onSaved }: Props) {
  const [form, setForm] = useState<EditorArticle>(initial)
  const [preview, setPreview] = useState(false)
  const [msg, setMsg] = useState('')
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const isEdit = !!initial.id

  const set = <K extends keyof EditorArticle>(k: K, v: EditorArticle[K]) =>
    setForm((f) => ({ ...f, [k]: v }))

  // 上传 .md 文件后填充表单
  const onUpload = async (file: File) => {
    setMsg('')
    setUploading(true)
    const fd = new FormData()
    fd.append('file', file)
    try {
      const d = await apiFetch<{ title: string; content: string; chars: number }>('/api/upload-md', {
        method: 'POST',
        formData: fd,
      })
      setForm((f) => ({
        ...f,
        title: f.title || d.title,
        content: d.content,
      }))
      setMsg(`已解析「${d.title}」（${d.chars} 字符）`)
    } catch (err) {
      setMsg(err instanceof ApiError ? err.message : '上传失败')
    } finally {
      setUploading(false)
    }
  }

  const save = async () => {
    if (!form.title.trim()) {
      setMsg('标题不能为空')
      return
    }
    const slug = form.slug.trim()
    if (slug && !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(slug)) {
      setMsg('链接名称只能使用字母、数字、中划线、下划线，以字母或数字开头，最长 64 字符')
      return
    }
    setSaving(true)
    setMsg('')
    try {
      const url = isEdit ? `/api/articles/${initial.id}` : '/api/articles'
      await apiFetch<ArticleMeta>(url, {
        method: isEdit ? 'PUT' : 'POST',
        body: { ...form, slug },
      })
      onSaved()
    } catch (err) {
      setMsg(err instanceof ApiError ? err.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const contentCls =
    'w-full bg-transparent border border-input p-5 text-sm font-mono leading-relaxed outline-none focus:border-foreground transition-colors resize-none'

  // Ctrl/Cmd + S 快捷保存（避免误触浏览器保存）
  const saveRef = useRef(save)
  saveRef.current = save
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        saveRef.current()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div>
      {/* 顶部：标题 + 操作 */}
      <div className="flex flex-wrap items-center justify-between gap-4 mb-2">
        <p className="bw-label">{isEdit ? 'EDITING ARTICLE' : 'NEW ARTICLE'}</p>
        <div className="flex gap-2">
          <button
            onClick={() => setPreview((p) => !p)}
            className="bw-invert border border-foreground px-4 py-2 text-sm font-mono flex items-center gap-2"
            aria-pressed={preview}
          >
            {preview ? (
              <>
                <PencilLine size={14} aria-hidden /> 继续编辑
              </>
            ) : (
              <>
                <Eye size={14} aria-hidden /> 实时预览
              </>
            )}
          </button>
          <button onClick={onCancel} className="bw-invert border border-foreground px-4 py-2 text-sm font-mono">
            返回
          </button>
          <button
            onClick={save}
            disabled={saving}
            title="快捷键 Ctrl / Cmd + S"
            className="bw-invert border border-foreground bg-foreground text-background px-6 py-2 text-sm font-mono disabled:opacity-50 flex items-center gap-2"
          >
            {saving && <Loader2 size={14} className="animate-spin" aria-hidden />}
            {saving ? '保存中…' : '保存'}
          </button>
        </div>
      </div>

      {/* 大标题输入 */}
      <input
        className="w-full bg-transparent text-2xl md:text-3xl font-black tracking-tight outline-none border-b border-foreground pb-4 pt-2 placeholder:text-muted-foreground/40"
        value={form.title}
        onChange={(e) => set('title', e.target.value)}
        placeholder="在此输入文章标题"
      />

      {/* 元信息 */}
      <div className="grid md:grid-cols-3 gap-4 mt-5">
        <div>
          <label className="bw-label block mb-1.5">分类</label>
          <input
            className={inputCls}
            value={form.category}
            onChange={(e) => set('category', e.target.value)}
            placeholder="如：开发 / 设计 / 随笔"
          />
        </div>
        <div>
          <label className="bw-label block mb-1.5">标签（逗号分隔）</label>
          <input
            className={inputCls}
            value={form.tags}
            onChange={(e) => set('tags', e.target.value)}
            placeholder="Next.js, 设计"
          />
        </div>
        <div className="flex items-end gap-3">
          <label className="flex items-center gap-2 text-sm cursor-pointer select-none pb-2.5">
            <input
              type="checkbox"
              checked={form.published}
              onChange={(e) => set('published', e.target.checked)}
              className="w-4 h-4 accent-black dark:accent-white"
            />
            立即发布
          </label>
          <button
            onClick={() => fileRef.current?.click()}
            disabled={uploading}
            className="bw-invert border border-foreground px-4 py-2.5 text-sm font-mono ml-auto flex items-center gap-2 disabled:opacity-50"
          >
            {uploading ? (
              <Loader2 size={14} className="animate-spin" aria-hidden />
            ) : (
              <Upload size={14} aria-hidden />
            )}
            {uploading ? '解析中…' : '上传 .md 文件'}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".md,.markdown"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) onUpload(f)
              e.target.value = ''
            }}
          />
        </div>
      </div>

      {/* 链接名称与网页标题 */}
      <div className="grid md:grid-cols-2 gap-4 mt-4">
        <div>
          <label className="bw-label block mb-1.5">链接名称（自定义文章端点，留空用文章 ID）</label>
          <div className="flex items-stretch border border-input focus-within:border-foreground transition-colors">
            <span className="px-3 flex items-center border-r border-input bg-muted/50 font-mono text-xs shrink-0 text-muted-foreground">
              /posts/
            </span>
            <input
              className="flex-1 min-w-0 bg-transparent px-3 py-2.5 text-sm font-mono outline-none"
              value={form.slug}
              onChange={(e) => set('slug', e.target.value)}
              placeholder="如：rebuild-blog-with-nextjs"
              aria-label="文章链接名称"
            />
          </div>
          <p className="bw-label mt-1.5 normal-case">字母 / 数字 / 中划线 / 下划线，最长 64 字符</p>
        </div>
        <div>
          <label className="bw-label block mb-1.5">网页标题（浏览器标签页 / SEO，留空用文章标题）</label>
          <input
            className={inputCls}
            value={form.pageTitle}
            onChange={(e) => set('pageTitle', e.target.value)}
            placeholder="留空则使用文章标题"
            aria-label="网页标题"
          />
        </div>
      </div>

      {/* 摘要 */}
      <div className="mt-4">
        <label className="bw-label block mb-1.5">摘要</label>
        <textarea
          className={`${inputCls} h-16 resize-none`}
          value={form.summary}
          onChange={(e) => set('summary', e.target.value)}
          placeholder="显示在列表页的一句话摘要"
        />
      </div>

      {/* 正文 + 分屏预览 */}
      <div className="mt-5">
        <p className="bw-label mb-2">正文（MARKDOWN）</p>
        <div className={preview ? 'grid lg:grid-cols-2 gap-4' : ''}>
          <textarea
            className={`${contentCls} h-[52vh]`}
            value={form.content}
            onChange={(e) => set('content', e.target.value)}
            placeholder="# 标题&#10;&#10;正文内容…"
          />
          {preview && (
            <div className="border border-foreground p-6 h-[52vh] overflow-y-auto">
              <p className="text-2xl font-black mb-4">{form.title || '无标题'}</p>
              <MarkdownView content={form.content || '*暂无内容*'} />
            </div>
          )}
        </div>
      </div>

      {msg && <p className="mt-4 font-mono text-sm border-l-2 border-foreground pl-3">{msg}</p>}
    </div>
  )
}

export { EMPTY as EMPTY_ARTICLE }
