import type { Collection, Db } from 'mongodb'
import { randomUUID } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { getDb } from '@/lib/mongodb/client'
import { checkRateLimit, getRequestIp } from '@/lib/rate-limit'
import { resolveEngagementSubject, claimSessionEngagement } from '@/lib/engagement'
import type { InteractionGate } from '@/lib/auth/interaction-guard'

// ── Like / save writes ───────────────────────────────────────────────────────
//
// Server only (Route Handlers). Kept apart from `@/lib/engagement` because that
// module stays importable from anything that touches the actions layer, and
// this one pulls in `crypto` and `next/server`.

/**
 * What the caller asked for.
 *
 * `on` and `off` are SET semantics — PUT and DELETE. Sending either twice is
 * the same as sending it once, so a retried tap, a double-click or a flaky
 * network can never flip the state the reader chose.
 *
 * `toggle` is the old POST behaviour, kept only so a client bundle cached
 * before PUT/DELETE shipped (an installed PWA, an open tab) keeps working for a
 * release. A retried toggle undoes itself, which is the bug this replaces.
 */
export type EngagementIntent = 'on' | 'off' | 'toggle'

export interface EngagementOutcome {
  /** Whether the reader holds the like/save after this request. */
  active: boolean
  /** Whether this request changed a row. A no-op retry answers `false`. */
  changed: boolean
}

/**
 * Apply an intent to `articleLikes` / `articleSaves`.
 *
 * Relies on the unique `{articleId, sessionId}` index: an insert that hits
 * it (E11000) means the row is already there, which for `on` is success and
 * not an error. There is no read before the write, so two concurrent requests
 * cannot both decide "not there yet" — the index decides.
 *
 * Removal is `deleteMany`, not `deleteOne`: if duplicate rows were written
 * before the unique index existed, one DELETE clears them all instead of
 * leaving the article looking still liked/saved.
 */
export async function applyEngagement(
  col: Collection,
  articleId: string,
  subjectKey: string,
  intent: EngagementIntent
): Promise<EngagementOutcome> {
  if (intent !== 'off') {
    try {
      await col.insertOne({
        _id: randomUUID() as unknown as never,
        articleId,
        sessionId: subjectKey,
        createdAt: new Date(),
      })
      return { active: true, changed: true }
    } catch (e: unknown) {
      if ((e as { code?: number }).code !== 11000) throw e
      if (intent === 'on') return { active: true, changed: false }
      // Legacy toggle: already held, so this request removes it.
    }
  }
  const { deletedCount } = await col.deleteMany({ articleId, sessionId: subjectKey })
  return { active: false, changed: deletedCount > 0 }
}

/** PUT likes/saves, DELETE removes, POST is the deprecated toggle. */
export function intentForMethod(method: string): EngagementIntent {
  if (method === 'PUT') return 'on'
  if (method === 'DELETE') return 'off'
  return 'toggle'
}

const RATE_LIMIT_MAX = 10
const RATE_LIMIT_WINDOW_MS = 60_000

export interface EngagementContext {
  db: Db
  articleId: string
  subjectKey: string
}

/**
 * The checks every like/save request runs before it writes, in this order:
 * rate limit, account gate, article id, signed-in subject, then the bounded
 * claim of any legacy cookie rows.
 *
 * Returns the response to send instead when a check fails. `bucket` is the
 * rate-limit key prefix — `like` and `save` keep separate buckets, and
 * PUT/DELETE/POST on one endpoint share its bucket.
 *
 * `guard` is the interaction guard, passed in by the Route Handler itself so
 * the server-side gate stays visible in each route (access.test.ts checks
 * that every interaction route calls it).
 */
export async function prepareEngagementRequest(
  request: NextRequest,
  params: Promise<{ id: string }>,
  bucket: 'like' | 'save',
  guard: () => Promise<InteractionGate>
): Promise<EngagementContext | NextResponse> {
  const ip = getRequestIp(request)
  if (!(await checkRateLimit(`${bucket}:${ip}`, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS))) {
    return NextResponse.json(
      { error: 'Too many requests' },
      { status: 429, headers: { 'Retry-After': String(RATE_LIMIT_WINDOW_MS / 1000) } }
    )
  }

  // Interactions are account-only (see @/lib/auth/interaction-guard). This is
  // the one gate in the reader tier model enforced server-side, because it is
  // the one that can be: no crawler writes here and no page is made dynamic by
  // reading the session.
  const gate = await guard()
  if (!gate.allowed) return gate.denial!

  const { id: articleId } = await params
  if (typeof articleId !== 'string' || articleId.length === 0 || articleId.length > 128) {
    return NextResponse.json({ success: false, message: 'Invalid article id' }, { status: 400 })
  }

  const cookieSessionId = request.cookies.get('mukoko_session')?.value
  const subject = await resolveEngagementSubject(cookieSessionId)
  // The guard above established a session, so the subject MUST be the user
  // key. If it is not, the two reads disagreed — and storing the interaction
  // under any other key would write an orphan row that reads as a success to
  // the reader and is invisible to every surface afterwards. A failure the
  // reader can see and retry beats a silent write to nowhere.
  if (!subject.isUser || !subject.key) {
    console.error(`[/api/articles/[id]/${bucket}] guard passed but no user subject; refusing to write an orphan row`)
    return NextResponse.json(
      { success: false, requiresAuth: true, message: 'Sign in to like and save articles' },
      { status: 401 }
    )
  }

  const db = await getDb()

  // First signed-in interaction after anonymous use: claim cookie history.
  // Bounded — see claimSessionEngagement.
  if (cookieSessionId) {
    await claimSessionEngagement(db, cookieSessionId, subject.key)
  }

  return { db, articleId, subjectKey: subject.key }
}
