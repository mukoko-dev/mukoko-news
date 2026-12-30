/**
 * Server-side MongoDB article queries.
 * Maps MongoDB v3.1 schema (camelCase) → Article type used by components.
 * Import only in Server Components, Route Handlers, or Server Actions.
 */

import type { Collection, Db, Filter, FindCursor } from 'mongodb'
import { getDb, QUERY_MAX_TIME_MS } from './client'
import { stripHtml } from '@/lib/utils'
import { clampInt, MAX_LIMIT, MAX_PAGE } from '@/lib/safety'
import { getPublisherOrganization, type PublisherOrganization } from './organizations'
import type { Article, SourceSignals } from '@/lib/api'

interface MongoArticle {
  /**
   * The enrichment worker's one-paragraph summary. Provenance, on the
   * enrichment write surface — read-only from this app's side.
   */
  aiSummary?: string
  _id: string
  _schemaVersion: string
  feedSourceId: string
  mediaOrganizationId: string
  externalUrl: string
  headline: string
  slug: string
  inLanguage: string
  status: string
  moderationStatus?: string
  isApproved: boolean
  scrapedAt: Date
  createdAt: Date
  updatedAt: Date
  description?: string
  articleBody?: string
  articleBodyProcessed?: string
  articleBodyMarkdown?: string
  articleSection?: string
  datePublished?: Date
  // Schema.org sub-document, NOT a string — both ingestion paths write
  // `{ '@type': 'Person', name }` (see sources.ts / analytics.ts, which already
  // read it this way). It was never declared here, so `toArticle` never mapped
  // it and `Article.author` was undefined for every article in the corpus.
  author?: { '@type'?: string; name?: string }
  // Image has been stored in several shapes across pipeline versions:
  //   schema.org array:  image: [{ url }]       (fly-worker rss/newsdata collectors)
  //   schema.org object: image: { url }         (parser intermediate)
  //   flat string:       image: "https://…"
  //   flat field:        imageUrl / image_url   (processing worker / edge cache)
  image?: Array<{ '@type'?: string; url?: string }> | { '@type'?: string; url?: string } | string
  imageUrl?: string
  image_url?: string
  wordCount?: number
  readingTimeMinutes?: number
  categoryIds?: string[]
  tagIds?: string[]
  // Current schema keeps categories + keywords under an `engagement` subdocument.
  // Elements may be plain strings (slug/name) or objects — handle both.
  engagement?: {
    interest_categories?: Array<string | { id?: string; category_id?: string; slug?: string; name?: string }>
    tags?: Array<string | { id?: string; slug?: string; name?: string }>
  }
  qualityScore?: number
  aiProcessed?: boolean
  embedding?: number[]
  searchScore?: number
  vectorSearchScore?: number
}

interface MongoFeedSource {
  _id: string
  name: string
  countryCode: string
  mediaOrganizationId: string
  /**
   * The publisher's own site and feed endpoint. Measured 2026-09-10: `feedUrl`
   * is an http(s) URL on 587 of 587 sources, `sourceUrl` on 479. Both are
   * already in every document these reads fetch (the feed-source lookups are
   * unprojected), so carrying them costs no extra IO.
   */
  feedUrl?: string
  sourceUrl?: string
  /**
   * When the pipeline last SUCCESSFULLY read this feed.
   *
   * Deliberately this and not `lastFetchedAt`, which is the last *attempt*, nor
   * `sourceHealth`/`consecutiveFailures`/`lastFetchError`, which are the
   * attempt's verdict. Measured on the live cluster 2026-09-11: of the 387
   * active sources sitting in `lastFetchStatus: 'error'`, **351 (91%) carry our
   * own MongoDB read timeout** (`…mongodb.net:27017: The read operation timed
   * out`) as the source's fetch error — so the platform had marked 351 named
   * newsrooms `critical`/`failing` for the crime of our database being slow.
   * Only 28 carry a real publisher-side HTTP status. Publishing that as a
   * statement about a publisher would be publishing our outage as their fault.
   *
   * `lastSuccessfulFetchAt` cannot make that mistake: it is a timestamp of a
   * thing that demonstrably happened, and it says nothing about whose fault a
   * gap is. On the same measurement 138 sources had succeeded within 24h and
   * 238 within a week — i.e. the feeds are overwhelmingly fine and the health
   * field was simply wrong.
   */
  lastSuccessfulFetchAt?: Date
  /** How many articles the platform holds from this source. */
  articleCount?: number
  /** When this source was first registered — "delivering since". */
  createdAt?: Date
  /**
   * How the source's country was established: `declared` (the catalogue country
   * we queried), `tld` (its own ccTLD corroborates it), `assumed` (registered
   * before the field existed and nothing corroborates it).
   *
   * Carried BECAUSE it is unflattering. Measured 2026-09-11 across the 414
   * active sources: 80 declared, 117 tld, **217 assumed** — and the assumed set
   * is where `theguardian.com` sits filed as Zimbabwean. A country shown with
   * no provenance reads as a fact; shown as `assumed` it reads as what it is.
   */
  countryCodeSource?: string
}

/**
 * The signals about a source the platform can actually stand behind.
 *
 * ## Why there is no score here
 *
 * There is a `feedSources.trustScore`, every active source carries one, and it
 * used to be rendered on every article page as **"Source trust score"** with a
 * band label. It was withdrawn on 2026-09-11 (owner decision) because it does
 * not measure trust. It is `(avgQuality*0.7 + volume*0.3)*100` over a 7-day
 * window — i.e. *has this source lately published a lot of long, fluent text* —
 * and measured on the live cluster that produces:
 *
 *  - **200 of the 201 sources scoring >= 70 ("Established") have a feed the
 *    platform records as broken**; exactly one is healthy, and the 23 genuinely
 *    healthy sources all sit in the LOWEST band;
 *  - `src-malawivoice-mw`, which carries 45+ foreign-language casino-affiliate
 *    pages, scores **85.8 -> "Established"**, because a fluent SEO page scores
 *    *well* on `content_depth`;
 *  - `news.sourceScoreHistory`, which this module's own comments claimed audits
 *    every change to it, is **empty** — 0 rows. There is no trail.
 *
 * A composite that rates a casino-spam farm above almost every real newsroom on
 * the platform is not a weak signal, it is a wrong one, and this repo's rule
 * for wrong values is the one the pipeline's country backfill states: *a null
 * is a known gap, a wrong value is a silent error every reader takes as fact.*
 * The score comes back when the pipeline folds feed reliability into it; until
 * then nothing here reads it.
 *
 * Returns `undefined` when the source record itself is absent, so callers can
 * omit the panel rather than render an empty one.
 */
function resolveSourceSignals(source?: MongoFeedSource): SourceSignals | undefined {
  if (!source) return undefined

  const articles =
    typeof source.articleCount === 'number' && Number.isFinite(source.articleCount)
      ? Math.max(0, Math.trunc(source.articleCount))
      : undefined

  // A closed set, and anything else is dropped rather than passed through. The
  // field is written by the pipeline and Mongo's validators accept unknown
  // values, so an unrecognised string must not reach the page and be rendered
  // as though it were a provenance the platform recognises.
  const provenance =
    source.countryCodeSource === 'declared' ||
    source.countryCodeSource === 'tld' ||
    source.countryCodeSource === 'assumed'
      ? source.countryCodeSource
      : undefined

  return {
    article_count: articles,
    last_successful_fetch_at: source.lastSuccessfulFetchAt?.toISOString(),
    delivering_since: source.createdAt?.toISOString(),
    country_code_source: provenance,
  }
}

/**
 * The publisher's own website for a feed source, or undefined.
 *
 * `sourceUrl` is the site; `feedUrl` is the RSS endpoint on that same site, so
 * its host is the publisher's either way. Only the host is consumed downstream
 * (`@/lib/publisher-icon`), which is why the feed URL is an acceptable second
 * choice rather than a guess.
 */
