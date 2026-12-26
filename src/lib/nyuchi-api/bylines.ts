/**
 * A byline's stored summary, read from the Servers API
 * (`GET /v1/news/bylines/{slug}`, nyuchi/nyuchi-servers-api#342).
 *
 * WHY
 * ---
 * Every author page used to count its byline's whole year of articles in one
 * MongoDB `$facet` (`getAuthorProfile`). On 2026-12-25 a crawler opened 79
 * distinct bylines in two and a half hours: each was a cold page, each count
 * fetched about 550 full article documents (median 410 ms, up to 10 s), and the
 * hourly page cache could not help because no page was opened twice. The
 * Servers API now keeps one summary per byline, refreshed only when that
 * byline's articles change, so an author page is one point read.
 *
 * WHAT A SUMMARY IS
 * -----------------
 * The same figures `getAuthorProfile` produces, over the same window and the
 * same visibility rule, worked out ahead of time. A person's summary is keyed
 * by `authorSlug(name)`; a desk's by its newsroom and slug, so the scoping that
 * keeps "Staff Reporter" from reading as one journalist holds here too.
 *
 * `not-summarised` is not "no such byline": the summaries fill in as the job
 * walks the corpus, and a byline classified in the last few minutes has none
 * yet. The caller decides what to do with it.
 *
 * SERVER ONLY, like the client it uses.
 */

import { gatewayGet, GatewayError } from './client'
import { getArticlesByIds } from '@/lib/mongodb/articles'
import type { AuthorFacet, AuthorProfile } from '@/lib/mongodb/authors'

/** How long a summary is reused by Next's data cache. The job refreshes every 5 minutes. */
export const BYLINE_SUMMARY_REVALIDATE_SECONDS = 900

/** The Servers API's answer, as `docs/parity/news-bylines.md` describes it. */
export interface BylineSummary {
  key: string
  kind: 'person' | 'desk'
  slug: string
  newsroomId: string | null
  /** Raw spellings in the window, most used first. */
  variants: string[]
  journalistIds: string[]
  total: number
  firstPublished: string | null
  lastPublished: string | null
  sources: AuthorFacet[]
  newsrooms: AuthorFacet[]
  countries: AuthorFacet[]
  topics: AuthorFacet[]
  categories: AuthorFacet[]
  tags: AuthorFacet[]
  recentArticleIds: string[]
  windowDays: number
  computedAt: string
}

export type BylineSummaryResult =
  | { status: 'ok'; summary: BylineSummary }
  | { status: 'not-summarised' }

/**
 * Read one byline's summary. `newsroomId` addresses a desk.
 *
 * Throws `GatewayError` for anything but a summary or a 404: a 503 or a
 * timeout is "we could not look", never "nothing there".
 */
export async function getBylineSummary(
  slug: string,
  newsroomId?: string,
): Promise<BylineSummaryResult> {
  try {
    const { data } = await gatewayGet<BylineSummary>(
      `/v1/news/bylines/${encodeURIComponent(slug)}`,
      { newsroomId },
      { revalidate: BYLINE_SUMMARY_REVALIDATE_SECONDS, tags: ['authors'] },
    )
    return { status: 'ok', summary: data }
  } catch (error) {
    if (error instanceof GatewayError && error.status === 404) return { status: 'not-summarised' }
    throw error
  }
}

function facets(rows: AuthorFacet[] | undefined): AuthorFacet[] {
  return (rows ?? []).filter((r) => typeof r?.key === 'string' && typeof r?.count === 'number')
}

/**
 * The summary as the page's `AuthorProfile`. Only the 24 newest articles are
 * fetched, by id, which is a point read per card.
 */
export async function summaryToProfile(summary: BylineSummary): Promise<AuthorProfile> {
  return {
    ok: true,
    total: summary.total,
    firstPublished: summary.firstPublished ?? undefined,
    lastPublished: summary.lastPublished ?? undefined,
    sources: facets(summary.sources),
    newsrooms: facets(summary.newsrooms),
    countries: facets(summary.countries),
    topics: facets(summary.topics),
    categories: facets(summary.categories),
    tags: facets(summary.tags),
    articles: await getArticlesByIds(summary.recentArticleIds ?? []),
    windowDays: summary.windowDays,
  }
}
