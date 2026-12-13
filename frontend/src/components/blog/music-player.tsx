'use client'

/**
 * 独立悬浮音乐播放器（固定左下角，与「回到顶部」按键平行）：
 * - 折叠态：方形黑白悬浮球（黑描边 + 主题底色，与回顶键同规格 40px），中心为歌曲封面
 *   （无封面回退碟片符号；播放中旋转），不用音符符号
 * - hover 悬浮球：上方浮现歌曲信息卡（方形封面 + 曲名 · 歌手），移开即收起
 * - 展开态：黑白描边卡片 = 封面 + 曲名·歌手 + 歌词/歌单双标签页（yrc 逐字擦除 / lrc 整行擦除 / 曲目列表）
 *   + 可点击进度条（拖动跳播）+ 控制（上一首/播放/下一首/播放模式）+ 音量（静音 + 滑杆）
 * - 开 / 关带缩放浮入浮出动画（280ms，弹性曲线，左下角为变换原点）
 * 歌词：经后端代理 /api/music/lyric 拉取（有 yrc 强制 yrc，无则回退 lrc）；逐字擦除由 CSS 动画驱动。
 * 播放与全部音乐逻辑在 Go 后端（/api/music/stream/:id），前端只做渲染；Cookie 永不出服务端。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Disc3, ListMusic, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Volume2, VolumeX, X } from 'lucide-react'
import { buildLyrics, type LyricLine } from '@/lib/lyric'
import { fetchLyric } from '@/lib/music-api'
import type { MusicTrack } from '@/types'

// 曲目类型复用前后端契约：无 url 字段 —— 播放直链由 blog-app 经第三方 API 实时解析
export type { MusicTrack }

/** 播放模式：列表循环 / 单曲循环 / 随机（与 blog-app 音频引擎共用） */
export type PlayMode = 'list' | 'one' | 'shuffle'

export const PLAY_MODES: Array<{ key: PlayMode; label: string; icon: typeof Repeat }> = [
  { key: 'list', label: '列表循环', icon: Repeat },
  { key: 'one', label: '单曲循环', icon: Repeat1 },
  { key: 'shuffle', label: '随机播放', icon: Shuffle },
]