function resolveSourceSiteUrl(source?: MongoFeedSource): string | undefined {
  const candidates = [source?.sourceUrl, source?.feedUrl]
  for (const candidate of candidates) {
    const trimmed = candidate?.trim()
    if (trimmed && /^https?:\/\//i.test(trimmed)) return trimmed
  }
  return undefined
}

/**
 * Resolve an article's image URL across the schema variants the pipeline has
 * written over time (schema.org array/object, a flat string, or a flat
 * imageUrl / image_url field). Returns the first non-empty candidate.
 */
function resolveImageUrl(doc: MongoArticle): string | null {
  const img = doc.image
  let fromImage: string | undefined
  if (Array.isArray(img)) fromImage = img[0]?.url
  else if (img && typeof img === 'object') fromImage = img.url
  else if (typeof img === 'string') fromImage = img

  return fromImage || doc.imageUrl || doc.image_url || null
}

/** Human-readable label for a category/tag entry that may be a string or object. */
function entryLabel(entry: string | { id?: string; category_id?: string; slug?: string; name?: string }): string | undefined {
  if (typeof entry === 'string') return entry.trim() || undefined
  return entry.name || entry.slug || entry.id || entry.category_id || undefined
}

/**
 * Resolve an article's primary category. Current schema stores categories under
 * `engagement.interest_categories`; fall back to the legacy `articleSection`
 * (which the RSS collector hardcodes to "general").
 */
function resolveCategory(doc: MongoArticle): string | undefined {
  const cats = doc.engagement?.interest_categories
  if (Array.isArray(cats) && cats.length) {
    const label = entryLabel(cats[0])
    if (label) return label
  }
  // Fall back to `articleSection` ONLY when it carries real signal. The collectors
  // hardcode it to "general" at ingestion, so an un-enriched article would otherwise
  // render a misleading "general" badge (the "everything is "general"" symptom).
  // Genuinely-classified "general" comes from `interest_categories` above and is kept.
  const section = doc.articleSection?.trim()
  if (section && section.toLowerCase() !== 'general') return section
  return undefined
}

/** Map `engagement.tags` (strings or objects) onto the Article keyword shape. */
function resolveKeywords(doc: MongoArticle): Article['keywords'] {
  const tags = doc.engagement?.tags
  if (!Array.isArray(tags) || tags.length === 0) return undefined
  const mapped = tags
    .map((t) => {
      if (typeof t === 'string') {
        const v = t.trim()
        return v ? { id: v, name: v, slug: v } : null
      }
      const name = t.name || t.slug || t.id
      if (!name) return null
      return { id: t.id || t.slug || name, name, slug: t.slug || t.id || name }
    })
    .filter((k): k is { id: string; name: string; slug: string } => k !== null)
  return mapped.length ? mapped : undefined
}

/**
 * Fields a LIST read must never pull.
 *
 * Mukoko's readers are on African mobile networks where data is metered and
 * expensive, so every byte in a feed response is a byte someone pays for — and
 * these are the biggest bytes in the collection. `embedding` is 1024 floats of
 * BGE-M3 output that only vector search reads; the three body renditions are the
 * full article text, which no card renders (`article.content` is consumed on the
 * detail page and in its JSON-LD, nowhere else — grep before widening this).
 *
 * Excluding them cuts a 20-article feed response from hundreds of KB to a few,
 * and cuts the server-side FETCH proportionally: the fetch of fat documents, not
 * the index scan, is what makes these queries slow (measured: 3,000 documents =
 * 1.4s, 20,000 = 50s, on an IXSCAN costing 2.2s of that).
 *
 * The single-article reads (`getArticleById`, `getArticleBySlug`) deliberately do
 * NOT use this — that is the one page that needs the body.
 */
/**
 * Where the list reads come from: `articles`, or `articleCards` once the cards
 * are complete and kept current (scale step 12, mukoko-dev/mukoko-news#330).
 *
 * A card is the article document without the four fields `LIST_PROJECTION`
 * drops. `LIST_PROJECTION` alone cannot stop MongoDB fetching those fields: the
 * FETCH stage reads the whole document and projects afterwards, so a 20-card
 * feed still pulls 20 bodies and 20 embeddings into the cluster's memory.
 *
 * There is no setting and no secret: the data decides. Cards are written by an
 * always-on follower of the `articles` change stream (mukoko-ingestion-pipeline,
 * `jobs/article_cards.py`), and two documents in `news.pipelineState` say
 * whether they can be trusted:
 *
 * - `article-cards-backfill`: written once by the backfill when every article
 *   has a card. Without it a card read could show a short feed.
 * - `article-cards-resume`: the follower's resume token, rewritten (with
 *   `updatedAt`) on every idle poll, so it doubles as a heartbeat. If it goes
 *   stale the follower is down and new articles would be missing from cards.
 *
 * Both must hold; otherwise, and on any error reading them, lists read
 * `articles` as before. The answer is cached per instance for
 * `CARDS_STATE_TTL_MS`, so this costs one small `_id` read a minute, not one
 * per request.
 *
 * Only plain `find` list reads switch. Atlas Search and Vector Search read
 * `articles` (their indexes live there), and so does every single-article
 * read, which is the one page that needs the body.
 */
export const ARTICLE_CARDS_COLLECTION = 'articleCards'
export const CARDS_STATE_COLLECTION = 'pipelineState'
export const CARDS_BACKFILL_MARKER_ID = 'article-cards-backfill'
export const CARDS_HEARTBEAT_ID = 'article-cards-resume'
/** How old the follower's heartbeat may be before lists fall back to `articles`. */
export const CARDS_HEARTBEAT_MAX_AGE_MS = 15 * 60 * 1000
/** How long one answer is reused. */
export const CARDS_STATE_TTL_MS = 60 * 1000
const CARDS_STATE_MAX_TIME_MS = 2_000

type ListCollection = 'articles' | typeof ARTICLE_CARDS_COLLECTION

let cardsState: { name: ListCollection; checkedAt: number } | null = null

/** Tests only: forget the cached answer. */
export function resetListCollectionCache(): void {
  cardsState = null
}

/** The pure rule, given the two state documents (either may be missing). */
export function cardsReady(
  marker: { completedAt?: unknown } | null | undefined,
  heartbeat: { updatedAt?: unknown } | null | undefined,
  now: number,
): boolean {
  if (!marker || !(marker.completedAt instanceof Date)) return false
  const beat = heartbeat?.updatedAt
  if (!(beat instanceof Date)) return false
  return now - beat.getTime() <= CARDS_HEARTBEAT_MAX_AGE_MS
}

export async function listCollectionName(db: Db): Promise<ListCollection> {
  const now = Date.now()
  if (cardsState && now - cardsState.checkedAt < CARDS_STATE_TTL_MS) return cardsState.name

  let name: ListCollection = 'articles'
  try {
    const docs = await db
      .collection<{ _id: string; completedAt?: unknown; updatedAt?: unknown }>(CARDS_STATE_COLLECTION)
      .find(
        { _id: { $in: [CARDS_BACKFILL_MARKER_ID, CARDS_HEARTBEAT_ID] } },
        { projection: { completedAt: 1, updatedAt: 1 } },
      )
      .maxTimeMS(CARDS_STATE_MAX_TIME_MS)
      .toArray()
    const marker = docs.find(d => d._id === CARDS_BACKFILL_MARKER_ID)
    const heartbeat = docs.find(d => d._id === CARDS_HEARTBEAT_ID)
    if (cardsReady(marker, heartbeat, now)) name = ARTICLE_CARDS_COLLECTION
  } catch {
    // Fail safe: the full collection is always correct, only slower.
    name = 'articles'
  }
  cardsState = { name, checkedAt: now }
  return name
}

const LIST_PROJECTION = {
  embedding: 0,
  articleBody: 0,
  articleBodyProcessed: 0,
  articleBodyMarkdown: 0,
} as const

function toArticle(
  doc: MongoArticle,
  source?: MongoFeedSource,
  opts: { fullContent?: boolean; organization?: PublisherOrganization } = {}
): Article {
  const imageUrl = resolveImageUrl(doc)
  return {
    id: doc._id,
    title: doc.headline,
    description: doc.description,
    // Both body renditions are detail-page-only (`fullContent`). Kept out of list
    // responses (feed/search/related) so 20× full article bodies don't bloat the
    // payload; cards render title/description only. The plain `content` used to
    // ship on every list item regardless — this comment described the intent while
    // the line above it did the opposite, which on a metered African mobile
    // connection is a real bill, not a rounding error. `LIST_PROJECTION` stops the
    // fields being read at all; this stops them being serialised if they ever are.
    content: opts.fullContent
      ? stripHtml(doc.articleBodyProcessed || doc.articleBody) || undefined
      : undefined,
    content_markdown: opts.fullContent ? doc.articleBodyMarkdown?.trim() || undefined : undefined,
    // The AI summary, on the single-article read only. Not in LIST_PROJECTION:
    // a card shows the publisher's own description, and shipping a second
    // summary per card on a metered African mobile connection buys nothing.
    summary: opts.fullContent ? doc.aiSummary?.trim() || undefined : undefined,
    // The journalist's byline. The pipeline backfilled these onto `author.name`
    // in 2026-09; without this line none of that reached the page, the article
    // metadata, the NewsArticle JSON-LD or the markdown served to agents — all
    // of which silently fell back to attributing the piece to the outlet.
    author: typeof doc.author?.name === 'string' && doc.author.name.trim()
      ? doc.author.name.trim()
      : undefined,
    // The corpus is not monolingual (it carries francophone sources), and the
    // document records its own language. Falling back to undefined lets the
    // caller decide rather than asserting English.
    language: typeof doc.inLanguage === 'string' && doc.inLanguage.trim()
      ? doc.inLanguage.trim()
      : undefined,
    source: source?.name || doc.feedSourceId,
    source_id: doc.feedSourceId,
    // The publishing newsroom, RESOLVED — never stored. Only the reads that
    // actually emit a publisher pass it in (the single-article path); list reads
    // leave it undefined rather than pay a catalogue read per feed request, and
    // an undefined publisher degrades to the feed-source name downstream. It is
    // deliberately NOT derived from `source`: one masthead can hold several feed
    // sources under names that disagree, and collapsing the two is the bug this
    // field exists to fix.
    publisher: opts.organization,
    // The publisher's own site, resolved from the feed-source record on the same
    // read. Also derived, never stored — it feeds the source icon.
    source_url: resolveSourceSiteUrl(source),
    // Resolved from the feed-source record on the same read as `source_url`,
    // never stored on the article — same rule as `publisher`. These move when
    // the pipeline next reads the feed, and a copy on 63k articles could not
    // follow them.
    source_signals: resolveSourceSignals(source),
    slug: doc.slug,
    category: resolveCategory(doc),
    keywords: resolveKeywords(doc),
    country: source?.countryCode || undefined,
    image_url: imageUrl || undefined,
    original_url: doc.externalUrl,
    published_at: doc.datePublished?.toISOString() || doc.createdAt.toISOString(),
    updated_at: doc.updatedAt.toISOString(),
    word_count: doc.wordCount,
    reading_time: doc.readingTimeMinutes,
  }
}

/**
 * How many recent articles a `popular` read ranks over.
 *
 * `popular` does NOT sort in MongoDB. `{qualityScore: -1, datePublished: -1}` has
 * no index behind it, so it plans as COLLSCAN → blocking in-memory SORT, and
 * bounding it by date is not enough to save it: a 14-day window is ~32,000
 * documents and that query still did not finish inside 60s, because the sort has
 * to materialise every one of those fat documents first. (`LIST_PROJECTION` does
 * not help — FETCH reads the whole document and the projection is applied after.)
 *
 * Instead, take the most recent N by `datePublished` — a pure IXSCAN with a
 * LIMIT, measured at 880ms for 300 documents and no SORT stage at all — and rank
 * that pool by `qualityScore` in application code, where sorting 200 objects is
 * free.
 *
 * This is also what the rail actually means. "Top stories" is the best of what is
 * recent; the old query would happily surface a high-scoring article from weeks
 * ago over today's lead, which was a bug in the ranking as much as in the plan.
 */
const POPULAR_CANDIDATE_POOL = 200

/**
 * The index every feed read uses, named rather than chosen.
 *
 * ⚠️ The NAME lies: `status_1_datePublished_-1` has the key pattern
 * `{datePublished: -1, status: 1}`. `datePublished` leads, which is exactly why
 * it serves a newest-first feed — it streams in the sort order and stops at the
 * page limit.
 *
 * Why hint at all, when the planner picks this index anyway: because it takes
 * the planner up to half a minute to decide. Every country filter turns into a
 * different `feedSourceId: {$in: [...]}` list, so each reader's preferences are
 * a query shape the plan cache has not seen, and each one pays for a full
 * multi-plan race across five candidate indexes on a burstable-CPU M20.
 * Measured 2026-09-25 on the live cluster, countries + categories:
 *
 *   unhinted  optimizationTimeMillis 28,138 (under load) / 1,823 (quiet)
 *   hinted    optimizationTimeMillis      0, same 3,088 keys, same 21 rows
 *
 * That planning time is what a reader with non-default preferences sat behind
 * a skeleton for. The hint changes which work is done by nothing — the winning
 * plan was already this index — it only stops the race.
 */
export const FEED_INDEX = 'status_1_datePublished_-1'

/**
 * The index a category read seeks: `{engagement.interest_categories: 1,
 * status: 1, moderationStatus: 1, datePublished: -1}`. It already exists on
 * `articles`; nothing used it, because two things kept the planner off it.
 *
 *   - The category was a case-insensitive regex, which cannot seek an index.
 *     Enrichment writes `interest_categories` as lowercase slugs from a closed
 *     set, so an exact match finds the same rows.
 *   - Visibility was `$ne`, a range that sits between the category and the date
 *     and breaks the index's date order. VISIBLE_FILTER names the visible values
 *     instead, so every key ahead of the date is an equality.
 *
 * With both, the read merges one newest-first stream per value and stops at the
 * limit: 100 keys and 100 documents for a 100-article page (measured on the live
 * cluster 2026-12-22, 3 ms). FEED_INDEX walks EVERY article newest-first and
 * tests each for the category, so a rare category read the whole corpus.
 */
export const CATEGORY_FEED_INDEX = 'interestCategories_status_moderation_datePublished'

/**
 * The index a topic page's tag read seeks: `{engagement.tags: 1,
 * datePublished: -1, status: 1, moderationStatus: 1}`
 * (scripts/ensure-engagement-indexes.mjs). The date comes second here because a
 * tag has up to eight spellings, and each needs its own stream: with the two
 * visibility fields ahead of the date there would be four streams per spelling.
 */
export const TAG_FEED_INDEX = 'tags_datePublished'

/** Lowercase, trimmed category slugs, de-duplicated, empties dropped. */
export function normaliseCategorySlugs(values: readonly string[]): string[] {
  const out = new Set<string>()
  for (const v of values) {
    const slug = typeof v === 'string' ? v.trim().toLowerCase() : ''
    if (slug) out.add(slug)
  }
  return [...out]
}

/**
 * The exact spellings a topic slug is stored under.
 *
 * Enriched articles carry tag slugs (`zimbabwe-elections`). Articles enrichment
 * has not reached yet carry the feed's own category string (`Top stories`,
 * `Local News`, `Moyen-Orient`). Of the tags on 8,191 recent articles, 99.7% are
 * lower, sentence, title or upper case (2026-12-22), so those four, spaced and
 * hyphenated, keep the read an equality on an index instead of a
 * case-insensitive regex, which cannot seek one.
 */
export function topicSpellings(slug: string): string[] {
  const out = new Set<string>()
  for (const form of [slug, slug.replace(/-/g, ' ')]) {
    out.add(form)
    out.add(form.charAt(0).toUpperCase() + form.slice(1))
    // After a separator, not at `\b`: a word boundary also falls after an
    // accented letter, which would write "Amériques" as "AmÉRiques".
    out.add(form.replace(/(^|[\s-])(\p{L})/gu, (_, gap: string, c: string) => gap + c.toUpperCase()))
    out.add(form.toUpperCase())
  }
  return [...out]
}

/** A hint naming an index that no longer exists fails the query outright. */
function isMissingHintError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err)
  return /hint provided does not correspond to an existing index|bad hint/i.test(message)
}

