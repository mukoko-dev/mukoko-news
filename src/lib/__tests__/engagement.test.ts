import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { Db } from 'mongodb'
import {
  resolveEngagementSubject,
  claimSessionEngagement,
  userEngagementKey,
  USER_KEY_PREFIX,
  CLAIM_BATCH_SIZE,
} from '../engagement'

const { mockWithAuth } = vi.hoisted(() => ({ mockWithAuth: vi.fn() }))

vi.mock('@workos-inc/authkit-nextjs', () => ({
  withAuth: mockWithAuth,
}))

beforeEach(() => {
  vi.clearAllMocks()
  mockWithAuth.mockResolvedValue({ user: null })
})

describe('userEngagementKey', () => {
  it('prefixes the WorkOS user id so key spaces never collide', () => {
    expect(userEngagementKey('user_123')).toBe(`${USER_KEY_PREFIX}user_123`)
  })
})

describe('resolveEngagementSubject', () => {
  it('returns the stable user key when signed in', async () => {
    mockWithAuth.mockResolvedValue({ user: { id: 'user_123' } })
    const subject = await resolveEngagementSubject('cookie-abc')
    expect(subject).toEqual({ key: 'user:user_123', isUser: true })
  })

  it('returns the cookie session when anonymous', async () => {
    const subject = await resolveEngagementSubject('cookie-abc')
    expect(subject).toEqual({ key: 'cookie-abc', isUser: false })
  })

  it('returns a null key when anonymous with no cookie', async () => {
    const subject = await resolveEngagementSubject(undefined)
    expect(subject).toEqual({ key: null, isUser: false })
  })

  it('degrades to anonymous when withAuth() throws (auth must never break engagement)', async () => {
    mockWithAuth.mockRejectedValue(new Error('WorkOS misconfigured'))
    const subject = await resolveEngagementSubject('cookie-abc')
    expect(subject).toEqual({ key: 'cookie-abc', isUser: false })
  })
})

/**
 * Minimal fake of the collection surface claimSessionEngagement touches.
 * `cookieRows` are the legacy cookie-keyed rows per collection; `owned` the
 * article ids the user already holds under their own key.
 */
function fakeDb(
  cookieRows: Record<string, Array<{ _id: string; articleId: string }>>,
  owned: Record<string, string[]> = {}
) {
  const calls: Record<
    string,
    { find: Array<{ filter: unknown; limit?: number }>; updateMany: unknown[]; deleteMany: unknown[] }
  > = {}
  const db = {
    collection: (name: string) => {
      calls[name] ??= { find: [], updateMany: [], deleteMany: [] }
      return {
        find: (filter: { sessionId: string; articleId?: { $in: string[] } }) => {
          const record: { filter: unknown; limit?: number } = { filter }
          calls[name].find.push(record)
          const cursor = {
            limit: (n: number) => ((record.limit = n), cursor),
            toArray: async () =>
              filter.articleId
                ? (owned[name] ?? [])
                    .filter((id) => filter.articleId!.$in.includes(id))
                    .map((articleId) => ({ articleId }))
                : (cookieRows[name] ?? []),
          }
          return cursor
        },
        updateMany: async (filter: unknown, update: unknown) => {
          calls[name].updateMany.push([filter, update])
          return { modifiedCount: 0 }
        },
        deleteMany: async (filter: unknown) => {
          calls[name].deleteMany.push(filter)
          return { deletedCount: 0 }
        },
      }
    },
  } as unknown as Db
  return { db, calls }
}

describe('claimSessionEngagement', () => {
  it('re-keys a bounded batch of cookie rows to the user key, by _id', async () => {
    const rows = [
      { _id: 'r1', articleId: 'a1' },
      { _id: 'r2', articleId: 'a2' },
    ]
    const { db, calls } = fakeDb({ articleSaves: rows, articleLikes: rows })
    await claimSessionEngagement(db, 'cookie-abc', 'user:user_123')

    for (const name of ['articleSaves', 'articleLikes']) {
      expect(calls[name].find[0]).toEqual({ filter: { sessionId: 'cookie-abc' }, limit: CLAIM_BATCH_SIZE })
      expect(calls[name].updateMany).toEqual([
        [{ _id: { $in: ['r1', 'r2'] } }, { $set: { sessionId: 'user:user_123' } }],
      ])
      expect(calls[name].deleteMany).toEqual([])
    }
  })

  it('drops cookie rows for articles the user already holds (user doc wins)', async () => {
    const { db, calls } = fakeDb(
      { articleSaves: [{ _id: 'r1', articleId: 'a1' }, { _id: 'r2', articleId: 'a2' }] },
      { articleSaves: ['a1'] }
    )
    await claimSessionEngagement(db, 'cookie-abc', 'user:user_123')

    // The ownership check is scoped to the batch's articles, not the user's
    // whole history — that read used to grow with every save they made.
    expect(calls['articleSaves'].find[1].filter).toEqual({
      sessionId: 'user:user_123',
      articleId: { $in: ['a1', 'a2'] },
    })
    expect(calls['articleSaves'].updateMany).toEqual([
      [{ _id: { $in: ['r2'] } }, { $set: { sessionId: 'user:user_123' } }],
    ])
    expect(calls['articleSaves'].deleteMany).toEqual([{ _id: { $in: ['r1'] } }])
  })

  it('costs one bounded read per collection when there is nothing to claim', async () => {
    const { db, calls } = fakeDb({})
    await claimSessionEngagement(db, 'cookie-abc', 'user:user_123')

    for (const name of ['articleSaves', 'articleLikes']) {
      expect(calls[name].find).toHaveLength(1)
      expect(calls[name].updateMany).toEqual([])
      expect(calls[name].deleteMany).toEqual([])
    }
  })

  it('no-ops when the cookie key is empty or already the user key', async () => {
    const { db, calls } = fakeDb({})
    await claimSessionEngagement(db, '', 'user:user_123')
    await claimSessionEngagement(db, 'user:user_123', 'user:user_123')
    expect(Object.keys(calls)).toHaveLength(0)
  })

  it('swallows collection errors (best-effort, converges on the next interaction)', async () => {
    const db = {
      collection: () => {
        throw new Error('mongo down')
      },
    } as unknown as Db
    await expect(claimSessionEngagement(db, 'cookie-abc', 'user:u')).resolves.toBeUndefined()
  })
})