function fmt(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00'
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

type Props = {
  track: MusicTrack
  playing: boolean
  time: number
  dur: number
  notice: string
  /** 全部曲目（歌单面板） */
  tracks: MusicTrack[]
  /** 当前曲目下标 */
  trackIdx: number
  /** 音量 0-1 */
  volume: number
  /** 静音 */
  muted: boolean
  /** 播放模式 */
  mode: PlayMode
  onToggle: () => void
  onSkip: (delta: number) => void
  /** 歌词行点击 / 进度条拖动跳播（秒） */
  onSeek?: (sec: number) => void
  /** 音量调节（0-1） */
  onVolume?: (v: number) => void
  /** 静音切换 */
  onToggleMute?: () => void
  /** 切换播放模式（列表循环 → 单曲循环 → 随机） */
  onCycleMode?: () => void
  /** 歌单面板点歌 */
  onSelectTrack?: (i: number) => void
}

/** 当前音频时间：优先直接读 audio 单例（rAF 精度），回退 props.time */
function audioTime(fallback: number): number {
  if (typeof document !== 'undefined') {
    const a = document.querySelector('audio')
    if (a && a.isConnected && Number.isFinite(a.currentTime)) return a.currentTime
  }
  return fallback
}

export default function StandaloneMusic({
  track,
  playing,
  time,
  dur,
  notice,
  tracks,
  trackIdx,
  volume,
  muted,
  mode,
  onToggle,
  onSkip,
  onSeek,
  onVolume,
  onToggleMute,
  onCycleMode,
  onSelectTrack,
}: Props) {
  const [open, setOpen] = useState(false)
  const [shown, setShown] = useState(false) // 展开/收起动画状态：挂载后下一帧置 true 触发过渡
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // 面板标签页：歌词 / 歌单
  const [tab, setTab] = useState<'lyric' | 'list'>('lyric')
  // 拖动进度时的临时时间（拖动中显示临时值，松手回跳真实进度）
  const [seeking, setSeeking] = useState<number | null>(null)
  const barRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    return () => {
      if (closeTimer.current) clearTimeout(closeTimer.current)
    }
  }, [])

  const openPanel = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current)
    setOpen(true)
    // 双 rAF 确保先以隐藏态挂载，再切到显示态，过渡动画才生效
    requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)))
  }

  const closePanel = () => {
    setShown(false)
    if (closeTimer.current) clearTimeout(closeTimer.current)
    closeTimer.current = setTimeout(() => setOpen(false), 280)
  }

  const effTime = seeking ?? time
  const pct = dur > 0 ? Math.min(100, (effTime / dur) * 100) : 0

  // 进度条点击 / 拖动跳播：按指针相对位置换算秒
  const seekFromPointer = (clientX: number) => {
    const bar = barRef.current
    if (!bar || dur <= 0) return
    const rect = bar.getBoundingClientRect()
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
    return ratio * dur
  }
  const onBarDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!onSeek || dur <= 0) return
    const t = seekFromPointer(e.clientX)
    if (t === undefined) return
    setSeeking(t)
    const onMove = (ev: PointerEvent) => {
      const v = seekFromPointer(ev.clientX)
      if (v !== undefined) setSeeking(v)
    }
    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      const v = seekFromPointer(ev.clientX)
      setSeeking(null)
      const target = v ?? t
      if (target !== undefined) onSeek(target)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  // ============ 歌词：切歌拉取（内存缓存），yrc 优先 ============
  const [lyrics, setLyrics] = useState<{ lines: LyricLine[]; mode: 'yrc' | 'lrc' | 'none' }>({ lines: [], mode: 'none' })
  const lyricCacheRef = useRef<Map<number, { lines: LyricLine[]; mode: 'yrc' | 'lrc' | 'none' }>>(new Map())
  const [lyricEpoch, setLyricEpoch] = useState(0) // 换歌词后强制重建逐字动画

  useEffect(() => {
    const id = track.id
    if (!id) {
      setLyrics({ lines: [], mode: 'none' })
      return
    }
    const cached = lyricCacheRef.current.get(id)
    if (cached) {
      setLyrics(cached)
      setLyricEpoch((e) => e + 1)
      return
    }
    let alive = true
    setLyrics({ lines: [], mode: 'none' })
    fetchLyric(id)
      .then((d) => {
        if (!alive) return
        const parsed = buildLyrics({ yrc: d.yrc, lrc: d.lrc, tlyric: d.tlyric })
        lyricCacheRef.current.set(id, parsed)
        setLyrics(parsed)
        setLyricEpoch((e) => e + 1)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [track.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // ============ 活动行跟踪：rAF 直接读 audio 时间（比 timeupdate 更细腻，擦除起步不迟到） ============
  const [activeIdx, setActiveIdx] = useState(-1)
  const lastTickRef = useRef(0)
  const seekEpochRef = useRef(0) // seek 时重建逐字动画，使负延迟重新对齐
  const lyricsRef = useRef<{ lines: LyricLine[]; mode: 'yrc' | 'lrc' | 'none' }>(lyrics)

  useEffect(() => {
    if (!open || tab !== 'lyric') return
    let raf = 0
    const tick = () => {
      const t = audioTime(time)
      const lines = lyricsRef.current.lines
      let idx = -1
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].time <= t + 0.02) idx = i
        else break
      }
      setActiveIdx((prev) => {
        if (prev === idx) return prev
        return idx
      })
      // seek 检测：时间跳变 > 0.6s → 重建动画（负延迟重新对齐当前进度）
      if (Math.abs(t - lastTickRef.current) > 0.6) seekEpochRef.current += 1
      lastTickRef.current = t
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [open, tab]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    lyricsRef.current = lyrics
    setActiveIdx(-1)
    setLyricEpoch((e) => e + 1)
  }, [lyrics])

  // 行激活 / seek：逐字动画参数（负延迟 = 已唱部分）；重建 epoch 换行时重启动画
  const lineEpoch = lyricEpoch * 100000 + seekEpochRef.current + Math.max(0, activeIdx)
  const activeLine: LyricLine | null = activeIdx >= 0 ? lyrics.lines[activeIdx] ?? null : null

  // 自动滚动：活动行居中（用户滚轮 2s 内不抢滚动）
  const lyricBoxRef = useRef<HTMLDivElement | null>(null)
  const activeLineRef = useRef<HTMLDivElement | null>(null)
  const userScrollUntilRef = useRef(0)
  useEffect(() => {
    const box = lyricBoxRef.current
    const line = activeLineRef.current
    if (!box || !line || activeIdx < 0) return
    if (Date.now() < userScrollUntilRef.current) return
    const top = line.offsetTop - box.clientHeight / 2 + line.clientHeight / 2
    box.scrollTo({ top, behavior: 'smooth' })
  }, [activeIdx, open])

  const hasLyrics = lyrics.mode !== 'none' && lyrics.lines.length > 0

  // 逐字 span 参数：yrc 每字一个 span；lrc 整行一个 span（dur = 行长，delay = 已唱偏移）
  const wordsOf = useMemo(() => {
    if (!activeLine) return []
    const now = audioTime(time)
    if (activeLine.words && activeLine.words.length > 0) {
      return activeLine.words.map((w) => ({
        text: w.text,
        dur: Math.max(0, w.duration) * 1000,
        delay: -(now - w.start) * 1000,
      }))
    }
    // lrc 整行擦除
    return [
      {
        text: activeLine.text,
        dur: Math.max(400, (activeLine.end - activeLine.time) * 1000),
        delay: -(now - activeLine.time) * 1000,
      },
    ]
  }, [activeLine, lineEpoch]) // eslint-disable-line react-hooks/exhaustive-deps

  const modeMeta = PLAY_MODES.find((m) => m.key === mode) ?? PLAY_MODES[0]
  const ModeIcon = modeMeta.icon
  const VolIcon = muted || volume === 0 ? VolumeX : Volume2

  return (
    <>
      {/* 折叠态：方形悬浮球（中心为歌曲封面，无封面回退碟片符号；hover 上方浮现歌曲信息卡） */}
      <button
        onClick={open ? closePanel : openPanel}
        className={`music-ball ${open ? 'music-ball--open' : ''}`}
        aria-label={open ? '收起音乐播放器' : '打开音乐播放器'}
        aria-expanded={open}
        title={`${track.name} — ${track.artist}`}
      >
        {track.cover ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={track.cover}
            alt=""
            draggable={false}
            className={`music-ball-cover ${playing && !open ? 'disc-icon--spin' : ''}`}
          />
        ) : (
          <Disc3
            size={22}
            strokeWidth={1.5}
            className={`disc-icon ${playing && !open ? 'disc-icon--spin' : ''}`}
            aria-hidden
          />
        )}
        {/* hover 信息卡：方形封面 + 曲名 · 歌手（悬浮球上方浮现） */}
        <span className="music-ball-pop" role="presentation">
          {track.cover ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={track.cover} alt="" className="music-ball-pop-cover" draggable={false} />
          ) : (
            <span className="music-ball-pop-cover music-ball-pop-cover--empty" aria-hidden>
              <Disc3 size={16} aria-hidden />
            </span>
          )}
          <span className="music-ball-pop-meta">
            <span className="music-ball-pop-name">{track.name}</span>
            <span className="music-ball-pop-artist">{track.artist || '未知歌手'}</span>
          </span>
        </span>
      </button>

      {/* 展开态：封面 + 歌词/歌单 + 进度 + 控制（缩放浮入 / 浮出，弹性曲线） */}
      {open && (
        <div
          className={`music-panel origin-bottom-left ${shown ? 'music-panel--shown' : ''}`}
          role="dialog"
          aria-label="音乐播放器"
        >
          {/* 头部：标签页（歌词/歌单）+ 收起 */}
          <div className="flex items-center justify-between border-b border-foreground h-10 shrink-0 pl-1">
            <div className="flex" role="tablist" aria-label="播放器面板">
              {([
                { key: 'lyric', label: '歌词', icon: Disc3 },
                { key: 'list', label: `歌单 ${tracks.length}`, icon: ListMusic },
              ] as const).map((t) => (
                <button
                  key={t.key}
                  role="tab"
                  aria-selected={tab === t.key}
                  onClick={() => setTab(t.key)}
                  className={`music-tab ${tab === t.key ? 'music-tab--active' : ''}`}
                >
                  <t.icon size={12} aria-hidden />
                  {t.label}
                </button>
              ))}
            </div>
            <button
              onClick={closePanel}
              className="bw-invert w-7 h-7 my-1 mr-1 flex items-center justify-center"
              aria-label="收起播放器"
              title="收起"
            >
              <X size={13} aria-hidden />
            </button>
          </div>

          {/* 封面 + 曲名/歌手 + 播放模式 */}
          <div className="px-4 pt-3.5 pb-3 flex items-center gap-3.5 shrink-0">
            {track.cover ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={track.cover}
                alt=""
                draggable={false}
                className="w-14 h-14 object-cover border border-foreground/40 shrink-0"
              />
            ) : (
              <span className="w-14 h-14 shrink-0 border border-foreground/40 flex items-center justify-center" aria-hidden>
                <Disc3 size={22} strokeWidth={1.5} className={`disc-icon ${playing ? 'disc-icon--spin' : ''}`} />
              </span>
            )}
            <div className="min-w-0 flex-1">
              <p className="font-bold text-sm truncate leading-snug">{track.name}</p>
              <p className="bw-label mt-1 truncate normal-case">{track.artist || '未知歌手'}</p>
            </div>
            <button
              onClick={onCycleMode}
              className="bw-invert border border-foreground w-8 h-8 flex items-center justify-center shrink-0"
              aria-label={`播放模式：${modeMeta.label}，点击切换`}
              title={`播放模式：${modeMeta.label}`}
            >
              <ModeIcon size={13} aria-hidden />
            </button>
          </div>

          {/* 歌词区 / 歌单区（双标签页切换） */}
          <div className="lyric-wrap relative shrink-0 border-y border-foreground/15">
            {tab === 'lyric' ? (
              <div
                ref={lyricBoxRef}
                className={`lyric-box ${playing ? '' : 'yrc-paused'}`}
                onWheel={() => {
                  userScrollUntilRef.current = Date.now() + 2000
                }}
                aria-label="歌词"
              >
                {!hasLyrics ? (
                  <p className="lyric-empty">纯音乐 · 暂无歌词</p>
                ) : (
                  lyrics.lines.map((l, i) => {
                    const isActive = i === activeIdx
                    return (
                      <div
                        key={`${track.id}-${lyricEpoch}-${i}`}
                        ref={isActive ? activeLineRef : undefined}
                        className={`lyric-line ${isActive ? 'lyric-line--active' : ''}`}
                        onClick={() => onSeek?.(Math.max(0, l.time - 0.05))}
                        role="button"
                        tabIndex={-1}
                        title="点击跳转到该句"
                      >
                        {isActive ? (
                          /* 逐字擦除：行激活时一次性写入每字时长/延迟，之后纯 CSS 驱动（key 含 epoch 保证 seek 重对齐） */
                          <span className="lyric-text yrc-wipe">
                            {wordsOf.map((w, wi) => (
                              <span
                                key={`${lineEpoch}-${wi}`}
                                className="yrc-word"
                                style={{ '--yrc-word-dur': `${w.dur}ms`, '--yrc-word-delay': `${w.delay}ms` } as React.CSSProperties}
                              >
                                {w.text}
                              </span>
                            ))}
                          </span>
                        ) : (
                          <span className="lyric-text">{l.text}</span>
                        )}
                        {l.translation && <span className="lyric-translation">{l.translation}</span>}
                      </div>
                    )
                  })
                )}
              </div>
            ) : (
              <div className="lyric-box" aria-label="歌单曲目">
                {tracks.length === 0 ? (
                  <p className="lyric-empty">歌单为空</p>
                ) : (
                  tracks.map((t, i) => (
                    <div
                      key={`${t.id}-${i}`}
                      className={`music-pl-item ${i === trackIdx ? 'music-pl-item--active' : ''}`}
                      onClick={() => onSelectTrack?.(i)}
                      role="button"
                      tabIndex={-1}
                      title={`播放《${t.name}》`}
                    >
                      <span className="music-pl-idx font-mono">{String(i + 1).padStart(2, '0')}</span>
                      <span className="min-w-0 flex-1">
                        <span className="music-pl-name">{t.name}</span>
                        <span className="music-pl-artist">{t.artist || '未知歌手'}</span>
                      </span>
                      {i === trackIdx && playing && (
                        <span className="eq-bar eq-bar--mini" aria-hidden>
                          <span />
                          <span />
                          <span />
                        </span>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}
          </div>

          {/* 进度线（可点击 / 拖动跳播）+ 时间（当前 / 总时长） */}
          <div className="px-4 pt-3 shrink-0">
            <div
              ref={barRef}
              className="music-seek"
              role="slider"
              aria-label="播放进度"
              aria-valuemin={0}
              aria-valuemax={Math.round(dur)}
              aria-valuenow={Math.round(effTime)}
              tabIndex={-1}
              onPointerDown={onBarDown}
            >
              <div className="music-seek-fill" style={{ width: `${pct}%` }} />
              <span className="music-seek-thumb" style={{ left: `${pct}%` }} aria-hidden />
            </div>
            <div className="flex justify-between mt-1.5 font-mono text-[10px] text-muted-foreground tabular-nums">
              <span>{fmt(effTime)}</span>
              <span>{fmt(dur)}</span>
            </div>
          </div>

          {/* 控制条：上一首 / 播放暂停 / 下一首 */}
          <div className="flex items-center justify-center gap-2 px-4 pt-1 pb-2 shrink-0">
            <button
              onClick={() => onSkip(-1)}
              className="bw-invert border border-foreground w-8 h-8 flex items-center justify-center"
              aria-label="上一首"
              title="上一首"
            >
              <SkipBack size={13} aria-hidden />
            </button>
            <button
              onClick={onToggle}
              className="bw-invert border border-foreground bg-foreground text-background w-10 h-10 flex items-center justify-center"
              aria-label={playing ? '暂停' : '播放'}
              title={playing ? '暂停' : '播放'}
            >
              {playing ? <Pause size={15} aria-hidden /> : <Play size={15} aria-hidden />}
            </button>
            <button
              onClick={() => onSkip(1)}
              className="bw-invert border border-foreground w-8 h-8 flex items-center justify-center"
              aria-label="下一首"
              title="下一首"
            >
              <SkipForward size={13} aria-hidden />
            </button>
          </div>

          {/* 音量行：静音键 + 滑杆 */}
          <div className="flex items-center gap-2.5 px-4 pb-3 shrink-0">
            <button
              onClick={onToggleMute}
              className="bw-invert border border-foreground w-7 h-7 flex items-center justify-center shrink-0"
              aria-label={muted ? '取消静音' : '静音'}
              title={muted ? '取消静音' : '静音'}
            >
              <VolIcon size={12} aria-hidden />
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={muted ? 0 : volume}
              onChange={(e) => onVolume?.(Number(e.target.value))}
              className="music-vol"
              style={{ '--vol-fill': `${(muted ? 0 : volume) * 100}%` } as React.CSSProperties}
              aria-label="音量"
            />
          </div>

          {/* 播放失败提示（版权限制 / 加载失败时明确告知） */}
          {notice && (
            <p className="border-t border-foreground px-4 py-2 font-mono text-[11px] leading-relaxed text-muted-foreground shrink-0">
              {notice}
            </p>
          )}
        </div>
      )}
    </>
  )
}