/**
 * Run a feed `find` against the index it is written for, and if that index does
 * not exist, run it again rather than fail. A missing index must cost speed, not
 * the feed. A category or tag read falls back to the newest-first walk of
 * FEED_INDEX, which is what it did before it had an index of its own, and only
 * then to an unhinted read. It is logged, because a silent fallback would
 * reinstate the slow path with nobody told.
 */
async function findFeed<T>(
  col: Collection<MongoArticle>,
  filter: Filter<MongoArticle>,
  shape: (cursor: FindCursor<MongoArticle>) => FindCursor<MongoArticle>,
  index: string = FEED_INDEX,
): Promise<T[]> {
  try {
    return (await shape(
      col.find(filter, { projection: LIST_PROJECTION }).hint(index),
    ).toArray()) as unknown as T[]
  } catch (err) {
    if (!isMissingHintError(err)) throw err
    if (index !== FEED_INDEX) {
      console.error(`[articles] feed index ${index} is missing; walking ${FEED_INDEX}`, err)
      return findFeed<T>(col, filter, shape)
    }
    console.error(`[articles] feed index ${index} is missing; reading unhinted`, err)
    return (await shape(
      col.find(filter, { projection: LIST_PROJECTION }),
    ).toArray()) as unknown as T[]
  }
}

