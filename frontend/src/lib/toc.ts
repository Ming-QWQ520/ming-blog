/**
 * 文章目录（TOC）共享逻辑：Markdown 标题提取 + 锚点 id 生成
 * - extractHeadings：从 Markdown 源码解析 h2/h3/h4（跳过代码块内的 # 行），生成与渲染一致的锚点
 * - headingBase / headingIdFor：同一条 id 生成算法被 MarkdownView（渲染侧）与 extractHeadings（解析侧）
 *   共用 —— 渲染按文档顺序对重复标题追加 -1 / -2 序号，两侧算法完全一致才能对上锚点
 */

export interface TocHeading {
  level: 2 | 3 | 4
  /** 去除行内标记后的纯文本（用于目录展示） */
  text: string
  /** 与 MarkdownView 渲染时一致的 DOM 锚点 id */
  id: string
}

/** 标题基础 id：小写化、空白折叠为中划线、剔除会影响选择器的字符（保留中日文等直接可用字符） */
export function headingBase(text: string): string {
  const base = text
    .trim()
    .toLowerCase()
    .replace(/[\s]+/g, '-')
    .replace(/[!"#$%&'()*+,./:;<=>?@[\\\]^`{|}~]/g, '')
  return base || 'section'
}

/**
 * 从 Markdown 提取目录（h2 / h3 / h4）。
 * 围栏代码块（``` 或 ~~~）内的 # 行一律跳过；行内标记（**、`、链接）剔除后作为目录文字。
 */
export function extractHeadings(markdown: string): TocHeading[] {
  if (!markdown) return []
  const lines = markdown.split('\n')
  const out: TocHeading[] = []
  const occ = new Map<string, number>()
  let fence: string | null = null

  for (const line of lines) {
    // 围栏开合跟踪：``` 与 ~~~ 均支持（含带语言标注的 ```ts）
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/)
    if (fenceMatch) {
      const marker = fenceMatch[1][0]
      if (!fence) fence = marker
      else if (fence === marker) fence = null
      continue
    }
    if (fence) continue

    const m = line.match(/^(#{2,4})\s+(.+?)\s*#*\s*$/)
    if (!m) continue
    const level = m[1].length as 2 | 3 | 4
    const text = stripInline(m[2])
    if (!text) continue

    const base = headingBase(text)
    const n = occ.get(base) ?? 0
    occ.set(base, n + 1)
    out.push({ level, text, id: n === 0 ? base : `${base}-${n}` })
  }
  return out
}

/** 剔除行内 Markdown 标记：加粗 / 行内代码 / 链接只留文字 / 转义符 */
function stripInline(s: string): string {
  return s
    .replace(/\\([\\`*_{}\[\]()#+\-.!])/g, '$1')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_~`]+([^*_~`]+)[*_~`]+/g, '$1')
    .replace(/[*_~`]/g, '')
    .trim()
}
