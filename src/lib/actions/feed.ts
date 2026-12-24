'use server'

/**
 * Server Actions for fetching feed data directly from MongoDB.
 * Call these from Client Components instead of the api.* fetch helpers.
 * These run on the server — no Worker interception, no API roundtrip.
 *
 * Server Actions are a public RPC surface: every param is validated/clamped
 * via `@/lib/safety` before it reaches the MongoDB layer. Reads degrade
 * gracefully to safe defaults rather than throwing to the client.
 */

import { cookies } from 'next/headers'
import { unstable_cache } from 'next/cache'
import { getCountries } from '@/lib/mongodb/places'
import { getDb } from '@/lib/mongodb/client'
import { resolveEngagementSubject, claimSessionEngagement } from '@/lib/engagement'
import { getArticles, getArticleById, getRelatedArticles, getNewsByteArticles, searchArticles, SearchBusyError, getSavedArticles, getTopicTimeline } from '@/lib/mongodb/articles'
import { getCategories, getTrendingCategories } from '@/lib/mongodb/categories'
import { getSources, getSourceArticleCounts, getSourceAuthors, getStats, getTrendingAuthors } from '@/lib/mongodb/sources'
import { getTopCountriesByRecentVolume } from '@/lib/mongodb/coverage'
import { gatewayGet, viaGateway } from '@/lib/nyuchi-api/client'
import { fetchWindowCountries } from '@/lib/nyuchi-api/news-analytics'
import { fetchTopicTimeline } from '@/lib/nyuchi-api/news-topics'
import { fetchRelatedArticles } from '@/lib/nyuchi-api/news-articles'
import { fetchFeed } from '@/lib/nyuchi-api/news-feed'
import {
  clampInt,
  countryCodeSchema,
  idSchema,
  parseOrDefault,
  safeFeedParams,
  searchQuerySchema,
  boundedTextSchema,
} from '@/lib/safety'
import { STATIC_INTERESTS, type Interest } from '@/lib/interests'
import type { Article } from '@/lib/api'
import type { SourceAuthor } from '@/lib/mongodb/sources'

type FeedRead = Parameters<typeof getArticles>[0] & object

/**
 * One feed read: through the Servers API's `/v1/news/feed` when the gateway is
 * enabled, else the direct MongoDB read, never both (see `viaGateway`).
 *
 * `latest` pages by cursor and `popular` (and `trending`, which this app has
 * always ranked the same way) by page inside the API's 200-article pool. A
 * numbered page of the latest feed without a cursor is answered as an empty
 * last page on the gateway path: serving it would be a `skip` over the
 * collection, no screen asks for one, and the cursor is the way through.
 */
function readFeed(params: FeedRead) {
  const direct = () => getArticles(params)
  const popular = params.sort === 'popular' || params.sort === 'trending'
  const numberedLatest = !popular && (params.page ?? 1) > 1 && !params.cursor
  const categories = params.categories?.length ? params.categories : params.category ? [params.category] : undefined
  return viaGateway(
    'feed',
    async () =>
      numberedLatest
        ? { articles: [], total: null, nextCursor: null, hasMore: false }
        : fetchFeed({
            limit: params.limit ?? 20,
            categories,
            countries: params.countries,
            cursor: params.cursor,
            sort: popular ? 'popular' : 'latest',
            page: params.page,
          }),
    direct,
  )
}

/**
 * Run a read, and on failure return `fallback` instead of throwing.
 *
 * The module docstring above has always claimed reads "degrade gracefully to safe
 * defaults rather than throwing to the client". Until now that was aspiration:
 * this file contained no error handling at all, so any Mongo failure propagated
 * straight out of the Server Action and became an HTTP 500. On 2026-09-10 that
 * turned a slow query into a blank site — the client logged only "An error
 * occurred in the Server Components render", because Next.js strips the message
 * in production, which is also why the real cause took a cluster session to find.
 *
 * A feed that renders without its trending rail is degraded. A feed that renders
 * nothing is broken. This makes the difference, and logs the real error
 * server-side where it is actually readable.
 */