/**
 * The index that lists each publisher's articles newest first:
 * `{articleSection: 1, feedSourceId: 1, status: 1, moderationStatus: 1,
 * datePublished: -1, _id: 1}`. The section leads it, so a read must name one.
 */
export const PUBLISHER_FEED_INDEX = 'section_feedSource_status_moderation_datePublished'

/**
 * The section the collectors write on an article (99.2% of 21,740 articles
 * published 20 to 22 December 2026). The rest carry a section of the feed's own
 * and are not candidates for a country's top stories; naming every section
 * would multiply the streams below by ten for that 0.8%.
 *
 * If ingestion ever starts writing real sections, change this with it, or top
 * stories stop getting new articles.
 */
const COLLECTOR_SECTION = 'general'

/**
 * Publishers per read. MongoDB merges at most 200 index streams before it gives
 * up and sorts every matching article instead, and each publisher needs one per
 * visible status and moderation pair (four).
 */
const PUBLISHERS_PER_READ = 50

/**
 * Past this many publishers the selection is most of what is published, so
 * walking the date index wastes little and is one read instead of many.
 */
const PUBLISHER_READ_MAX = 250

/**
 * The newest `POPULAR_CANDIDATE_POOL` articles from these publishers.
 *
 * FEED_INDEX has no publisher in it, so a country's pool used to be found by
 * opening every article newest first and testing its publisher. Zimbabwe, the
 * default country, is about 4% of what is published: 8,345 whole articles
 * (about 18 KB each) opened to keep 200, and past the 15 s limit whenever they
 * were not already in memory. The smaller the country, the further it walked.
 *
 * Here the index alone picks the 200 (230 keys, no articles, for 50 Zimbabwean
 * publishers, measured 2026-12-23), and only those are opened.
 */
async function newestFromPublishers(db: Db, sourceIds: readonly string[]): Promise<MongoArticle[]> {
  // Always `articles`: `articleCards` does not have this index in usable order.
  const col = db.collection<MongoArticle>('articles')
  const batches: string[][] = []
  for (let i = 0; i < sourceIds.length; i += PUBLISHERS_PER_READ) {
    batches.push(sourceIds.slice(i, i + PUBLISHERS_PER_READ))
  }
  const newest = await Promise.all(
    batches.map((batch) =>
      col
        .find(
          { articleSection: COLLECTOR_SECTION, feedSourceId: { $in: batch }, ...VISIBLE_FILTER },
          { projection: { _id: 1, datePublished: 1 } },
        )
        .hint(PUBLISHER_FEED_INDEX)
        .sort({ datePublished: -1 })
        .limit(POPULAR_CANDIDATE_POOL)
        .maxTimeMS(QUERY_MAX_TIME_MS)
        .toArray(),
    ),
  )
  const ids = newest
    .flat()
    .sort((a, b) => (b.datePublished?.getTime() ?? 0) - (a.datePublished?.getTime() ?? 0))
    .slice(0, POPULAR_CANDIDATE_POOL)
    .map((d) => d._id)
  if (!ids.length) return []
  return col
    .find({ _id: { $in: ids } }, { projection: LIST_PROJECTION })
    .maxTimeMS(QUERY_MAX_TIME_MS)
    .toArray()
}

/**
 * Ceiling on the pagination total, for the callers that explicitly ask for one.
 *
 * `countDocuments(filter)` with only `$ne` filters cannot use an index and cannot
 * be covered, so it COLLSCANs — on every feed request. That one call is what took
 * the site down on 2026-09-10.
 *
 * Capping it is not enough to make it routine: measured on the live cluster, even
 * stopping at 5,000 matches costs **9.4 seconds**, because the scan still has to
 * read 5,000 fat documents off disk to test two `$ne`s. So the count is now
 * opt-in (`withTotal`) and OFF by default. Nothing in the UI reads it — "is there
 * another page" is answered exactly and for free by fetching `limit + 1` — and a
 * number no one displays is not worth nine seconds of a reader's time.
 */
const TOTAL_COUNT_CAP = 5000

/** Opaque keyset cursor: the sort position of the last item a caller received. */
export interface ArticleCursor {
  publishedAt: string
  id: string
}

export function encodeArticleCursor(article: Article): string {
  return Buffer.from(`${article.published_at}|${article.id}`, 'utf8').toString('base64url')
}

export function decodeArticleCursor(raw: string | undefined | null): ArticleCursor | null {
  if (!raw || typeof raw !== 'string' || raw.length > 512) return null
  try {
    const [publishedAt, ...rest] = Buffer.from(raw, 'base64url').toString('utf8').split('|')
    const id = rest.join('|')
    if (!publishedAt || !id) return null
    if (Number.isNaN(Date.parse(publishedAt))) return null
    return { publishedAt, id }
  } catch {
    return null
  }
}

