/**
 * Reads behind `/author`: what one byline has actually published.
 *
 * There is no author id anywhere in this platform. `author.name` is free text a
 * publisher wrote, and the URL slug is a lossy fold of it (case, spacing,
 * punctuation and diacritics all collapse), so a slug cannot be turned back
 * into a name. Three reads get from one to the other:
 *
 * 1. `getBylineNames` lists every distinct raw spelling. Shared by all author
 *    pages through an hourly cache.
 * 2. `getBylineIdentity` takes the spellings that fold to one slug and says how
 *    much each published and for which newsrooms.
 * 3. `getAuthorProfile` answers everything the page shows, from ONE `$facet`.
 *
 * ## Why the name list carries no counts
 *
 * Until 2026-12-22 reads 1 and 2 were a single `$group` that counted every
 * article for every byline, on whichever author page was opened first. Its cost
 * is one index key per ARTICLE. The corpus went from 65,203 articles in
 * September to 824,297, the read stopped finishing (an `explain` did not return
 * in 60 s, against a 15 s limit), and because a failed read is never cached the
 * next page started the same scan again: half of all author pages answered 500.
 * (One entry per byline with its counts would also be near `unstable_cache`'s
 * 2 MB limit by now; the bare names are about 0.3 MB.)
 *
 * Listing names costs one key per BYLINE: with no `$match` in front of it, a
 * `$group` on an index's leading field is a `DISTINCT_SCAN`, which jumps from
 * one name to the next. Measured live: 15,275 keys, 0.5 s. The counts are then
 * read for one byline only, from the covering index (8,225 keys, 80 ms, for the
 * busiest byline there is).
 *
 * ⚠️ So do not put a `$match` in front of the name list. Any filter on a field
 * other than the name turns it back into a walk of the whole index. Visibility
 * and the window are applied by read 2, where they cost nothing.
 *
 * ## A failed read is never a finding
 *
 * All three carry `ok`, so the caller can tell "we could not look" from "there
 * is nothing there". A list that came back empty because the cluster timed out
 * must never reach a reader as the statement that a journalist does not exist.
 *
 * A year is the window because the corpus is younger than that, so today it is
 * every article the platform holds while still bounding the read as the corpus
 * grows. The page states the window rather than implying it is a career total.
 */

import { getDb, QUERY_MAX_TIME_MS } from './client'
import { clampInt } from '@/lib/safety'
import { getArticlesByIds } from './articles'
import { isDeskByline } from '@/lib/author-identity'
import type { Article } from '@/lib/api'

export const AUTHOR_WINDOW_DAYS = 365

/**
 * Ceiling on the name list: 15,274 names on the live corpus (2026-12-22).
 *
 * Exists so a pipeline fault that starts minting bylines cannot grow the cached
 * entry past `unstable_cache`'s 2 MB. Reaching it would hide real bylines, so
 * the read says so in the log.
 */
export const BYLINE_NAMES_LIMIT = 100_000

/** How many rows each breakdown panel carries. Enough to be useful, few enough to read. */
const PANEL_LIMIT = 10
const TAG_PANEL_LIMIT = 18
const ARTICLE_LIMIT = 24

function windowStart(days = AUTHOR_WINDOW_DAYS): Date {
  return new Date(Date.now() - days * 86400_000)
}

/**
 * Options every byline read carries: our time limit, and a secondary to run on.
 *
 * Author pages are cached for an hour, so replication lag is nothing to them,
 * and the primary is where the whole platform's writes and the app's other
 * reads compete. On the first preview of this change the name list ran out its
 * 15 s on the primary, where the same read took 76 to 545 ms on a secondary.
 * Why the primary was that slow was not established; a cold index is likely.
 */
const BYLINE_READ = {
  maxTimeMS: QUERY_MAX_TIME_MS,
  readPreference: 'secondaryPreferred',
} as const