async function safeRead<T>(label: string, read: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await read()
  } catch (error) {
    console.error(`[feed:${label}]`, error)
    return fallback
  }
}

export interface SectionedFeed {
  topStories: Array<{
    id: string
    primaryArticle: Article
    relatedArticles: Article[]
    articleCount: number
  }>
  yourNews: Article[]
  byCategory: Array<{
    id: string
    name: string
    articles: Article[]
  }>
  latest: Article[]
  countries: string[]
  timestamp: string
  /** Keyset position to continue the `latest` rail from. Null when exhausted. */
  nextCursor: string | null
  hasMore: boolean
  /**
   * True when at least one of the underlying reads failed and its section fell
   * back to empty. The UI can say "some sections could not load" instead of
   * silently implying the corpus is empty.
   */
  degraded: boolean
}

const EMPTY_PAGE = {
  articles: [] as Article[],
  total: null,
  nextCursor: null,
  hasMore: false,
}

export async function getSectionedFeedAction(params: {
  countries?: string[]
  categories?: string[]
} = {}): Promise<SectionedFeed> {
  const { countries, categories } = safeFeedParams(params)

  // Each rail is read independently and degrades on its own. Previously these
  // shared one Promise.all with no catch, so a single failing rail took the whole
  // page down — the strictly worse trade, since the rails are independent.
  let degraded = false
  const track = <T>(label: string, read: () => Promise<T>, fallback: T) =>
    safeRead(label, read, fallback).then((v) => {
      if (v === fallback) degraded = true
      return v
    })

  const [topResult, latestResult, categoryResult] = await Promise.all([
    track('topStories', () => readFeed({ limit: 5, sort: 'popular', countries }), EMPTY_PAGE),
    track('latest', () => readFeed({ limit: 20, sort: 'latest', countries }), EMPTY_PAGE),
    // Fallback is `null`, not EMPTY_PAGE, so a failed category read falls through
    // to the existing "?? latest.slice(0, 10)" below. Returning an empty page
    // would satisfy `??` and leave the rail blank instead.
    categories?.length
      ? track('yourNews', () => readFeed({ limit: 10, countries, categories, sort: 'latest' }), null)
      : Promise.resolve(null),
  ])

  const topStories = topResult.articles.map(article => ({
    id: article.id,
    primaryArticle: article,
    relatedArticles: [] as Article[],
    articleCount: 1,
  }))

  const yourNews = categoryResult?.articles ?? latestResult.articles.slice(0, 10)

  const byCategoryMap = new Map<string, Article[]>()
  for (const article of latestResult.articles) {
    const cat = article.category ?? 'General'
    if (!byCategoryMap.has(cat)) byCategoryMap.set(cat, [])
    byCategoryMap.get(cat)!.push(article)
  }
  const byCategory = [...byCategoryMap.entries()].slice(0, 4).map(([name, articles]) => ({
    id: name.toLowerCase().replace(/\s+/g, '-'),
    name,
    articles: articles.slice(0, 4),
  }))

  return {
    topStories,
    yourNews,
    byCategory,
    latest: latestResult.articles,
    countries: countries ?? [],
    timestamp: new Date().toISOString(),
    nextCursor: latestResult.nextCursor,
    hasMore: latestResult.hasMore,
    degraded,
  }
}

export async function getArticlesAction(params: {
  limit?: number
  page?: number
  /** Keyset position from a previous page's `nextCursor`. Preferred over `page`. */
  cursor?: string
  category?: string
  categories?: string[]
  countries?: string[]
  sort?: 'latest' | 'popular'
} = {}) {
  const safe = safeFeedParams(params)
  // The cursor is opaque and self-validating (`decodeArticleCursor` rejects
  // anything malformed, over-long, or carrying an unparseable date), so it is
  // passed through rather than run past a schema that would only re-check base64.
  const cursor = typeof params.cursor === 'string' ? params.cursor : undefined
  return safeRead(
    'articles',
    () =>
      readFeed({
        limit: safe.limit ?? 20,
        page: safe.page ?? 1,
        cursor,
        category: safe.category,
        categories: safe.categories,
        countries: safe.countries,
        sort: safe.sort === 'popular' ? 'popular' : 'latest',
      }),
    { articles: [] as Article[], total: null, nextCursor: null, hasMore: false }
  )
}