export async function getArticles(params: {
  limit?: number
  page?: number
  /**
   * Keyset position to read from, instead of `page`. This is the cheap path and
   * the one the feed uses.
   *
   * Offset paging costs more the further a reader scrolls — `skip(n)` walks and
   * discards n documents server-side, so page 20 pays for pages 1-19 again — and
   * it double-counts or skips articles when new ones arrive mid-scroll, which on
   * a news feed is constantly. A keyset cursor is O(1) per page regardless of
   * depth and is stable under insertion: it says "continue from this exact
   * position in the sort" rather than "discard the first n".
   *
   * `page` is kept for the numbered surfaces that still use it; the two are
   * mutually exclusive and `cursor` wins.
   */
  cursor?: string
  category?: string
  categories?: string[]
  countries?: string[]
  sort?: 'latest' | 'trending' | 'popular'
  /**
   * Compute a (capped) match count. Off by default because it costs ~9.4s — see
   * TOTAL_COUNT_CAP. Only pass this if you are going to render the number.
   */
  withTotal?: boolean
} = {}): Promise<{
  articles: Article[]
  /** Capped match count, or null when `withTotal` was not requested. */
  total: number | null
  nextCursor: string | null
  hasMore: boolean
}> {
  const db = await getDb()
  const { category, categories, countries, sort = 'latest' } = params
  // Defensive second layer: Server Actions clamp already, but never let an
  // unbounded limit/skip reach the driver from any other call path.
  const limit = clampInt(params.limit, 1, MAX_LIMIT, 20)
  const page = clampInt(params.page, 1, MAX_PAGE, 1)
  const cursor = decodeArticleCursor(params.cursor)

  const filter: Filter<MongoArticle> = {
    status: { $ne: 'rejected' },
    moderationStatus: { $ne: 'removed' },
  }
  // Filter on the AI-classified categories (`engagement.interest_categories`,
  // an array of slugs) — NOT the legacy `articleSection`, which the collectors
  // hardcode to "general", so filtering on it returned everything-or-nothing and
  // never matched a real category the nav surfaced. Exact slugs, lowercased:
  // see CATEGORY_FEED_INDEX.
  const categorySlugs = normaliseCategorySlugs(categories?.length ? categories : category ? [category] : [])
  if (categorySlugs.length === 1) {
    filter['engagement.interest_categories'] = categorySlugs[0] as never
  } else if (categorySlugs.length > 1) {
    filter['engagement.interest_categories'] = { $in: categorySlugs } as never
  }
  // A category feed seeks the category index, which needs visibility written as
  // equalities; every other feed walks FEED_INDEX.
  const feedIndex = categorySlugs.length ? CATEGORY_FEED_INDEX : FEED_INDEX
  if (categorySlugs.length) Object.assign(filter, VISIBLE_FILTER)
  let countrySourceIds: string[] | null = null
  if (countries?.length) {
    const sources = await db.collection<MongoFeedSource>('feedSources')
      .find({ countryCode: { $in: countries } }, { projection: { _id: 1 } })
      .maxTimeMS(QUERY_MAX_TIME_MS)
      .toArray()
    const sourceIds = sources.map(s => s._id)
    filter.feedSourceId = { $in: sourceIds }
    countrySourceIds = sourceIds
  }

  const isPopular = sort !== 'latest'

  // Keyset: continue strictly after the caller's last position.
  //
  // The `_id` half is not ceremony. Ties on `datePublished` are common — measured
  // on the live corpus, 3,000 recent articles carry only 2,831 distinct
  // timestamps, so ~6% share one with another article. A bare `$lt` on the
  // timestamp would skip every same-timestamp sibling at each page boundary; the
  // second branch keeps them.
  if (cursor && !isPopular) {
    const at = new Date(cursor.publishedAt)
    filter.$or = [
      { datePublished: { $lt: at } },
      { datePublished: at, _id: { $lt: cursor.id } },
    ] as never
    // The category index is hinted, and the planner does not turn the `$or`
    // above into bounds on it: without this, each page would re-read every
    // article already scrolled past.
    if (categorySlugs.length) filter.datePublished = { $lte: at }
  }

  const col = db.collection<MongoArticle>(await listCollectionName(db))

  // `popular`: read a recent pool on the index, rank it here. See
  // POPULAR_CANDIDATE_POOL for why this is not a MongoDB sort.
  if (isPopular) {
    const walk = () =>
      findFeed<MongoArticle>(
        col,
        filter,
        (c) => c.sort({ datePublished: -1 }).limit(POPULAR_CANDIDATE_POOL).maxTimeMS(QUERY_MAX_TIME_MS),
        feedIndex,
      )
    // A category already has an index of its own; a country alone reads by
    // publisher. See `newestFromPublishers`.
    const byPublisher =
      countrySourceIds !== null && !categorySlugs.length && countrySourceIds.length <= PUBLISHER_READ_MAX
    const pool = byPublisher
      ? await newestFromPublishers(db, countrySourceIds ?? []).catch((err: unknown) => {
          if (!isMissingHintError(err)) throw err
          console.error(`[articles] feed index ${PUBLISHER_FEED_INDEX} is missing; walking ${FEED_INDEX}`, err)
          return walk()
        })
      : await walk()

    pool.sort((a, b) => {
      const qa = typeof a.qualityScore === 'number' ? a.qualityScore : -1
      const qb = typeof b.qualityScore === 'number' ? b.qualityScore : -1
      if (qb !== qa) return qb - qa
      // Recency breaks a quality tie, matching the old sort's second key. An
      // un-enriched article (no qualityScore) ranks below every scored one
      // rather than being dropped — it is unranked, not bad.
      return (b.datePublished?.getTime() ?? 0) - (a.datePublished?.getTime() ?? 0)
    })

    const start = (page - 1) * limit
    const pageDocs = pool.slice(start, start + limit)
    const sourceIds = [...new Set(pageDocs.map(d => d.feedSourceId))]
    const sources = await db.collection<MongoFeedSource>('feedSources')
      .find({ _id: { $in: sourceIds } })
      .maxTimeMS(QUERY_MAX_TIME_MS)
      .toArray()
    const sourceMap = new Map(sources.map(s => [s._id, s]))

    return {
      articles: pageDocs.map(d => toArticle(d, sourceMap.get(d.feedSourceId))),
      // The pool IS the result set for this rail, so its size is an exact total,
      // not a capped estimate — and it costs nothing, having already been read.
      total: pool.length,
      hasMore: start + limit < pool.length,
      // No keyset over an application-side ranking; `popular` pages by offset
      // within the pool. Emitting a cursor here would loop the client.
      nextCursor: null,
    }
  }

  // Sort on `datePublished` ALONE, never `{datePublished, _id}`.
  //
  // The tie-break belongs in the filter, not the sort. Adding `_id` to the sort
  // key looks more correct and is catastrophically slower: no index carries
  // `_id` within `datePublished` order, so the planner can no longer stream and
  // falls back to a blocking SORT over the whole `$lt` branch — i.e. most of the
  // collection. Measured: that variant did not finish inside 60s, while the
  // single-key sort plans as SORT_MERGE (two streaming index scans) at 22 keys
  // and 22 documents examined for the same page.
  const sortField = { datePublished: -1 }
  // A cursor read never skips: that is the whole point of it.
  const skip = cursor ? 0 : (page - 1) * limit

  // Fetch one more than asked for. Its presence answers "is there another page"
  // exactly, with no count at all — the cheap half of the TikTok-style feed.
  const docs = await findFeed<MongoArticle>(
    col,
    filter,
    (c) => c.sort(sortField as never).skip(skip).limit(limit + 1).maxTimeMS(QUERY_MAX_TIME_MS),
    feedIndex,
  )

  const hasMore = docs.length > limit
  const pageDocs = hasMore ? docs.slice(0, limit) : docs

  // `null`, not a guess. A caller that did not ask for a total gets an explicit
  // "not computed" rather than a plausible-looking number (the page length, say)
  // that would silently be wrong wherever it was rendered.
  const total = params.withTotal
    ? await col.countDocuments(filter, { limit: TOTAL_COUNT_CAP, maxTimeMS: QUERY_MAX_TIME_MS })
    : null

  const sourceIds = [...new Set(pageDocs.map(d => d.feedSourceId))]
  const sources = await db.collection<MongoFeedSource>('feedSources')
    .find({ _id: { $in: sourceIds } })
    .maxTimeMS(QUERY_MAX_TIME_MS)
    .toArray()
  const sourceMap = new Map(sources.map(s => [s._id, s]))

  const articles = pageDocs.map(d => toArticle(d, sourceMap.get(d.feedSourceId)))

  return {
    articles,
    total,
    hasMore,
    // Only `latest` reaches here (every other sort returned from the popular
    // branch above), and only `latest` has a keyset implementation — a cursor
    // emitted for an application-side ranking would send the caller back to page
    // one forever.
    nextCursor:
      hasMore && articles.length > 0 ? encodeArticleCursor(articles[articles.length - 1]) : null,
  }
}

/**
 * The single-article reads are the ONLY place a publisher is resolved.
 *
 * They are also the only place a full `NewsArticle` is emitted, which is the
 * one document that carries a `publisher`. Resolving it here costs a single
 * cached catalogue read (`getPublisherOrganization`, in-process, 60s) shared
 * across every article view, rather than a join per feed card on the hottest
 * path in the app. The feed-source lookup beside it is unchanged — the two
 * answer different questions and both are wanted: `source` is where the article
 * was fetched from, `publisher` is who published it.
 */
async function resolveArticleDetail(doc: MongoArticle): Promise<Article> {
  const db = await getDb()
  const [source, organization] = await Promise.all([
    db.collection<MongoFeedSource>('feedSources').findOne({ _id: doc.feedSourceId }, { maxTimeMS: QUERY_MAX_TIME_MS }),
    getPublisherOrganization(doc.mediaOrganizationId),
  ])
  return toArticle(doc, source || undefined, { fullContent: true, organization })
}

/**
 * The article page needs the bodies, never the embedding: 1024 numbers, about
 * 9 KB of the ~18 KB document (BSON doubles), fetched from Cape Town on every
 * article view and thrown away. A read with no `maxTimeMS` can also outlive the
 * request that asked for it.
 */
const DETAIL_PROJECTION = { embedding: 0 } as const

export async function getArticleBySlug(slug: string): Promise<Article | null> {
  const db = await getDb()
  const doc = await db
    .collection<MongoArticle>('articles')
    .findOne({ slug }, { projection: DETAIL_PROJECTION, maxTimeMS: QUERY_MAX_TIME_MS })
  if (!doc) return null

  return resolveArticleDetail(doc)
}