/** Articles a reader may see: not rejected by ingestion, not removed by moderation. */
const VISIBLE = {
  status: { $ne: 'rejected' },
  moderationStatus: { $ne: 'removed' },
} as const

export interface BylineIdentity {
  /** The URL segment. */
  slug: string
  /** How the byline is spelled on the page — the most-published raw variant. */
  name: string
  /**
   * Every raw `author.name` spelling that folds to this slug.
   *
   * Untrimmed, exactly as stored: the profile read matches on these with `$in`,
   * which the byline index serves and a case-insensitive regex never could.
   */
  variants: string[]
  articles: number
  /** Newsroom ids (`articles.mediaOrganizationId`) this byline has filed to. */
  newsroomIds: string[]
  /** True when this is a newsroom's desk, not a person — see `@/lib/author-identity`. */
  desk: boolean
}

/** Every raw byline spelling, and whether that is an answer at all. */
export interface BylineNames {
  /** False when the read failed. `names` is then empty but means NOTHING. */
  ok: boolean
  names: string[]
}

/** One byline, or why there is not one. */
export interface BylineLookup {
  /** False when the read failed. A missing `identity` then means NOTHING. */
  ok: boolean
  /** Absent, with `ok`, when no visible article in the window carries the byline. */
  identity?: BylineIdentity
}

/**
 * The index the per-byline read uses, named so the planner does not race for it.
 *
 * `authorName_1_datePublished_-1_covering` holds every field that read matches
 * and groups on, so it never touches an article document. The planner already
 * picks it, but only after trying five candidates.
 */
export const BYLINE_INDEX = 'authorName_1_datePublished_-1_covering'

function isMissingHintError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err)
  return /hint provided does not correspond to an existing index|bad hint/i.test(message)
}

/**
 * Every distinct raw `author.name`, including bylines with nothing visible.
 *
 * The bare `$group` is the point: see "Why the name list carries no counts" in
 * the header before adding a stage in front of it.
 */
export async function getBylineNames(): Promise<BylineNames> {
  try {
    const db = await getDb()
    const rows = await db
      .collection('articles')
      // `author.name`, never `$author`: the byline is a Schema.org sub-document,
      // and grouping on the object renders every row as "[object Object]".
      .aggregate<{ _id: unknown }>(
        [{ $group: { _id: '$author.name' } }, { $limit: BYLINE_NAMES_LIMIT }],
        BYLINE_READ
      )
      .toArray()

    if (rows.length >= BYLINE_NAMES_LIMIT) {
      console.error(`[authors.getBylineNames] more than ${BYLINE_NAMES_LIMIT} bylines; some author pages will 404`)
    }

    const names = rows
      .map((row) => row._id)
      .filter((name): name is string => typeof name === 'string' && name.trim() !== '')
    return { ok: true, names }
  } catch (error) {
    console.error('[authors.getBylineNames]', error)
    return { ok: false, names: [] }
  }
}

/**
 * The byline behind one slug, from the raw spellings that fold to it.
 *
 * `variants` must be spellings of ONE byline (`names.filter(...)` on the slug);
 * this read does not check that, it only counts them.
 */
