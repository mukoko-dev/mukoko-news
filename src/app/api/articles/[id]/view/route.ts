import { NextRequest, NextResponse } from 'next/server'
import { getDb, QUERY_MAX_TIME_MS } from '@/lib/mongodb/client'
import { checkRateLimit, getRequestIp } from '@/lib/rate-limit'
import { isLikelyBot } from '@/lib/bots'
import { randomUUID } from 'crypto'

export const runtime = 'nodejs'

// Views fire on every article page load, so the ceiling is higher than like/save.
const RATE_LIMIT_MAX = 60
const RATE_LIMIT_WINDOW_MS = 60_000

/**
 * The daily view rollup: one document per article per UTC day, `_id`
 * `<articleId>:<YYYY-MM-DD>`, holding `views`.
 *
 * A view used to cost four round trips: read the article, insert one document
 * per session per day into `articleViews` (which only grows), `$inc` the ~37 KB
 * article document, and read the article again for the new total. A popular
 * article was therefore written on every page load. Now it is one keyed read and
 * one upsert into a small document, and the article document is not written at
 * all. Nothing in this app reads `articles.viewsCount`.
 */
const VIEW_ROLLUP_COLLECTION = 'articleViewDaily'

function rollupId(articleId: string, day: string): string {
  return `${articleId}:${day}`
}

async function bumpDailyViews(
  db: Awaited<ReturnType<typeof getDb>>,
  articleId: string,
  day: string
): Promise<number> {
  const col = db.collection(VIEW_ROLLUP_COLLECTION)
  const run = () =>
    col.findOneAndUpdate(
      { _id: rollupId(articleId, day) as unknown as never },
      {
        $inc: { views: 1 },
        $setOnInsert: { articleId, day },
        $currentDate: { updatedAt: true },
      },
      { upsert: true, returnDocument: 'after', projection: { views: 1 } }
    )
  let doc
  try {
    doc = await run()
  } catch (e: unknown) {
    // Two first views of the day can race to insert the same `_id`; the loser
    // gets E11000 and the document now exists, so one retry is an update.
    if ((e as { code?: number }).code !== 11000) throw e
    doc = await run()
  }
  return Number((doc as { views?: unknown } | null)?.views) || 0
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ip = getRequestIp(request)
  if (!(await checkRateLimit(`view:${ip}`, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS))) {
    return NextResponse.json(
      { error: 'Too many requests' },
      { status: 429, headers: { 'Retry-After': String(RATE_LIMIT_WINDOW_MS / 1000) } }
    )
  }

  try {
    const { id: articleId } = await params
    if (typeof articleId !== 'string' || articleId.length === 0 || articleId.length > 128) {
      return NextResponse.json({ success: false, views: 0 }, { status: 400 })
    }

    // Crawlers, unfurlers and scripts are not readers. Answer them without
    // touching the database at all.
    if (isLikelyBot(request.headers.get('user-agent'))) {
      return NextResponse.json({ success: true, views: 0, counted: false })
    }

    const db = await getDb()

    // Existence, so a made-up id cannot create rollup rows. `_id` alone is
    // covered by the `_id_` index: no document fetch.
    const article = await db.collection('articles').findOne(
      { _id: articleId as unknown as never },
      { projection: { _id: 1 }, maxTimeMS: QUERY_MAX_TIME_MS }
    )
    if (!article) {
      return NextResponse.json({ success: false, views: 0 }, { status: 404 })
    }

    const day = new Date().toISOString().slice(0, 10)
    // `views` is today's count for this article, from the same round trip
    // that recorded the view. No client in this app reads it.
    const views = await bumpDailyViews(db, articleId, day)

    const response = NextResponse.json({ success: true, views, counted: true })

    // The anonymous session cookie the privacy page describes. It is no longer
    // used to de-duplicate views; it is still set here so saved history from
    // before sign-in can be claimed for the account.
    if (!request.cookies.get('mukoko_session')) {
      response.cookies.set('mukoko_session', randomUUID(), {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        maxAge: 60 * 60 * 24 * 365,
      })
    }

    return response
  } catch (error) {
    console.error('[/api/articles/[id]/view]', error)
    return NextResponse.json({ success: false, views: 0 }, { status: 500 })
  }
}
