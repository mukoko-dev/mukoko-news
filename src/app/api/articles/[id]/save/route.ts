import { NextRequest, NextResponse } from 'next/server'
import {
  applyEngagement,
  intentForMethod,
  prepareEngagementRequest,
} from '@/lib/engagement-write'
import { guardInteraction } from '@/lib/auth/interaction-guard'

export const runtime = 'nodejs'

/**
 * PUT saves, DELETE unsaves — both safe to retry. POST is the old toggle, kept
 * for one release so cached client bundles keep working.
 *
 * There is no read before the write any more. It used to be `findOne` and then
 * insert-or-delete, so two quick taps could both see "not saved" and both
 * insert, or a retry could undo the save the reader just made. The unique
 * {articleId, sessionId} index now decides: an insert it rejects means
 * "already saved".
 */
async function handle(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const prepared = await prepareEngagementRequest(request, params, 'save', guardInteraction)
    if (prepared instanceof NextResponse) return prepared
    const { db, articleId, subjectKey } = prepared

    const outcome = await applyEngagement(
      db.collection('articleSaves'),
      articleId,
      subjectKey,
      intentForMethod(request.method)
    )

    return NextResponse.json({
      success: true,
      saved: outcome.active,
      message: outcome.active ? 'Article saved' : 'Article unsaved',
    })
  } catch (error) {
    console.error('[/api/articles/[id]/save]', error)
    return NextResponse.json({ success: false, saved: false, message: 'Failed' }, { status: 500 })
  }
}

export const PUT = handle
export const DELETE = handle
/** @deprecated Toggle. Use PUT to save and DELETE to unsave. */
export const POST = handle