export async function getBylineIdentity(slug: string, variants: string[]): Promise<BylineLookup> {
  if (variants.length === 0) return { ok: true }

  try {
    const db = await getDb()
    const readCounts = (hint?: string) => db
      .collection('articles')
      .aggregate<{ _id: string; articles: number; newsroomIds: (string | null)[] }>(
        [
          {
            $match: {
              ...VISIBLE,
              datePublished: { $gte: windowStart() },
              'author.name': { $in: variants },
            },
          },
          {
            $group: {
              _id: '$author.name',
              articles: { $sum: 1 },
              newsroomIds: { $addToSet: '$mediaOrganizationId' },
            },
          },
          { $sort: { articles: -1, _id: 1 } },
        ],
        hint ? { ...BYLINE_READ, hint } : BYLINE_READ
      )
      .toArray()

    // A dropped or renamed index must cost speed, not the page: read again
    // unhinted, and say so, rather than publish an outage as "no such byline".
    let rows: Awaited<ReturnType<typeof readCounts>>
    try {
      rows = await readCounts(BYLINE_INDEX)
    } catch (err) {
      if (!isMissingHintError(err)) throw err
      console.error(`[authors] index ${BYLINE_INDEX} is missing; reading unhinted`, err)
      rows = await readCounts()
    }
    if (rows.length === 0) return { ok: true }

    // Ordered by article count, so the first spelling is the most-published one
    // and becomes the display name.
    const name = rows[0]._id.trim()
    const newsroomIds = new Set<string>()
    for (const row of rows) {
      for (const id of row.newsroomIds) {
        if (typeof id === 'string' && id !== '') newsroomIds.add(id)
      }
    }

    return {
      ok: true,
      identity: {
        slug,
        name,
        variants: rows.map((row) => row._id),
        articles: rows.reduce((sum, row) => sum + row.articles, 0),
        newsroomIds: [...newsroomIds],
        desk: isDeskByline(name),
      },
    }
  } catch (error) {
    console.error('[authors.getBylineIdentity]', error)
    return { ok: false }
  }
}

/** One row of a breakdown panel: a thing, and how often this byline filed under it. */
export interface AuthorFacet {
  key: string
  count: number
}

export interface AuthorProfile {
  /**
   * False when the read failed, so every figure below is absent rather than
   * zero. `total: 0` is otherwise ambiguous: a byline whose window has aged
   * out reads identically to a byline whose read timed out, and only one of
   * those is a statement about the journalist.
   */
  ok: boolean
  total: number
  firstPublished?: string
  lastPublished?: string
  /** Feed sources, by id — the caller resolves names from the source catalogue. */
  sources: AuthorFacet[]
  /** Newsrooms, by `mediaOrganizationId` — resolved against the publisher catalogue. */
  newsrooms: AuthorFacet[]
  /** ISO country codes. */
  countries: AuthorFacet[]
  /** `engagement.topics` — the closed 12 the pipeline classifies against. */
  topics: AuthorFacet[]
  /** `engagement.interest_categories` — the closed, platform-wide 40. */
  categories: AuthorFacet[]
  /** `engagement.tags` — open by design, so this is the only unbounded vocabulary here. */
  tags: AuthorFacet[]
  articles: Article[]
  windowDays: number
}

/** A genuine nothing: the match ran and found no articles. */
const EMPTY_PROFILE: AuthorProfile = {
  ok: true,
  total: 0,
  sources: [],
  newsrooms: [],
  countries: [],
  topics: [],
  categories: [],
  tags: [],
  articles: [],
  windowDays: AUTHOR_WINDOW_DAYS,
}

/** Not a nothing: we could not look. Shaped the same, claims the opposite. */
const UNAVAILABLE_PROFILE: AuthorProfile = { ...EMPTY_PROFILE, ok: false }

/** A `$group`/`$sort`/`$limit` breakdown over one already-unwound field. */
function tally(limit: number) {
  return [
    { $group: { _id: '$k', count: { $sum: 1 } } },
    { $match: { _id: { $type: 'string', $ne: '' } } },
    { $sort: { count: -1, _id: 1 } },
    { $limit: limit },
  ]
}

function toFacets(rows: Array<{ _id: unknown; count: number }> | undefined): AuthorFacet[] {
  return (rows ?? []).map((r) => ({ key: String(r._id), count: r.count }))
}

/**
 * Everything the author page shows, from one pass over the byline's articles.
 *
 * `newsroomIds`, when given, scopes the whole profile to those newsrooms. That
 * is not an optional refinement — it is how a DESK byline is made truthful.
 * "Staff Reporter" is 198 articles across ten newsrooms in four countries, and
 * an unscoped profile would present all of them as one writer's work.
 *
 * One `$facet` rather than seven queries: the `$match` is the expensive half (it
 * fetches every article the byline filed), so running it once and branching
 * afterwards is the difference between one pass and seven.
 */