/**
 * Does this id name an article — WITHOUT reading one.
 *
 * `getArticleById` is a point lookup plus `resolveArticleDetail`, which is two
 * further round trips (`feedSources`, the publisher organisation) and pulls the
 * whole ~25 KB document. The article route needs the *answer* before it can
 * decide between a 404 and a page, but it does not need the article to decide
 * that — and everything above a `<Suspense>` boundary blocks the shell, so
 * whatever the route awaits first is what the reader waits for.
 *
 * This is the cheap half: a projection of `_id` alone, which `_id_` covers
 * outright — an index scan with no document FETCH and no joins. The expensive
 * half then streams in behind the boundary.
 *
 * Three-valued on purpose, the same rule the rest of this module follows:
 * `false` means we looked and there is nothing, `null` means we could not look.
 * Only the first is a 404. Answering 404 for a transient read failure hands
 * Google a deindex signal for a live article.
 */
export async function articleExists(id: string): Promise<boolean | null> {
  try {
    const db = await getDb()
    const doc = await db
      .collection<MongoArticle>('articles')
      .findOne({ _id: id }, { projection: { _id: 1 }, maxTimeMS: QUERY_MAX_TIME_MS })
    return doc !== null
  } catch (error) {
    console.error('[articles.articleExists]', error)
    return null
  }
}

export async function getArticleById(id: string): Promise<Article | null> {
  const db = await getDb()
  const doc = await db
    .collection<MongoArticle>('articles')
    .findOne({ _id: id }, { projection: DETAIL_PROJECTION, maxTimeMS: QUERY_MAX_TIME_MS })
  if (!doc) return null

  return resolveArticleDetail(doc)
}

/** The fields the related-articles read needs from its seed, and nothing else. */
const RELATED_SEED_PROJECTION = {
  headline: 1,
  'engagement.tags': 1,
  'engagement.interest_categories': 1,
  feedSourceId: 1,
  articleSection: 1,
} as const

/** What ranking a candidate needs. The three that win are then read as cards. */
const RELATED_CANDIDATE_PROJECTION = {
  headline: 1,
  datePublished: 1,
  'engagement.tags': 1,
  'engagement.interest_categories': 1,
} as const

/**
 * Budget for each related read. The rail is optional and below the fold: a
 * healthy read takes milliseconds, so one that has not answered by now is not
 * worth holding a request open for.
 */
export const RELATED_MAX_TIME_MS = 3000

/** Tags looked up per article. Articles carry about ten; each costs one small read. */
const RELATED_MAX_TAGS = 8

/** Newest articles read per tag and for the category. */
export const RELATED_PER_TAG = 12

/**
 * What sharing the article's first category is worth, on the scale of
 * `tagRarity`. The rail is headed "More in <that category>", so it has to beat
 * a tag every publisher uses ("news") and lose to one that names the story.
 */
const RELATED_CATEGORY_WEIGHT = 3

/**
 * The values a visible article can hold, as an equality list the planner can
 * use. `status` is approved | pending | rejected and `moderationStatus` is
 * active | flagged | removed (the collection validator and the moderator API's
 * own enum); visible means not rejected and not removed.
 */
export const VISIBLE_STATUSES = ['approved', 'pending'] as const
export const VISIBLE_MODERATION = ['active', 'flagged'] as const
const VISIBLE_FILTER: Filter<MongoArticle> = {
  status: { $in: [...VISIBLE_STATUSES] },
  moderationStatus: { $in: [...VISIBLE_MODERATION] },
}

type RelatedCandidate = Pick<MongoArticle, '_id' | 'headline' | 'datePublished' | 'engagement'>

/** The string entries of a tag or category array, trimmed of empties and repeats. */
function stringEntries(entries: ReadonlyArray<unknown> | undefined): string[] {
  return [...new Set((entries ?? []).filter((e): e is string => typeof e === 'string' && e.trim() !== ''))]
}

/**
 * How much a shared tag says, from how long its newest articles took to arrive.
 *
 * Counting shared tags is not enough: a story tagged `news` and `avram-glazer`
 * shares one tag with every `news` article and one with the few that are about
 * the same man. Twelve `news` articles arrive within the hour (about 1), twelve
 * on one football club in a day (about 5), and a name that fills no list at all
 * is as specific as a tag gets.
 */
function tagRarity(newest: RelatedCandidate[], now: number): number {
  const oldest = newest[newest.length - 1]?.datePublished?.getTime()
  if (newest.length < RELATED_PER_TAG || oldest === undefined) return 12
  return Math.min(12, Math.log2(1 + Math.max(0, now - oldest) / 3_600_000))
}

/**
 * Pick the related stories from the newest articles on each of the seed's tags
 * and on its category. Ordered by the summed rarity of the tags they share,
 * then newest. One story per headline: wire copy runs under the same headline
 * at several publishers, and three copies of it are one suggestion.
 */
export function rankRelated(
  seed: { _id: string; headline?: string },
  byTag: Array<{ tag: string; articles: RelatedCandidate[] }>,
  category: { slug: string; articles: RelatedCandidate[] } | null,
  limit: number,
  now = Date.now(),
): string[] {
  const weights = new Map(byTag.map(({ tag, articles }) => [tag, tagRarity(articles, now)]))
  const candidates = new Map(
    [...byTag.flatMap((t) => t.articles), ...(category?.articles ?? [])].map((c) => [c._id, c]),
  )
  candidates.delete(seed._id)

  const scored = [...candidates.values()].map((c) => {
    let score = 0
    for (const tag of stringEntries(c.engagement?.tags)) score += weights.get(tag) ?? 0
    if (category && stringEntries(c.engagement?.interest_categories).includes(category.slug)) {
      score += RELATED_CATEGORY_WEIGHT
    }
    return { c, score }
  })
  scored.sort(
    (a, b) => b.score - a.score || (b.c.datePublished?.getTime() ?? 0) - (a.c.datePublished?.getTime() ?? 0),
  )

  const key = (headline?: string) => headline?.trim().toLowerCase() ?? ''
  const seen = new Set([key(seed.headline)])
  const picked: string[] = []
  for (const { c } of scored) {
    if (picked.length === limit) break
    const headline = key(c.headline)
    if (seen.has(headline)) continue
    seen.add(headline)
    picked.push(c._id)
  }
  return picked
}

/**
 * Stories related to an article: the newest that share its tags and category.
 *
 * This was an Atlas Vector Search over every article's embedding. By December
 * the index held 837,589 vectors, about 3.4 GB, more than the M20 can keep in
 * memory beside the database, so a search read the graph from disk. One took
 * 23.5 s on the live cluster (2026-12-22) against our 15 s limit; the rail came
 * back empty on about 200 article views an hour, and each failure kept the
 * shared cluster's disk busy for the full 15 s.
 *
 * The indexes topic pages already use answer this instead: one short
 * newest-first read per tag, 12 keys and 12 documents each. It is a stand-in.
 * Similar-by-meaning belongs in Doris (owner, 2026-12-18), and
 * `viaGateway('articles.related')` is where that takes over.
 */