export async function getArticleAction(id: string) {
  const safeId = parseOrDefault(idSchema, id, null)
  if (!safeId) return null
  return safeRead('article', () => getArticleById(safeId), null)
}

/**
 * Articles related to this one: the newest that share its tags and category,
 * falling back to the same publisher's latest for an article enrichment has not
 * tagged yet.
 *
 * `getRelatedArticles` has existed in the Mongo layer since the reads were
 * written and nothing ever called it: there was no Server Action, so the
 * article page ended at the body and a reader's only next step was the browser
 * back button. That is a dead end on the one page where the reader has already
 * shown what they are interested in.
 *
 * Fail-soft like every read on this path — an empty list renders no section at
 * all, never an empty "More in …" heading.
 */
export async function getRelatedArticlesAction(articleId: string, limit = 3) {
  const safeId = parseOrDefault(idSchema, articleId, null)
  if (!safeId) return [] as Article[]
  const max = clampInt(limit, 1, 12, 3)
  return safeRead(
    'related',
    // Called from the reader's browser on every article view, uncached on this
    // side — so the API's per-article hour of cache is most of the win.
    () =>
      viaGateway(
        'articles.related',
        () => fetchRelatedArticles(safeId, max),
        () => getRelatedArticles(safeId, max)
      ),
    [] as Article[]
  )
}

export async function getNewsBytesAction(limit = 20) {
  return safeRead(
    'newsbytes',
    () => getNewsByteArticles(clampInt(limit, 1, 100, 20)),
    [] as Article[]
  )
}

export interface SearchArticlesResult {
  articles: Article[]
  /**
   * True when the search could not run (Atlas Search failed or timed out) —
   * NOT when nothing matched. The page says "search is busy" instead of "no
   * results", because the second is a claim about the corpus.
   */
  busy: boolean
}

export async function searchArticlesWithStatusAction(
  query: string,
  limit = 20,
  filters: { category?: string; countryCode?: string } = {},
): Promise<SearchArticlesResult> {
  const safeQuery = parseOrDefault(searchQuerySchema, query, null)
  if (!safeQuery) return { articles: [] as Article[], busy: false }

  const safeFilters =
    filters && typeof filters === 'object'
      ? {
          category: parseOrDefault(boundedTextSchema(50), filters.category, undefined),
          countryCode: parseOrDefault(countryCodeSchema, filters.countryCode, undefined),
        }
      : {}

  try {
    const articles = await searchArticles(safeQuery, clampInt(limit, 1, 100, 20), safeFilters)
    return { articles, busy: false }
  } catch (error) {
    // `SearchBusyError` is already logged where it happened.
    if (!(error instanceof SearchBusyError)) console.error('[feed:search]', error)
    return { articles: [] as Article[], busy: true }
  }
}

export async function searchArticlesAction(
  query: string,
  limit = 20,
  filters: { category?: string; countryCode?: string } = {},
) {
  return (await searchArticlesWithStatusAction(query, limit, filters)).articles
}

/**
 * The nav's category list.
 *
 * Cached, because the answer is identical for every visitor and changes on the
 * timescale of a newsroom's beat mix, not a page view. `news.categories` is
 * empty on the live cluster, so this always takes the derive-from-articles path
 * — a bounded aggregation that still costs ~1.4s. Paying that once an hour is
 * reasonable; paying it on every home-page and nav render, as it was, is what
 * saturated the connection pool.
 *
 * Every reader on a metered connection also benefits: a cached result is served
 * from the same rendered HTML rather than re-derived per visit.
 */