export async function getAuthorProfile(params: {
  variants: string[]
  newsroomIds?: string[]
  articleLimit?: number
}): Promise<AuthorProfile> {
  const variants = params.variants.filter((v) => typeof v === 'string' && v.trim() !== '')
  if (variants.length === 0) return EMPTY_PROFILE

  const articleLimit = clampInt(params.articleLimit, 1, 60, ARTICLE_LIMIT)

  try {
    const db = await getDb()
    const match: Record<string, unknown> = {
      ...VISIBLE,
      datePublished: { $gte: windowStart() },
      'author.name': { $in: variants },
    }
    if (params.newsroomIds?.length) {
      match.mediaOrganizationId = { $in: params.newsroomIds }
    }

    const [result] = await db
      .collection('articles')
      .aggregate<{
        totals: Array<{ total: number; first?: Date; last?: Date }>
        sources: Array<{ _id: unknown; count: number }>
        newsrooms: Array<{ _id: unknown; count: number }>
        countries: Array<{ _id: unknown; count: number }>
        topics: Array<{ _id: unknown; count: number }>
        categories: Array<{ _id: unknown; count: number }>
        tags: Array<{ _id: unknown; count: number }>
        recent: Array<{ _id: string }>
      }>(
        [
          { $match: match },
          {
            $facet: {
              totals: [
                {
                  $group: {
                    _id: null,
                    total: { $sum: 1 },
                    first: { $min: '$datePublished' },
                    last: { $max: '$datePublished' },
                  },
                },
              ],
              sources: [{ $project: { k: '$feedSourceId' } }, ...tally(PANEL_LIMIT)],
              newsrooms: [{ $project: { k: '$mediaOrganizationId' } }, ...tally(PANEL_LIMIT)],
              countries: [{ $project: { k: '$countryCode' } }, ...tally(PANEL_LIMIT)],
              topics: [
                { $unwind: '$engagement.topics' },
                { $project: { k: '$engagement.topics' } },
                ...tally(PANEL_LIMIT),
              ],
              categories: [
                { $unwind: '$engagement.interest_categories' },
                { $project: { k: '$engagement.interest_categories' } },
                ...tally(PANEL_LIMIT),
              ],
              tags: [
                { $unwind: '$engagement.tags' },
                {
                  // `engagement.tags` elements are plain slugs on articles the
                  // current pipeline enriched and `{slug, name}` objects on
                  // older ones. Reading only one shape would silently report a
                  // long-serving byline as having no tags at all.
                  $project: {
                    k: {
                      $cond: [
                        { $eq: [{ $type: '$engagement.tags' }, 'object'] },
                        '$engagement.tags.slug',
                        '$engagement.tags',
                      ],
                    },
                  },
                },
                ...tally(TAG_PANEL_LIMIT),
              ],
              recent: [
                { $sort: { datePublished: -1 } },
                { $limit: articleLimit },
                { $project: { _id: 1 } },
              ],
            },
          },
        ],
        BYLINE_READ
      )
      .toArray()

    if (!result) return EMPTY_PROFILE

    const totals = result.totals[0]
    return {
      ok: true,
      total: totals?.total ?? 0,
      firstPublished: totals?.first?.toISOString(),
      lastPublished: totals?.last?.toISOString(),
      sources: toFacets(result.sources),
      newsrooms: toFacets(result.newsrooms),
      countries: toFacets(result.countries),
      topics: toFacets(result.topics),
      categories: toFacets(result.categories),
      tags: toFacets(result.tags),
      articles: await getArticlesByIds(result.recent.map((r) => r._id)),
      windowDays: AUTHOR_WINDOW_DAYS,
    }
  } catch (error) {
    console.error('[authors.getAuthorProfile]', error)
    return UNAVAILABLE_PROFILE
  }
}
