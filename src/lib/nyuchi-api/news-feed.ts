/**
 * `/v1/news/feed`: the reader's feed from the Servers API, newest first, a
 * page at a time (nyuchi/nyuchi-servers-api#187).
 *
 * The Servers API pages it by keyset on (datePublished, _id), never counts the
 * collection, matches categories exactly on an index that leads with them, and
 * caches each answer for 30 seconds. So the feed's cost there does not grow
 * with the number of articles, and every Vercel instance shares one cache
 * instead of each running its own reads against MongoDB.
 *
 * Two orders, each paged its own way. `latest` pages by the API's cursor,
 * opaque to this app: it is returned to the client as `nextCursor` and sent
 * back unchanged. `popular` is the newest 200 ranked by quality score at the
 * API, as this app used to rank them itself, and pages by `page` inside that
 * pool. A numbered page of the latest feed is not served: it would be a
 * `skip`, whose cost grows with the page, and no screen asks for one. Throws on failure; the
 * caller decides what a failure renders.
 *
 * SERVER ONLY — see `./client`.
 */

import type { Article } from '@/lib/api'
import { articlesFromApi } from '@/lib/mongodb/articles'
import { gatewayGet } from './client'

/** The most the Servers API returns on one page. */
export const FEED_PAGE_MAX = 50
/** The most categories and countries one feed request may name there. */
export const FEED_MAX_CATEGORIES = 10
export const FEED_MAX_COUNTRIES = 20

/** Lowercase, de-duplicated, at most `max`: the slugs and codes the API accepts. */
function bounded(values: readonly string[] | undefined, max: number, fold: (v: string) => string): string[] {
  const out = [...new Set((values ?? []).map((v) => fold(v.trim())).filter(Boolean))]
  return out.slice(0, max)
}

interface FeedWire {
  data: unknown[]
  total?: number | null
  sources?: unknown[]
  nextCursor?: string | null
  hasMore?: boolean
}

export interface FeedPage {
  articles: Article[]
  /** The popular pool's size; null for the latest feed, which never counts. */
  total: number | null
  nextCursor: string | null
  hasMore: boolean
}

export async function fetchFeed(params: {
  limit: number
  categories?: readonly string[]
  countries?: readonly string[]
  cursor?: string
  sort?: 'latest' | 'popular'
  page?: number
}): Promise<FeedPage> {
  const popular = params.sort === 'popular'
  const limit = Math.min(Math.max(1, Math.trunc(params.limit) || 20), FEED_PAGE_MAX)
  const body = (await gatewayGet<unknown[]>(
    '/v1/news/feed',
    {
      limit,
      category: bounded(params.categories, FEED_MAX_CATEGORIES, (v) => v.toLowerCase()),
      country: bounded(params.countries, FEED_MAX_COUNTRIES, (v) => v.toUpperCase()),
      sort: popular ? 'popular' : undefined,
      page: popular && params.page && params.page > 1 ? Math.trunc(params.page) : undefined,
      cursor: popular ? undefined : params.cursor,
    },
    // The API already caches for 30 s; a short data-cache life here keeps a
    // hot page from costing a round trip per render without serving it stale.
    { revalidate: 30, tags: ['feed'], timeoutMs: 6000 },
  )) as unknown as FeedWire
  const articles = articlesFromApi(Array.isArray(body.data) ? body.data : [], body.sources ?? [])
  const nextCursor = typeof body.nextCursor === 'string' && body.nextCursor ? body.nextCursor : null
  if (popular) {
    const total = typeof body.total === 'number' ? body.total : null
    return { articles, total, nextCursor: null, hasMore: Boolean(body.hasMore) }
  }
  return { articles, total: null, nextCursor, hasMore: Boolean(body.hasMore) && nextCursor !== null }
}
