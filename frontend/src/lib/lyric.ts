/**
 * 歌词解析（前台）：yrc 逐字歌词 / lrc 行级歌词 → 统一 LyricLine[]
 * - 有 yrc 强制使用 yrc（每字带 start/duration，驱动擦除逐字动画）
 * - 无 yrc 回退 lrc（整行按「行起点 → 下一行起点」时长做整行擦除）
 * - tlyric 翻译按行时间（取整到 10ms）对齐合并
 */

export interface LyricWord {
  /** 字/词开始时间（秒） */
  start: number
  /** 持续时长（秒） */
  duration: number
  text: string
}

export interface LyricLine {
  /** 行开始时间（秒） */
  time: number
  text: string
  translation?: string
  /** 逐字数据（仅 yrc） */
  words?: LyricWord[]
  /** 行结束时间（秒）：下一行起点；末行取 +8s（用于 lrc 整行擦除时长与间奏判断） */
  end: number
}

export interface LyricSource {
  yrc?: string
  lrc?: string
  tlyric?: string
}

/** 解析 yrc：[行开始ms,行时长ms](字开始ms,字时长ms,0)字(…)字… */
export function parseYrcLines(yrcText: string): LyricLine[] {
  const lines: LyricLine[] = []
  for (const raw of yrcText.split('\n')) {
    const m = raw.match(/^\[(\d+),(\d+)\]/)
    if (!m) continue
    const startTime = parseInt(m[1], 10) / 1000
    const words: LyricWord[] = []
    const wordRe = /\((\d+),(\d+),\d+\)([^(]+)/g
    let wm: RegExpExecArray | null
    let fullText = ''
    while ((wm = wordRe.exec(raw)) !== null) {
      const wStart = parseInt(wm[1], 10) / 1000
      const wDur = parseInt(wm[2], 10) / 1000
      const wText = wm[3]
      words.push({ start: wStart, duration: wDur, text: wText })
      fullText += wText
    }
    if (words.length > 0) {
      lines.push({ time: startTime, text: fullText.trim(), words, end: 0 })
    }
  }
  return lines.sort((a, b) => a.time - b.time)
}

/** 解析 lrc：[mm:ss.xx]文本；一行可带多个时间戳；合并 tlyric 翻译 */
export function parseLrcLines(lrcText: string, tlyricText?: string): LyricLine[] {
  const timeRe = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g
  const metaRe = /^\[(ti|ar|al|by|offset|kana|re|ve):.*\]$/i

  const trans = new Map<number, string>()
  if (tlyricText) {
    for (const raw of tlyricText.split('\n')) {
      if (!raw || metaRe.test(raw.trim())) continue
      timeRe.lastIndex = 0
      const stamps: number[] = []
      let m: RegExpExecArray | null
      let rest = raw
      while ((m = timeRe.exec(raw)) !== null) {
        const t = lrcStampToSec(m)
        if (t !== null) stamps.push(t)
      }
      rest = raw.replace(timeRe, '').trim()
      if (!rest || stamps.length === 0) continue
      for (const t of stamps) trans.set(Math.round(t * 100), rest)
    }
  }

  const lines: LyricLine[] = []
  for (const raw of lrcText.split('\n')) {
    const trimmed = raw.trim()
    if (!trimmed || metaRe.test(trimmed)) continue
    timeRe.lastIndex = 0
    const stamps: number[] = []
    let m: RegExpExecArray | null
    while ((m = timeRe.exec(trimmed)) !== null) {
      const t = lrcStampToSec(m)
      if (t !== null) stamps.push(t)
    }
    const text = trimmed.replace(timeRe, '').trim()
    if (stamps.length === 0) continue
    if (!text) continue
    for (const t of stamps) {
      lines.push({ time: t, text, end: 0 })
    }
  }
  lines.sort((a, b) => a.time - b.time)
  // 去重（多时间戳同行展开后可能出现同刻重复）
  const deduped = lines.filter((l, i) => i === 0 || l.time !== lines[i - 1].time || l.text !== lines[i - 1].text)
  // 合并翻译：精确 10ms 键优先，其次 3s 内最近邻
  for (const l of deduped) {
    const exact = trans.get(Math.round(l.time * 100))
    if (exact) {
      l.translation = exact
      continue
    }
    let best: string | undefined
    let bestDiff = 3.0
    for (const [k, v] of trans) {
      const diff = Math.abs(k / 100 - l.time)
      if (diff < bestDiff) {
        bestDiff = diff
        best = v
      }
    }
    if (best) l.translation = best
  }
  return deduped
}

function lrcStampToSec(m: RegExpExecArray): number | null {
  const min = parseInt(m[1], 10)
  const sec = parseInt(m[2], 10)
  const fracRaw = m[3] ?? '0'
  const frac = parseInt(fracRaw, 10) / Math.pow(10, fracRaw.length)
  if (Number.isNaN(min) || Number.isNaN(sec)) return null
  return min * 60 + sec + frac
}

/** 统一入口：有 yrc 用 yrc，无则回退 lrc；补全每行 end 时间 */
export function buildLyrics(src: LyricSource): { lines: LyricLine[]; mode: 'yrc' | 'lrc' | 'none' } {
  const yrcLines = src.yrc?.trim() ? parseYrcLines(src.yrc) : []
  if (yrcLines.length > 0) {
    attachEnds(yrcLines)
    mergeTranslations(yrcLines, src.tlyric)
    return { lines: yrcLines, mode: 'yrc' }
  }
  const lrcLines = src.lrc?.trim() ? parseLrcLines(src.lrc, src.tlyric) : []
  if (lrcLines.length > 0) {
    attachEnds(lrcLines)
    return { lines: lrcLines, mode: 'lrc' }
  }
  return { lines: [], mode: 'none' }
}

function attachEnds(lines: LyricLine[]) {
  for (let i = 0; i < lines.length; i++) {
    const next = lines[i + 1]
    lines[i].end = next ? next.time : lines[i].time + 8
  }
}

/** yrc 行合并 tlyric 翻译：10ms 键精确对齐，其次 3s 内最近邻 */
function mergeTranslations(lines: LyricLine[], tlyric?: string) {
  if (!tlyric?.trim()) return
  const trans = new Map<number, string>()
  const timeRe = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g
  for (const raw of tlyric.split('\n')) {
    const stamps: number[] = []
    let m: RegExpExecArray | null
    while ((m = timeRe.exec(raw)) !== null) {
      const t = lrcStampToSec(m)
      if (t !== null) stamps.push(t)
    }
    const text = raw.replace(timeRe, '').trim()
    if (!text || stamps.length === 0) continue
    for (const t of stamps) trans.set(Math.round(t * 100), text)
  }
  if (trans.size === 0) return
  for (const l of lines) {
    const exact = trans.get(Math.round(l.time * 100))
    if (exact) {
      l.translation = exact
      continue
    }
    let best: string | undefined
    let bestDiff = 3.0
    for (const [k, v] of trans) {
      const diff = Math.abs(k / 100 - l.time)
      if (diff < bestDiff) {
        bestDiff = diff
        best = v
      }
    }
    if (best) l.translation = best
  }
}