const cachedCategories = unstable_cache(() => getCategories(), ['nav-categories'], {
  revalidate: 3600,
  tags: ['categories'],
})

const cachedTrendingCategories = unstable_cache(
  (limit: number) => getTrendingCategories(limit),
  ['trending-categories'],
  { revalidate: 900, tags: ['categories'] }
)

export async function getCategoriesAction() {
  return safeRead('categories', () => cachedCategories(), [])
}

/**
 * Every interest a reader can pick, from the Servers API; this app's own copy of
 * the list when the API is not configured or does not answer. Never empty.
 */
export async function getInterestsAction(): Promise<Interest[]> {
  return viaGateway(
    'interests',
    async () => {
      const { data } = await gatewayGet<Interest[]>('/v1/news/categories', {}, { revalidate: 3600 })
      return Array.isArray(data) && data.length > 0 ? data : STATIC_INTERESTS
    },
    async () => STATIC_INTERESTS,
    () => STATIC_INTERESTS
  )
}

export async function getTrendingCategoriesAction(limit = 8) {
  return safeRead(
    'trendingCategories',
    () => cachedTrendingCategories(clampInt(limit, 1, 100, 8)),
    []
  )
}

const cachedSourceArticleCounts = unstable_cache(
  () => getSourceArticleCounts(),
  ['source-article-counts'],
  { revalidate: 900, tags: ['sources'] }
)

type ListedSource = Awaited<ReturnType<typeof getSources>>[number] & {
  /** Published articles from this source. Absent when they could not be counted. */
  article_count?: number
}

/** Active sources, most published articles first; by name when the counts are missing. */
export async function getSourcesAction(): Promise<ListedSource[]> {
  const [sources, counts] = await Promise.all([
    safeRead('sources', () => getSources(), []),
    safeRead('sourceArticleCounts', () => cachedSourceArticleCounts(), null),
  ])
  if (!counts) return sources
  return sources
    .map((s) => ({ ...s, article_count: counts[s.id] ?? 0 }))
    .sort((a, b) => b.article_count - a.article_count)
}

/**
 * The bylines filing in the last 30 days, with the feeds they file to.
 *
 * Backs the author filter on the source directory. Cached for an hour: the
 * index is a group over a month of articles, it moves on the timescale of a
 * news cycle rather than a page view, and every visitor to /sources would
 * otherwise pay for the same aggregation.
 */
const loadSourceAuthors = unstable_cache(() => getSourceAuthors(), ['source-authors'], {
  revalidate: 3600,
  tags: ['sources'],
})

export async function getSourceAuthorsAction() {
  return safeRead('source-authors', () => loadSourceAuthors(), [] as SourceAuthor[])
}

export async function getStatsAction() {
  // The category count is composed here rather than queried: `news.categories`
  // is deprecated (it always counted 0), and the honest number is the size of
  // the derived list — which `cachedCategories` already has in hand.
  const [stats, categories] = await Promise.all([
    safeRead('stats', () => getStats(), {
      database: { total_articles: 0, active_sources: 0, today_articles: 0 },
    }),
    safeRead('categories', () => cachedCategories(), [] as Awaited<ReturnType<typeof getCategories>>),
  ])
  return { database: { ...stats.database, categories: categories.length } }
}

export async function getTrendingAuthorsAction(limit = 5) {
  return safeRead('trendingAuthors', () => getTrendingAuthors(clampInt(limit, 1, 100, 5)), {
    trending_authors: [],
  })
}

export async function getSavedArticlesAction(cursor?: string | null) {
  const cookieStore = await cookies()
  const sessionId = cookieStore.get('mukoko_session')?.value
  const safeSessionId = parseOrDefault(idSchema, sessionId, null)
  // Opaque keyset position from the previous page; a malformed one reads page 1.
  const safeCursor = typeof cursor === 'string' && cursor.length <= 512 ? cursor : null
  const read = (key: string) =>
    safeCursor ? getSavedArticles(key, { cursor: safeCursor }) : getSavedArticles(key)

  // Signed-in users read by their stable user key (saves follow the account);
  // any anonymous cookie history is claimed for the user on the way through.
  const subject = await resolveEngagementSubject(safeSessionId ?? undefined)
  if (subject.isUser && subject.key) {
    if (safeSessionId) {
      await claimSessionEngagement(await getDb(), safeSessionId, subject.key)
    }
    return read(subject.key)
  }

  if (!safeSessionId) return { articles: [] as Article[], nextCursor: null }
  return read(safeSessionId)
}

