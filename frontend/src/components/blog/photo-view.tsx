'use client'

/**
 * 照片墙页面（/photos）—— 页面适配层
 *
 * 展示层整体照搬 yysuni.com/pictures 源码（github.com/YYsuni/2025-blog-public，
 * src/app/pictures/page.tsx + components/*），本站黑白主题经 globals.css 的
 * .yysuni-photos 作用域把 yysuni 语义色（card/border/brand/secondary…）映射为纸墨令牌。
 *
 * 与原版的差异（数据层适配，展示代码不变）：
 * - 原版照片列表来自仓库内 list.json + GitHub App 前台编辑；本站沿用后台设置
 *   photos_data：[{ id, name, photos: [{ id, url, desc?, date? }] }]，跨照片夹
 *   拍平为 yysuni Picture[]（每张照片一条记录，配文 desc / 拍摄日期 date 一一对应），
 *   编辑仍在后台「照片墙」进行，前台不提供编辑模式。
 * - 日期归一化：后台 "YYYY-MM-DD[ HH:mm]" → ISO "YYYY-MM-DDTHH:mm"，保证
 *   yysuni 组件内 new Date(...) 在各浏览器解析一致。
 */

import { useMemo } from 'react'
import { Images } from 'lucide-react'
import { MasonryGallery } from '@/components/blog/photos/masonry-gallery'

/** yysuni 照片墙数据契约（见 photos/masonry-gallery.tsx 消费方式） */
export interface Picture {
	id: string
	uploadedAt?: string
	description?: string
	image?: string
	images?: string[]
}

/** 后台照片夹原始结构（photos_data JSON） */
interface PhotoAlbumRaw {
	id: string
	name: string
	photos: { id: string; url: string; desc?: string; date?: string }[]
}

/** "YYYY-MM-DD[ HH:mm]" → "YYYY-MM-DDTHH:mm"（无时间部分补 T00:00，空值返回 undefined） */
function normalizeDate(raw?: string): string | undefined {
	const s = (raw || '').trim()
	if (!s) return undefined
	if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${s}T00:00`
	if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(s)) return s.replace(' ', 'T')
	// 其它格式（含完整 ISO）原样透传，交给 Date 容错
	return s
}

/** 解析后台 photos_data → 照片夹列表（容错：坏行跳过） */
function parseAlbums(raw: string | undefined): PhotoAlbumRaw[] {
	try {
		const arr = JSON.parse(raw || '[]')
		if (!Array.isArray(arr)) return []
		return arr
			.map((a) => ({
				id: String(a?.id ?? ''),
				name: String(a?.name ?? '') || '未命名照片夹',
				photos: (Array.isArray(a?.photos) ? a.photos : [])
					.map((p: unknown) => {
						const row = (p ?? {}) as Record<string, unknown>
						const url = String(row.url ?? '')
						if (!url) return null
						return {
							id: String(row.id ?? ''),
							url,
							desc: typeof row.desc === 'string' ? row.desc : undefined,
							date: typeof row.date === 'string' ? row.date : undefined,
						}
					})
					.filter((p): p is NonNullable<typeof p> => p !== null),
			}))
			.filter((a) => a.photos.length > 0)
	} catch {
		return []
	}
}

export default function PhotoView({ settings }: { settings: Record<string, string> }) {
	// 跨照片夹拍平为 yysuni Picture[]：每张照片一条记录（id 复合夹 id 防撞）
	const pictures = useMemo<Picture[]>(
		() =>
			parseAlbums(settings.photos_data).flatMap((album) =>
				album.photos.map((p) => ({
					id: `${album.id}/${p.id || p.url}`,
					uploadedAt: normalizeDate(p.date),
					description: p.desc,
					images: [p.url],
				})),
			),
		[settings.photos_data],
	)

	if (pictures.length === 0) {
		return (
			<div className='max-w-3xl mx-auto px-6 py-24 flex flex-col items-center gap-4 text-center'>
				<span className='border border-foreground w-14 h-14 flex items-center justify-center'>
					<Images size={22} aria-hidden />
				</span>
				<p className='font-bold'>照片墙还没有照片</p>
				<p className='bw-label normal-case'>请前往后台「照片墙」创建照片夹并上传照片</p>
			</div>
		)
	}

	return (
		<div className='yysuni-photos'>
			<MasonryGallery pictures={pictures} />
		</div>
	)
}
