import { NextRequest, NextResponse } from 'next/server'

/**
 * ISR 刷新 Webhook（Go 后端文章变更后回调；src/app 仅保留此服务端路由）。
 *
 * 路径说明：刻意放在 /webhooks/revalidate（而非 /api/）——
 * 同域反代把 /api/* 全量转发给 Go，其余（含本 Webhook）走 Next；
 * 本地开发 DEV_API_PROXY 代理同样只劫持 /api/*，两边行为一致零特判。
 *
 * 鉴权：x-revalidate-secret 头 / body.secret 与环境变量 REVALIDATE_SECRET 比对。
 * body: { paths?: string[] } —— 缺省刷新首页。
 */
export async function POST(req: NextRequest) {
  const secret = process.env.REVALIDATE_SECRET || ''
  const headerSecret = req.headers.get('x-revalidate-secret') || ''
  const body = (await req.json().catch(() => null)) as { secret?: string; paths?: string[] } | null

  if (!secret || (headerSecret !== secret && body?.secret !== secret)) {
    return NextResponse.json({ code: 403, message: 'forbidden', data: null }, { status: 403 })
  }

  // revalidatePath 动态引入：避免构建期静态分析差异
  const { revalidatePath } = await import('next/cache')
  const paths = (body?.paths && body.paths.length > 0 ? body.paths : ['/']).filter(
    (p) => typeof p === 'string' && p.startsWith('/') && !p.startsWith('//'),
  )
  for (const p of paths.slice(0, 20)) {
    try {
      revalidatePath(p)
    } catch {
      /* 单个路径失败不影响其余 */
    }
  }

  return NextResponse.json(
    { code: 0, message: 'revalidated', data: { paths, at: new Date().toISOString() } },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
