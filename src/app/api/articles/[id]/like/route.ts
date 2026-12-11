import { NextRequest, NextResponse } from 'next/server'
import {
  applyEngagement,
  intentForMethod,
  prepareEngagementRequest,
} from '@/lib/engagement-write'
import { guardInteraction } from '@/lib/auth/interaction-guard'

export const runtime = 'nodejs'

/**
 * PUT likes, DELETE unlikes — both safe to retry. POST is the old toggle, kept
 * for one release so cached client bundles keep working; see
 * `EngagementIntent` in `@/lib/engagement-write`.
 *
 * The unique {articleId, sessionId} index is what makes a like a set member
 * rather than an event. The subject key is the signed-in user (`user:<id>`,
 * follows the account across devices) — see src/lib/engagement.ts.
 *
 * `likesCount` on the article moves by exactly one, and only when a row was
 * actually inserted or removed. It used to be recounted with
 * `countDocuments({articleId})` on every tap: a read that grows with the
 * article's popularity, run on the one article everybody is tapping. A retry
 * that changes nothing now writes nothing to the article.
 */
async function handle(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const prepared = await prepareEngagementRequest(request, params, 'like', guardInteraction)
    if (prepared instanceof NextResponse) return prepared
    const { db, articleId, subjectKey } = prepared

    const articles = db.collection('articles')

    // Existence, plus the current count for a no-op answer. A primary-key read.
    const article = await articles.findOne(
      { _id: articleId as unknown as never },
      { projection: { _id: 1, likesCount: 1 } }
    )
    if (!article) {
      return NextResponse.json({ success: false, message: 'Article not found' }, { status: 404 })
    }

    const outcome = await applyEngagement(
      db.collection('articleLikes'),
      articleId,
      subjectKey,
      intentForMethod(request.method)
    )

    let likesCount = Number((article as { likesCount?: unknown }).likesCount) || 0
    if (outcome.changed) {
      const delta = outcome.active ? 1 : -1
      const updated = await articles.findOneAndUpdate(
        // Never below zero: an article whose counter predates this change may
        // hold a stale value, and a negative count is worse than a low one.
        outcome.active
          ? { _id: articleId as unknown as never }
          : { _id: articleId as unknown as never, likesCount: { $gt: 0 } },
        { $inc: { likesCount: delta } },
        { returnDocument: 'after', projection: { likesCount: 1 } }
      )
      likesCount = updated
        ? Number((updated as { likesCount?: unknown }).likesCount) || 0
        : Math.max(0, likesCount + delta)
    }

    return NextResponse.json({
      success: true,
      liked: outcome.active,
      message: outcome.active ? 'Article liked' : 'Like removed',
      count: likesCount,
    })
  } catch (error) {
    console.error('[/api/articles/[id]/like]', error)
    return NextResponse.json({ success: false, liked: false, message: 'Failed' }, { status: 500 })
  }
}

export const PUT = handle
export const DELETE = handle
/** @deprecated Toggle. Use PUT to like and DELETE to unlike. */
export const POST = handle