export async function getRelatedArticles(articleId: string, limit = 5): Promise<Article[]> {
  limit = clampInt(limit, 1, MAX_LIMIT, 5)
  const db = await getDb()
  // Always `articles`, not `listCollectionName`: the tag index lives here, and
  // these reads are only cheap on an index.
  const col = db.collection<MongoArticle>('articles')
  const article = await col.findOne(
    { _id: articleId },
    { projection: RELATED_SEED_PROJECTION, maxTimeMS: RELATED_MAX_TIME_MS },
  )
  if (!article) return []

  // Unlike `findFeed`, a missing index is not worked around by walking the date
  // index: eight of those walks is the slow read this replaced. The stream comes
  // back empty, it is logged, and the publisher's own stories fill the rail.
  const failures: unknown[] = []
  const newest = (filter: Filter<MongoArticle>, index: string): Promise<RelatedCandidate[]> =>
    col
      .find({ ...filter, ...VISIBLE_FILTER } as Filter<MongoArticle>, { projection: RELATED_CANDIDATE_PROJECTION })
      .hint(index)
      .sort({ datePublished: -1 })
      .limit(RELATED_PER_TAG)
      .maxTimeMS(RELATED_MAX_TIME_MS)
      .toArray()
      .catch((err: unknown) => {
        failures.push(err)
        return []
      })

  const tags = stringEntries(article.engagement?.tags).slice(0, RELATED_MAX_TAGS)
  const slug = stringEntries(article.engagement?.interest_categories)[0]
  const [byTag, inCategory] = await Promise.all([
    Promise.all(
      tags.map(async (tag) => ({
        tag,
        articles: await newest({ 'engagement.tags': tag } as Filter<MongoArticle>, TAG_FEED_INDEX),
      })),
    ),
    slug
      ? newest({ 'engagement.interest_categories': slug } as Filter<MongoArticle>, CATEGORY_FEED_INDEX)
      : Promise.resolve([]),
  ])
  if (failures.length) {
    console.error('[articles] related reads failed', { articleId, failed: failures.length }, failures[0])
  }

  const ids = rankRelated(article, byTag, slug ? { slug, articles: inCategory } : null, limit)
  // Moderation can change between ranking and hydration. Recheck the winners.
  const picked = ids.length
    ? await col
        .find({ _id: { $in: ids }, ...VISIBLE_FILTER }, { projection: LIST_PROJECTION })
        .maxTimeMS(RELATED_MAX_TIME_MS)
        .toArray()
    : []
  const byId = new Map(picked.map((d) => [d._id, d]))
  const docs = ids.flatMap((id) => byId.get(id) ?? [])

  if (docs.length < limit) {
    // Nothing shares a tag or category yet, which is normal for the few minutes
    // before enrichment: the same publisher's latest.
    //
    // The visibility test is written as the LIVE values ($in), not as "not the
    // hidden one" ($ne). Same rows, but `$ne` is a range the planner cannot put
    // in front of a sort, so it walked the newest-first feed index and fetched
    // whole articles until six matched this source (measured 2026-12-22 on The
    // Guardian: 823 keys and 823 ~18 KB documents, 1.8 s). With `$in` the
    // section/source index answers in date order: 9 keys, 34 ms.
    const filter: Filter<MongoArticle> = {
      _id: { $nin: [articleId, ...docs.map((d) => d._id)] },
      ...VISIBLE_FILTER,
      feedSourceId: article.feedSourceId,
    }
    if (article.articleSection) filter.articleSection = article.articleSection
    docs.push(
      ...(await db
        .collection<MongoArticle>(await listCollectionName(db))
        .find(filter, { projection: LIST_PROJECTION })
        .sort({ datePublished: -1 })
        .limit(limit - docs.length)
        .maxTimeMS(RELATED_MAX_TIME_MS)
        .toArray()),
    )
  }

  const sourceIds = [...new Set(docs.map(d => d.feedSourceId))]
  const sources = await db.collection<MongoFeedSource>('feedSources')
    .find({ _id: { $in: sourceIds } })
    .maxTimeMS(RELATED_MAX_TIME_MS)
    .toArray()
  const sourceMap = new Map(sources.map(s => [s._id, s]))

  return docs.map(d => toArticle(d, sourceMap.get(d.feedSourceId)))
}

export async function getNewsByteArticles(limit = 10): Promise<Article[]> {
  limit = clampInt(limit, 1, MAX_LIMIT, 10)
  const db = await getDb()
  const docs = await db.collection<MongoArticle>(await listCollectionName(db))
    .find({
      status: { $ne: 'rejected' },
      moderationStatus: { $ne: 'removed' },
      wordCount: { $lte: 300 },
      // An image in any of the shapes the pipeline has used (see resolveImageUrl)
      $or: [
        { 'image.0': { $exists: true } },
        { 'image.url': { $exists: true, $ne: null } },
        { image: { $type: 'string', $ne: '' } },
        { imageUrl: { $exists: true, $ne: null } },
        { image_url: { $exists: true, $ne: null } },
      ],
    } as Filter<MongoArticle>, { projection: LIST_PROJECTION })
    .sort({ datePublished: -1 })
    .limit(limit)
    .maxTimeMS(QUERY_MAX_TIME_MS)
    .toArray()

  const sourceIds = [...new Set(docs.map(d => d.feedSourceId))]
  const sources = await db.collection<MongoFeedSource>('feedSources')
    .find({ _id: { $in: sourceIds } })
    .maxTimeMS(QUERY_MAX_TIME_MS)
    .toArray()
  const sourceMap = new Map(sources.map(s => [s._id, s]))

  return docs.map(d => toArticle(d, sourceMap.get(d.feedSourceId)))
}

/**
 * Budget for one Atlas Search query. Tighter than `QUERY_MAX_TIME_MS`: a search
 * box should answer fast or say it is busy, not hold a request for 15 seconds.
 */
export const SEARCH_MAX_TIME_MS = 5000

/** Atlas Search failed or timed out. The search page shows "busy", not "no results". */
export class SearchBusyError extends Error {
  constructor() {
    super('Search is busy')
    this.name = 'SearchBusyError'
  }
}

export async function searchArticles(
  query: string,
  limit = 20,
  filters: { category?: string; countryCode?: string } = {},
): Promise<Article[]> {
  limit = clampInt(limit, 1, MAX_LIMIT, 20)
  const db = await getDb()

  const searchFilters: unknown[] = [{ in: { path: 'status', value: ['approved', 'published'] } }]
  if (filters.category) {
    searchFilters.push({ equals: { path: 'articleSection', value: filters.category } })
  }

  // Atlas Full-Text Search — English stemming + fuzzy matching
  const pipeline = [
    {
      $search: {
        index: 'articles_text_search',
        compound: {
          must: [
            {
              text: {
                query,
                path: ['headline', 'description', 'articleBodyProcessed'],
                fuzzy: { maxEdits: 1, prefixLength: 3 },
              },
            },
          ],
          filter: searchFilters,
        },
      },
    },
    { $addFields: { searchScore: { $meta: 'searchScore' } } },
    { $project: LIST_PROJECTION },
    { $limit: limit },
  ]

  let docs: MongoArticle[]
  try {
    docs = await db
      .collection<MongoArticle>('articles')
      .aggregate<MongoArticle>(pipeline, { maxTimeMS: SEARCH_MAX_TIME_MS })
      .toArray()
  } catch (error) {
    // No fallback. This used to retry as a case-insensitive regex `find`, which
    // no index can serve: a collection scan of `articles`, run exactly when
    // Atlas Search was already failing or slow. The caller shows "search is
    // busy" instead.
    console.error('[articles.search] $search failed', error)
    throw new SearchBusyError()
  }

  // Post-filter by country if requested
  let filtered = docs
  if (filters.countryCode && docs.length) {
    const sourceIds = [...new Set(docs.map(d => d.feedSourceId))]
    const countrySources = await db
      .collection<MongoFeedSource>('feedSources')
      .find({ _id: { $in: sourceIds }, countryCode: filters.countryCode })
      .maxTimeMS(QUERY_MAX_TIME_MS)
      .toArray()
    const allowed = new Set(countrySources.map(s => s._id))
    filtered = docs.filter(d => allowed.has(d.feedSourceId))
  }

  const sourceIds = [...new Set(filtered.map(d => d.feedSourceId))]
  const sources = await db
    .collection<MongoFeedSource>('feedSources')
    .find({ _id: { $in: sourceIds } })
    .maxTimeMS(QUERY_MAX_TIME_MS)
    .toArray()
  const sourceMap = new Map(sources.map(s => [s._id, s]))

  return filtered.map(d => toArticle(d, sourceMap.get(d.feedSourceId)))
}

/**
 * Hydrate a list of article ids into cards, **in the order given**.
 *
 * The order matters and is the reason this takes ids rather than a filter: the
 * caller has already decided the ranking (save time, byline recency, relevance)
 * and MongoDB's `$in` returns whatever order the index hands back. Anything the
 * read cannot resolve is dropped rather than returned as a hole.
 *
 * List projection, so no article bodies are fetched — see `LIST_PROJECTION`.
 */