/** Topic slugs are enrichment-generated: lowercase words joined by hyphens. */
const topicSlugRe = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export interface TopicTimeline {
  topic: string
  articles: Article[]
  total: number
  /**
   * False when the read did not complete — NOT when nothing matched.
   *
   * This action used to be the one feed read without `safeRead`, so a timeout
   * threw straight through the page as an HTTP 500: ~21.6k of them on
   * 2026-10-02, mostly to crawlers, and ISR never caches a thrown render, so
   * every retry paid the full scan again. It now never throws, and this flag
   * lets the page say "temporarily unavailable" (and tell crawlers not to index
   * it) instead of claiming nothing was published.
   */
  ok: boolean
  /** True when `total` is a floor: the read stopped at its limit, so there may be more. */
  capped?: boolean
}

export async function getTopicTimelineAction(slug: string, days = 30): Promise<TopicTimeline> {
  const trimmed = typeof slug === 'string' ? slug.trim().toLowerCase().slice(0, 64) : ''
  if (!topicSlugRe.test(trimmed)) {
    return { topic: trimmed, articles: [] as Article[], total: 0, ok: true }
  }
  const window = clampInt(days, 1, 90, 30)
  try {
    // The API matches in Doris and hydrates by `_id`. If it fails, this throws
    // (no direct-read fallback; see `@/lib/nyuchi-api/client`) and the page
    // says "temporarily unavailable" via `ok: false`.
    const result = await viaGateway(
      'topic.timeline',
      () => fetchTopicTimeline(trimmed, window),
      () => getTopicTimeline(trimmed, { days: window })
    )
    return { topic: trimmed, ...result, ok: true }
  } catch (error) {
    console.error('[feed:topic]', error)
    return { topic: trimmed, articles: [] as Article[], total: 0, ok: false }
  }
}

/**
 * The countries onboarding should offer, ranked by what the corpus is actually
 * publishing right now.
 *
 * Cached rather than queried per visitor: the answer is identical for everyone
 * and this backs a first-run modal, so without it every new reader would pay for
 * the same aggregation. An hour is well inside the rate at which coverage moves.
 */
const cachedTopCountries = unstable_cache(
  (limit: number) =>
    viaGateway(
      'coverage.top',
      async () => (await fetchWindowCountries(30)).slice(0, limit),
      () => getTopCountriesByRecentVolume(limit)
    ),
  ['onboarding-top-countries'],
  { revalidate: 3600, tags: ['coverage'] }
)

export async function getTopCountriesAction(limit = 6) {
  return cachedTopCountries(clampInt(limit, 1, 24, 6))
}

/**
 * The country list, from the `places` domain that owns geography.
 *
 * The hand-maintained `COUNTRIES` constant matched `places` exactly at the time
 * of writing, but nothing kept them that way — a country added to the SSOT, or
 * the platform expanding past Africa, would never have reached this app. Now
 * `places` decides which countries exist and what they are called; the constant
 * only supplies the flag and accent colour, which are presentation and not
 * geography.
 *
 * Cached for a day. This is the slowest-moving data the app reads — countries
 * do not change hourly — and every visitor gets the same answer, so querying it
 * per render would be pure waste. `getCountries` is fail-soft to the static
 * list, so a bad read yields a slightly stale picker rather than an empty one.
 */
const cachedCountries = unstable_cache(() => getCountries(), ['places-countries'], {
  revalidate: 86400,
  tags: ['countries'],
})

export async function getCountriesAction() {
  return cachedCountries()
}
