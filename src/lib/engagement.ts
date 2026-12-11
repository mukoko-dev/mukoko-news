import type { Db } from 'mongodb'

// ── Engagement subject keys ──────────────────────────────────────────────────
//
// articleSaves / articleLikes documents are keyed by a `sessionId` string. For
// anonymous visitors that is the `mukoko_session` cookie value; for signed-in
// users it is a stable `user:<workos-user-id>` key, which is what makes saves
// and likes follow the account across devices. The field name stays
// `sessionId` (the gateway and pipeline treat it as an opaque subject key and
// only ever aggregate by articleId), and the `user:` prefix keeps the two key
// spaces from ever colliding.

export const USER_KEY_PREFIX = 'user:'

export function userEngagementKey(userId: string): string {
  return `${USER_KEY_PREFIX}${userId}`
}

export interface EngagementSubject {
  /** Subject key to store/query with, or null when anonymous with no cookie. */
  key: string | null
  /** True when the key is the signed-in user's stable key. */
  isUser: boolean
}

/**
 * Resolve who is engaging: the WorkOS user when signed in, else the anonymous
 * cookie session. `withAuth()` failures degrade to anonymous — an auth
 * misconfig must never break public engagement.
 */
export async function resolveEngagementSubject(
  cookieSessionId: string | undefined
): Promise<EngagementSubject> {
  try {
    // Lazy import: authkit is a server-only module — loading it at call time
    // keeps this file importable from anything that transitively touches the
    // actions layer (tests, client bundles that tree-shake the call away).
    const { withAuth } = await import('@workos-inc/authkit-nextjs')
    const { user } = await withAuth()
    if (user) return { key: userEngagementKey(user.id), isUser: true }
  } catch (err) {
    console.error('[ENGAGEMENT] withAuth() failed; treating as anonymous', err)
  }
  return { key: cookieSessionId ?? null, isUser: false }
}

const CLAIMABLE_COLLECTIONS = ['articleSaves', 'articleLikes'] as const

/**
 * Most cookie-keyed rows one claim pass moves per collection. The claim runs on
 * a signed-in reader's like/save, so it has to cost the same for a reader with
 * three anonymous saves as for one with thirty thousand: whatever is left over
 * moves on the next interaction.
 */
export const CLAIM_BATCH_SIZE = 100

/**
 * Claim anonymous cookie-keyed engagement for the signed-in user: re-key
 * non-conflicting docs to the user key, then drop the overlaps (articles the
 * user already saved/liked under their own key — the user doc wins).
 *
 * Bounded: one indexed read of at most `CLAIM_BATCH_SIZE` cookie rows per
 * collection, and when there are none (the common case — likes and saves are
 * account-only now, so cookie rows are legacy) that read is the whole cost.
 * It used to read every row the USER owned on every like, which grows with the
 * reader's history and was paid on each tap.
 *
 * Idempotent and best-effort: a partial failure or a batch cut short converges
 * on the next signed-in interaction, and errors never propagate to the caller.
 */
export async function claimSessionEngagement(
  db: Db,
  cookieSessionId: string,
  userKey: string
): Promise<void> {
  if (!cookieSessionId || cookieSessionId === userKey) return
  for (const name of CLAIMABLE_COLLECTIONS) {
    try {
      const col = db.collection(name)
      const batch = await col
        .find({ sessionId: cookieSessionId }, { projection: { _id: 1, articleId: 1 } })
        .limit(CLAIM_BATCH_SIZE)
        .toArray()
      if (batch.length === 0) continue

      const articleIds = [...new Set(batch.map((d) => d.articleId as string))]
      const owned = new Set(
        (
          await col
            .find(
              { sessionId: userKey, articleId: { $in: articleIds } },
              { projection: { articleId: 1 } }
            )
            .limit(articleIds.length)
            .toArray()
        ).map((d) => d.articleId as string)
      )

      const rekey = batch.filter((d) => !owned.has(d.articleId as string)).map((d) => d._id)
      const overlap = batch.filter((d) => owned.has(d.articleId as string)).map((d) => d._id)
      if (rekey.length > 0) {
        await col.updateMany({ _id: { $in: rekey } }, { $set: { sessionId: userKey } })
      }
      if (overlap.length > 0) {
        await col.deleteMany({ _id: { $in: overlap } })
      }
    } catch (err) {
      console.error(`[ENGAGEMENT] claiming ${name} for user failed`, err)
    }
  }
}