export async function getArticlesByIds(ids: string[]): Promise<Article[]> {
  if (ids.length === 0) return []

  const db = await getDb()
  const docs = await db.collection<MongoArticle>(await listCollectionName(db))
    .find({ _id: { $in: ids } }, { projection: LIST_PROJECTION })
    .maxTimeMS(QUERY_MAX_TIME_MS)
    .toArray()

  const sourceIds = [...new Set(docs.map(d => d.feedSourceId))]
  const sources = await db.collection<MongoFeedSource>('feedSources')
    .find({ _id: { $in: sourceIds } })
    .maxTimeMS(QUERY_MAX_TIME_MS)
    .toArray()
  const sourceMap = new Map(sources.map(s => [s._id, s]))

  const articleMap = new Map(docs.map(d => [d._id, toArticle(d, sourceMap.get(d.feedSourceId))]))
  return ids.map(id => articleMap.get(id)).filter(Boolean) as Article[]
}

/** Most saved cards one page returns. */
export const SAVED_PAGE_MAX = 50

/** Keyset cursor over a reader's saves: the save time and row id of the last one returned. */
export function encodeSavedCursor(createdAt: Date, id: string): string {
  return Buffer.from(`${createdAt.toISOString()}|${id}`, 'utf8').toString('base64url')
}

export function decodeSavedCursor(raw: string | undefined | null): { at: Date; id: string } | null {
  if (!raw || typeof raw !== 'string' || raw.length > 512) return null
  try {
    const [iso, ...rest] = Buffer.from(raw, 'base64url').toString('utf8').split('|')
    const id = rest.join('|')
    const at = new Date(iso)
    if (!iso || !id || Number.isNaN(at.getTime())) return null
    return { at, id }
  } catch {
    return null
  }
}

/**
 * One page of a reader's saves, newest first, as list cards.
 *
 * Paged by a keyset cursor on `(createdAt, _id)`, so page 40 costs what page 1
 * does. It used to read every save the reader had ever made and then `$in`
 * all of them against `articles` in one go — a read that grows with the
 * reader's history and ends in an unbounded `$in`.
 */
export async function getSavedArticles(
  sessionId: string,
  opts: { cursor?: string | null; limit?: number } = {}
): Promise<{ articles: Article[]; nextCursor: string | null }> {
  const limit = clampInt(opts.limit ?? SAVED_PAGE_MAX, 1, SAVED_PAGE_MAX, SAVED_PAGE_MAX)
  const after = decodeSavedCursor(opts.cursor)
  const db = await getDb()
  const saves = await db.collection('articleSaves')
    .find(
      after
        ? {
            sessionId,
            $or: [
              { createdAt: { $lt: after.at } },
              { createdAt: after.at, _id: { $lt: after.id as unknown as never } },
            ],
          }
        : { sessionId },
      { projection: { _id: 1, articleId: 1, createdAt: 1 } }
    )
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit + 1)
    .maxTimeMS(QUERY_MAX_TIME_MS)
    .toArray()

  const page = saves.slice(0, limit)
  const last = page[page.length - 1]
  const nextCursor =
    saves.length > limit && last?.createdAt instanceof Date
      ? encodeSavedCursor(last.createdAt, String(last._id))
      : null

  // A duplicate save row (written before the unique index existed) must not
  // render the same card twice.
  const ids = [...new Set(page.map(s => s.articleId as string))]
  return { articles: await getArticlesByIds(ids), nextCursor }
}

// ── Documents from the Nyuchi API ────────────────────────────────────────────

/** A JSON date (ISO string) back into a Date; anything unparseable stays absent. */
function reviveDate(value: unknown): Date | undefined {
  if (value instanceof Date) return value
  if (typeof value !== 'string' && typeof value !== 'number') return undefined
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? undefined : d
}

/**
 * Article and feed-source documents served by the Nyuchi API, as `Article`s.
 *
 * The API returns the same documents this module reads (projected the same
 * way), but as JSON, so their dates arrive as ISO strings. They are revived
 * here and then go through the one `toArticle` every other read uses — so a
 * card is built identically whichever path fetched it. `createdAt` and
 * `updatedAt` fall back to `datePublished`, because `toArticle` treats both as
 * present and a document without them must not throw a whole list away.
 */
export function articlesFromApi(docs: unknown[], sources: unknown[]): Article[] {
  const sourceMap = new Map<string, MongoFeedSource>()
  for (const raw of sources) {
    if (!raw || typeof raw !== 'object') continue
    const s = raw as Record<string, unknown>
    if (typeof s._id !== 'string') continue
    sourceMap.set(s._id, {
      ...(s as unknown as MongoFeedSource),
      lastSuccessfulFetchAt: reviveDate(s.lastSuccessfulFetchAt),
      createdAt: reviveDate(s.createdAt),
    } as MongoFeedSource)
  }

  const out: Article[] = []
  for (const raw of docs) {
    if (!raw || typeof raw !== 'object') continue
    const d = raw as Record<string, unknown>
    if (typeof d._id !== 'string') continue
    const published = reviveDate(d.datePublished)
    const created = reviveDate(d.createdAt) ?? published
    const updated = reviveDate(d.updatedAt) ?? created
    if (!created || !updated) continue
    const doc = { ...d, datePublished: published, createdAt: created, updatedAt: updated } as unknown as MongoArticle
    out.push(toArticle(doc, sourceMap.get(doc.feedSourceId)))
  }
  return out
}

// ── Topic timeline (developing-story surface) ────────────────────────────────

/**
 * Articles carrying a topic slug as a tag or as an AI category, within a recency
 * window, newest first. Backs the /topic/[slug] timeline; day-grouping happens
 * in the component layer.
 *
 * TWO READS, NOT ONE `$or`. Each is an exact match on its own index, streams
 * newest first and stops at `limit`, however common the topic is. An `$or` over
 * the two fields looks simpler and is not: the planner folds a tag's spellings
 * into one index scan, gives up the date order, and fetches EVERY match to sort
 * them (measured 2026-12-22 with the same shape on live indexes: 898 documents
 * read for 100 returned, against 21 for 21 without the `$or`). "News" alone is
 * on 30,000 articles a month at about 19 KB each.
 *
 * Tags are plain strings: no article holds the `{slug, name}` objects this used
 * to look for (2026-12-22). `aiKeywords` is not read either: it has no index,
 * and enrichment writes tags as slugs of those same keywords.
 *
 * No count: the page shows how many reports it found, which is the length of
 * what was read, exact below `limit` and a floor at it.
 */
export async function getTopicTimeline(
  slug: string,
  params: { days?: number; limit?: number } = {}
): Promise<{ articles: Article[]; total: number; capped?: boolean }> {
  const db = await getDb()
  const days = clampInt(params.days, 1, 90, 30)
  const limit = clampInt(params.limit, 1, MAX_LIMIT, 100)
  const datePublished = { $gte: new Date(Date.now() - days * 86_400_000) }

  const col = db.collection<MongoArticle>(await listCollectionName(db))
  const newest = (cursor: FindCursor<MongoArticle>) =>
    cursor.sort({ datePublished: -1 }).limit(limit).maxTimeMS(QUERY_MAX_TIME_MS)

  const [tagged, categorised] = await Promise.all([
    findFeed<MongoArticle>(
      col,
      {
        'engagement.tags': { $in: topicSpellings(slug) },
        status: { $ne: 'rejected' },
        moderationStatus: { $ne: 'removed' },
        datePublished,
      } as Filter<MongoArticle>,
      newest,
      TAG_FEED_INDEX,
    ),
    findFeed<MongoArticle>(
      col,
      { 'engagement.interest_categories': slug, ...VISIBLE_FILTER, datePublished } as Filter<MongoArticle>,
      newest,
      CATEGORY_FEED_INDEX,
    ),
  ])

  // An article can carry the topic both ways; it is one report.
  const docs = [...new Map([...tagged, ...categorised].map(d => [d._id, d])).values()]
    .sort((a, b) => (b.datePublished?.getTime() ?? 0) - (a.datePublished?.getTime() ?? 0))
    .slice(0, limit)

  const sourceIds = [...new Set(docs.map(d => d.feedSourceId))]
  const sources = await db.collection<MongoFeedSource>('feedSources')
    .find({ _id: { $in: sourceIds } })
    .maxTimeMS(QUERY_MAX_TIME_MS)
    .toArray()
  const sourceMap = new Map(sources.map(s => [s._id, s]))

  return {
    articles: docs.map(d => toArticle(d, sourceMap.get(d.feedSourceId))),
    total: docs.length,
    capped: docs.length >= limit,
  }
}
