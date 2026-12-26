'use server'

import { unstable_cache } from 'next/cache'

import {
  getAuthorProfile,
  getBylineIdentity,
  getBylineNames,
  type AuthorFacet,
  type AuthorProfile,
  type BylineIdentity,
} from '@/lib/mongodb/authors'
import { getPublisherOrganizationMap } from '@/lib/mongodb/organizations'
import { getSources } from '@/lib/mongodb/sources'
import { authorSlug } from '@/lib/author-identity'
import { gatewayEnabled } from '@/lib/nyuchi-api/client'
import { getBylineSummary, summaryToProfile, type BylineSummary } from '@/lib/nyuchi-api/bylines'

/**
 * How long the byline names and the source-name catalogue are reused.
 *
 * An hour, matching the coverage read. The name list is one read shared by
 * EVERY author page; what is specific to a byline is read per page.
 */
const DIRECTORY_TTL_SECONDS = 3600

/** How many chips each classification panel shows once variants are merged. */
const TAG_CHIP_LIMIT = 12
const CATEGORY_CHIP_LIMIT = 8

/**
 * Thrown when a byline read failed, so that a failure is never an empty answer.
 *
 * `unstable_cache` memoises a RESOLVED value for the full hour and stores
 * nothing for a rejection. Returning the failed read's empty list from the
 * cached function would pin "this platform has no bylines" in front of every
 * author page until the TTL expired; rejecting keeps the failure to the request
 * that hit it.
 */
class BylineReadError extends Error {
  constructor(read: string) {
    super(`byline ${read} read failed`)
    this.name = 'BylineReadError'
  }
}

const loadBylineNames = unstable_cache(
  async (): Promise<string[]> => {
    const { ok, names } = await getBylineNames()
    if (!ok) throw new BylineReadError('names')
    return names
  },
  ['byline-names'],
  { revalidate: DIRECTORY_TTL_SECONDS, tags: ['authors'] }
)

/** `feedSources._id` → the feed's own name, for labelling the sources panel. */
const loadSourceNames = unstable_cache(
  async (): Promise<Record<string, string>> => {
    const sources = await getSources()
    return Object.fromEntries(sources.map((s) => [s.id, s.name]))
  },
  ['author-source-names'],
  { revalidate: DIRECTORY_TTL_SECONDS, tags: ['authors'] }
)

/** A facet row with the label resolved, or the bare id when the catalogue has none. */
export interface LabelledFacet extends AuthorFacet {
  label: string
}

/** A classification row that also addresses the developing-story timeline it belongs to. */
export interface TopicFacet extends LabelledFacet {
  href: string
}

/**
 * The `/topic/[slug]` address for a tag, and the exact inverse of what that
 * page does with it.
 *
 * `getTopicTimeline` matches a tag by turning the slug back into a name —
 * `slug.replace(/-/g, ' ')`, case-insensitively — so the only fold that
 * round-trips is lowercase plus spaces-to-hyphens. `authorSlug` is deliberately
 * NOT used here: it also folds diacritics and strips punctuation, so
 * "Côte d'Ivoire" would address `/topic/cote-d-ivoire`, whose name form
 * ("cote d ivoire") matches nothing and renders as a story with no coverage.
 *
 * A tag that already contains a hyphen ("Anglo-Saxon") survives too: the
 * timeline also tests the slug against the stored tag directly.
 */
function topicHref(value: string): string {
  return `/topic/${encodeURIComponent(value.trim().toLowerCase().replace(/\s+/g, '-'))}`
}

/**
 * Merge rows that are the same thing spelled differently, keeping the
 * most-published spelling as the label.
 *
 * Tags are OPEN by design — no vocabulary, no approval — and the corpus holds
 * them as raw phrases rather than slugs (measured 2026-09-10: "World Cup",
 * "Strait of Hormuz"), with casing variants alongside. Grouping in MongoDB is
 * on the stored value, so "Ghana" and "ghana" arrive as two rows and would
 * render as two identical chips with the count split between them. Folding here
 * rather than in the aggregation keeps the raw spelling available to show.
 */
function foldTopics(rows: AuthorFacet[], limit: number): TopicFacet[] {
  const merged = new Map<string, TopicFacet>()
  for (const row of rows) {
    const key = row.key.trim().toLowerCase()
    if (!key) continue
    const existing = merged.get(key)
    // Rows arrive count-descending, so the first spelling seen is the most used.
    if (existing) existing.count += row.count
    else merged.set(key, { key, count: row.count, label: row.key.trim(), href: topicHref(row.key) })
  }
  return [...merged.values()].sort((a, b) => b.count - a.count).slice(0, limit)
}

export interface AuthorPage {
  /** How the byline is spelled, from the corpus — never reconstructed from the slug. */
  name: string
  slug: string
  /**
   * True when this page is a newsroom's DESK rather than a person.
   *
   * The page must say so. "Staff Reporter" files under ten mastheads in four
   * countries, and a reader shown 198 articles under one heading will read it
   * as one journalist unless told otherwise.
   */
  desk: boolean
  /** The masthead a desk page is scoped to. Always set when `desk` is true. */
  newsroom?: { id: string; name: string }
  profile: AuthorProfile
  sources: LabelledFacet[]
  newsrooms: LabelledFacet[]
  /** Open-vocabulary tags, folded onto one spelling each, each addressing its timeline. */
  tags: TopicFacet[]
  /** The closed, platform-wide 40 interest categories. Already slugs in the corpus. */
  categories: TopicFacet[]
}

function label(rows: AuthorFacet[], names: Record<string, string>): LabelledFacet[] {
  return rows.map((row) => ({ ...row, label: names[row.key] ?? row.key }))
}

/**
 * What the page is allowed to say, and there are three answers rather than two.
 *
 * `not-found` is a claim — "this platform carries no such byline" — and it is
 * only sound when we actually looked. `unavailable` is the case where we did
 * not, and it exists because the two were collapsed into `null` and a cluster
 * timeout was being served to readers as a 'Byline not found' page over real
 * journalists with real articles.
 */
export type AuthorPageResult =
  | { status: 'ok'; page: AuthorPage }
  | { status: 'not-found' }
  | { status: 'unavailable' }

/**
 * Find the byline a URL slug refers to.
 *
 * `undefined` means we looked and nothing visible is filed under this slug. A
 * failed read does not return at all: it throws.
 */
async function findIdentity(slug: string): Promise<BylineIdentity | undefined> {
  const wanted = authorSlug(slug)
  if (!wanted) return undefined
  const variants = (await loadBylineNames()).filter((name) => authorSlug(name) === wanted)
  const { ok, identity } = await getBylineIdentity(wanted, variants)
  if (!ok) throw new BylineReadError('identity')
  return identity
}

/**
 * The author page, or why there is not one.
 *
 * ⚠️ This used to return `AuthorPage | null`, and the null was load-bearing in
 * two incompatible ways at once: "this URL names nobody" AND "the byline
 * read failed, so we have no idea". The page turned both into `notFound()`, so
 * for as long as that read was timing out, every byline
 * on the platform answered 'Byline not found' — an outage rendered as a
 * statement about named journalists. The two are separated here, at the only
 * place that can still tell them apart.
 *
 * ## Desk bylines are scoped, not merged
 *
 * `newsroomSlug` is required for a desk byline and rejected for a person. A
 * desk URL without a newsroom cannot be answered truthfully, so it 404s rather
 * than falling back to the merged view. Those ARE `not-found`: we looked.
 */
export async function getAuthorPageAction(
  slug: string,
  newsroomSlug?: string
): Promise<AuthorPageResult> {
  if (gatewayEnabled()) {
    const stored = await fromSummary(slug, newsroomSlug)
    if (stored) return stored
  }
  return fromArticles(slug, newsroomSlug)
}

/**
 * The page from the byline's stored summary on the Servers API, or `null` when
 * it has none yet.
 *
 * One point read replaces the whole-year count. The rules about which URLs
 * exist are the same as `fromArticles`: a person has one address, a desk is
 * answered only scoped to a masthead it filed to.
 *
 * `null` (no summary yet) falls back to counting the articles, which is how
 * every page worked before. That only happens while the summaries are first
 * filling in, and for a byline classified in the last few minutes. A failed
 * read is `unavailable`, never a fall back: moving the load onto MongoDB when
 * the API is struggling is the outage pattern `nyuchi-api/client.ts` describes.
 */
async function fromSummary(slug: string, newsroomSlug?: string): Promise<AuthorPageResult | null> {
  const wanted = authorSlug(slug)
  if (!wanted) return { status: 'not-found' }
  try {
    let summary: BylineSummary | undefined
    let newsroom: { id: string; name: string } | undefined
    const organizations = await getPublisherOrganizationMap()
    if (newsroomSlug) {
      const mast = authorSlug(newsroomSlug)
      // Mastheads are named, not addressed by id, in the URL. Two organisations
      // can fold to one slug, so each is tried; the summary exists only for the
      // one(s) this desk actually filed to.
      for (const [id, org] of organizations.entries()) {
        if (authorSlug(org.name) !== mast) continue
        const found = await getBylineSummary(wanted, id)
        if (found.status === 'ok') {
          summary = found.summary
          newsroom = { id, name: org.name }
          break
        }
      }
    } else {
      const found = await getBylineSummary(wanted)
      if (found.status === 'ok') summary = found.summary
    }
    if (!summary) return null
    // A summary with nothing in the window is a real nothing, as an identity
    // with no visible articles is in `fromArticles`.
    if (summary.total === 0) return { status: 'not-found' }
    const desk = summary.kind === 'desk'
    // A person's summary answers only its own address, a desk's only a scoped one.
    if (desk !== Boolean(newsroom)) return { status: 'not-found' }

    const profile = await summaryToProfile(summary)
    return {
      status: 'ok',
      page: await assemble({
        name: summary.variants[0] ?? wanted,
        slug: wanted,
        desk,
        newsroom,
        profile,
        organizations,
      }),
    }
  } catch (error) {
    console.error('[authors.fromSummary]', error)
    return { status: 'unavailable' }
  }
}

async function assemble(parts: {
  name: string
  slug: string
  desk: boolean
  newsroom?: { id: string; name: string }
  profile: AuthorProfile
  organizations: Awaited<ReturnType<typeof getPublisherOrganizationMap>>
}): Promise<AuthorPage> {
  const { profile, organizations } = parts
  const sourceNames = await loadSourceNames()
  const newsroomNames = Object.fromEntries(
    [...organizations.entries()].map(([id, org]) => [id, org.name])
  )
  return {
    name: parts.name,
    slug: parts.slug,
    desk: parts.desk,
    newsroom: parts.newsroom,
    profile,
    sources: label(profile.sources, sourceNames),
    newsrooms: label(profile.newsrooms, newsroomNames),
    tags: foldTopics(profile.tags, TAG_CHIP_LIMIT),
    categories: foldTopics(profile.categories, CATEGORY_CHIP_LIMIT),
  }
}

/** The page counted from the byline's articles: the path before the stored summaries. */
async function fromArticles(slug: string, newsroomSlug?: string): Promise<AuthorPageResult> {
  let identity: BylineIdentity | undefined
  try {
    identity = await findIdentity(slug)
  } catch (error) {
    // Deliberately not narrowed to `BylineReadError`: an identity
    // check across the `unstable_cache` boundary is not something to stake a
    // reader's 404 on, and anything else thrown from here is a bug whose honest
    // response is the same 5xx. What must never happen is falling through to
    // `not-found`.
    console.error('[authors.getAuthorPageAction]', error)
    return { status: 'unavailable' }
  }
  if (!identity) return { status: 'not-found' }

  const organizations = await getPublisherOrganizationMap()

  let newsroom: { id: string; name: string } | undefined
  if (identity.desk) {
    if (!newsroomSlug) return { status: 'not-found' }
    const wanted = authorSlug(newsroomSlug)
    for (const id of identity.newsroomIds) {
      const org = organizations.get(id)
      if (org && authorSlug(org.name) === wanted) {
        newsroom = { id, name: org.name }
        break
      }
    }
    // A desk byline whose newsroom segment matches none of the mastheads it has
    // actually filed to. Answering it with the unscoped profile is exactly the
    // false attribution the scoping exists to prevent.
    if (!newsroom) return { status: 'not-found' }
  } else if (newsroomSlug) {
    // A person's page has one address. Serving the same profile at a second,
    // newsroom-prefixed URL would split its ranking across two of them.
    return { status: 'not-found' }
  }

  const profile = await getAuthorProfile({
    variants: identity.variants,
    newsroomIds: newsroom ? [newsroom.id] : undefined,
  })

  return {
    status: 'ok',
    page: await assemble({
      name: identity.name,
      slug: identity.slug,
      desk: identity.desk,
      newsroom,
      profile,
      organizations,
    }),
  }
}
