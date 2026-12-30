/**
 * `src/lib/mongodb/articles.ts` is the single most load-bearing module in the
 * app: every article the site renders is read and shaped here, and the file
 * carries a long tail of hard-won, *invisible* invariants — a projection that
 * keeps article bodies off a metered mobile connection, a `popular` rail that
 * deliberately refuses to sort in MongoDB, a keyset cursor whose second key
 * exists because timestamps collide.
 *
 * None of that is expressible in a type, and all of it looks like something a
 * future edit would "tidy up". These tests pin the rules rather than the
 * implementation, and each says what breaks in production if it regresses.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  articleExists,
  getArticles,
  getArticleById,
  getArticleBySlug,
  getRelatedArticles,
  rankRelated,
  RELATED_MAX_TIME_MS,
  RELATED_PER_TAG,
  TAG_FEED_INDEX,
  CATEGORY_FEED_INDEX,
  PUBLISHER_FEED_INDEX,
  getNewsByteArticles,
  searchArticles,
  getSavedArticles,
  getTopicTimeline,
  topicSpellings,
  SearchBusyError,
  SEARCH_MAX_TIME_MS,
  encodeSavedCursor,
  decodeSavedCursor,
  SAVED_PAGE_MAX,
  listCollectionName,
  resetListCollectionCache,
  cardsReady,
  CARDS_HEARTBEAT_MAX_AGE_MS,
  CARDS_STATE_TTL_MS,
} from '../mongodb/articles';
import { getDb } from '../mongodb/client';
import { collectionStub, dbStub, type CollectionStub } from './helpers/mongo';

vi.mock('../mongodb/client', () => ({
  getDb: vi.fn(),
  QUERY_MAX_TIME_MS: 15000,
}));

/**
 * The list projection every feed/search/related read must carry. Written out
 * here rather than imported so that *deleting a key from the module* fails this
 * test instead of silently agreeing with it.
 */
const LIST_PROJECTION = {
  embedding: 0,
  articleBody: 0,
  articleBodyProcessed: 0,
  articleBodyMarkdown: 0,
};

function articleDoc(over: Record<string, unknown> = {}) {
  return {
    _id: 'a1',
    feedSourceId: 'src-1',
    headline: 'Cyclone warning issued for Manicaland',
    slug: 'cyclone-warning',
    externalUrl: 'https://herald.co.zw/cyclone',
    createdAt: new Date('2026-09-01T06:00:00.000Z'),
    updatedAt: new Date('2026-09-01T07:00:00.000Z'),
    datePublished: new Date('2026-09-01T06:30:00.000Z'),
    ...over,
  };
}

function sourceDoc(over: Record<string, unknown> = {}) {
  return { _id: 'src-1', name: 'The Herald', countryCode: 'ZW', ...over };
}

function useDb(collections: Record<string, CollectionStub>) {
  vi.mocked(getDb).mockResolvedValue(dbStub(collections) as unknown as never);
  return collections;
}

beforeEach(() => {
  vi.mocked(getDb).mockReset();
  resetListCollectionCache();
});

// ───────────────────────────────────────────────────────────────────────────
// The projection invariant
// ───────────────────────────────────────────────────────────────────────────

describe('LIST_PROJECTION — article bodies never ship in a list response', () => {
  /**
   * If this regresses, every feed request pulls `embedding` (1024 floats) plus
   * three full renditions of the article body for every card on screen. That is
   * a data bill for a reader on an African mobile network and a server-side
   * FETCH cost measured at 50s for 20,000 documents. It is also completely
   * invisible in the UI, which is why it needs a test.
   */
  it('is applied by the latest feed read', async () => {
    const articles = collectionStub({ find: [[articleDoc()]] });
    useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

    await getArticles({ limit: 5 });

    expect(articles.findCalls[0].projection).toEqual(LIST_PROJECTION);
  });

  it('is applied by the popular rail, the newsbytes rail, saves and the topic timeline', async () => {
    for (const run of [
      () => getArticles({ sort: 'popular' }),
      () => getNewsByteArticles(5),
      () => getSavedArticles('user:123'),
      () => getTopicTimeline('zimbabwe-elections'),
    ]) {
      const articles = collectionStub({ find: [[articleDoc()]] });
      useDb({
        articles,
        feedSources: collectionStub({ find: [[sourceDoc()]] }),
        articleSaves: collectionStub({ find: [[{ articleId: 'a1' }]] }),
      });
      await run();
      expect(articles.findCalls[0].projection).toEqual(LIST_PROJECTION);
    }
  });

  it('is NOT applied to the single-article reads, which are the one page that needs the body', async () => {
    const articles = collectionStub({ findOne: [articleDoc({ articleBody: '<p>Full text</p>' })] });
    useDb({ articles, feedSources: collectionStub({ findOne: [sourceDoc()] }) });

    const article = await getArticleById('a1');

    // The list projection drops the bodies; the detail read keeps them and drops
    // only the embedding, which no page renders.
    expect(articles.findCalls[0].projection).toEqual({ embedding: 0 });
    expect(article?.content).toBe('Full text');
  });
});

// ───────────────────────────────────────────────────────────────────────────
// toArticle — document → Article mapping
// ───────────────────────────────────────────────────────────────────────────

describe('toArticle', () => {
  async function mapOne(doc: Record<string, unknown>, source = sourceDoc()) {
    const articles = collectionStub({ findOne: [doc] });
    useDb({ articles, feedSources: collectionStub({ findOne: [source] }) });
    return getArticleById(String(doc._id ?? 'a1'));
  }

  async function mapInList(doc: Record<string, unknown>) {
    const articles = collectionStub({ find: [[doc]] });
    useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });
    const { articles: mapped } = await getArticles({ limit: 5 });
    return mapped[0];
  }

  it('keeps the body out of a LIST item even if the projection is bypassed', async () => {
    // Belt and braces with the projection above: `LIST_PROJECTION` stops the
    // fields being read, this stops them being serialised if they ever are.
    // The comment above this line in the source once described the intent while
    // the code did the opposite — 20 full article bodies shipped on every feed.
    const item = await mapInList(
      articleDoc({ articleBodyProcessed: '<p>body</p>', articleBodyMarkdown: '# body' })
    );
    expect(item.content).toBeUndefined();
    expect(item.content_markdown).toBeUndefined();
  });

  it('prefers the sanitised body over the raw one and strips its HTML', async () => {
    const article = await mapOne(
      articleDoc({ articleBodyProcessed: '<p>Sanitised</p>', articleBody: '<script>raw</script>' })
    );
    expect(article?.content).toBe('Sanitised');
  });

  it('falls back to the source id when the feed source cannot be resolved', async () => {
    // A source row can be missing (retired duplicate, id drift). Rendering the
    // raw id is ugly; rendering `undefined` in a byline slot is a broken card.
    const articles = collectionStub({ findOne: [articleDoc()] });
    useDb({ articles, feedSources: collectionStub({ findOne: [null] }) });
    const article = await getArticleById('a1');
    expect(article?.source).toBe('src-1');
    expect(article?.country).toBeUndefined();
  });

  it('falls back to createdAt when the publisher gave no publication date', async () => {
    const article = await mapOne(articleDoc({ datePublished: undefined }));
    expect(article?.published_at).toBe('2026-09-01T06:00:00.000Z');
  });

  describe('image resolution across the shapes the pipeline has written', () => {
    it.each([
      ['schema.org array', { image: [{ url: 'https://cdn/a.jpg' }] }],
      ['schema.org object', { image: { url: 'https://cdn/a.jpg' } }],
      ['bare string', { image: 'https://cdn/a.jpg' }],
      ['flat imageUrl', { imageUrl: 'https://cdn/a.jpg' }],
      ['flat image_url', { image_url: 'https://cdn/a.jpg' }],
    ])('reads %s', async (_label, shape) => {
      // Five collectors across five pipeline versions wrote five shapes. Drop
      // one and that era of the corpus renders imageless cards forever.
      const article = await mapOne(articleDoc(shape));
      expect(article?.image_url).toBe('https://cdn/a.jpg');
    });

    it('yields undefined rather than null when there is no image at all', async () => {
      const article = await mapOne(articleDoc({ image: [] }));
      expect(article?.image_url).toBeUndefined();
    });
  });

  describe('category resolution', () => {
    it('uses the AI-classified interest category', async () => {
      const article = await mapOne(
        articleDoc({ engagement: { interest_categories: ['politics'] } })
      );
      expect(article?.category).toBe('politics');
    });

    it('reads a label off an object-shaped entry', async () => {
      const article = await mapOne(
        articleDoc({ engagement: { interest_categories: [{ slug: 'health' }] } })
      );
      expect(article?.category).toBe('health');
    });

    it('DROPS a legacy articleSection of "general"', async () => {
      // Both collectors hardcode `articleSection: "general"` at ingestion, so
      // surfacing it badges every un-enriched article "General" — the
      // "everything is general" symptom. An un-enriched article is the common
      // case, so this branch runs constantly.
      const article = await mapOne(articleDoc({ articleSection: 'General' }));
      expect(article?.category).toBeUndefined();
    });

    it('keeps a legacy articleSection that carries real signal', async () => {
      const article = await mapOne(articleDoc({ articleSection: 'Business' }));
      expect(article?.category).toBe('Business');
    });
  });

  describe('keyword resolution', () => {
    it('maps string tags and object tags onto the same shape', async () => {
      const article = await mapOne(
        articleDoc({ engagement: { tags: ['drought', { slug: 'zesa', name: 'ZESA' }] } })
      );
      expect(article?.keywords).toEqual([
        { id: 'drought', name: 'drought', slug: 'drought' },
        { id: 'zesa', name: 'ZESA', slug: 'zesa' },
      ]);
    });

    it('returns undefined — not an empty array — when nothing survives', async () => {
      // An empty array renders an empty tag rail with padding; undefined
      // renders nothing.
      const article = await mapOne(articleDoc({ engagement: { tags: ['  ', {}] } }));
      expect(article?.keywords).toBeUndefined();
    });
  });
});

// ───────────────────────────────────────────────────────────────────────────
// getArticles — the feed
// ───────────────────────────────────────────────────────────────────────────

describe('getArticles (latest)', () => {
  it('fetches limit + 1 and answers hasMore from the extra row, with no count at all', async () => {
    // "Is there another page" is answered exactly and for free by the extra
    // row. The alternative — countDocuments over two `$ne`s — COLLSCANs, and is
    // the call that took the site down on 2026-09-10.
    const docs = Array.from({ length: 6 }, (_, i) =>
      articleDoc({ _id: `a${i}`, datePublished: new Date(Date.UTC(2026, 8, 10 - i)) })
    );
    const articles = collectionStub({ find: [docs] });
    useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

    const result = await getArticles({ limit: 5 });

    expect(articles.findCalls[0].limit).toBe(6);
    expect(result.articles).toHaveLength(5);
    expect(result.hasMore).toBe(true);
    expect(result.total).toBeNull();
    expect(articles.countDocuments).not.toHaveBeenCalled();
  });

  it('emits no cursor on the last page', async () => {
    const articles = collectionStub({ find: [[articleDoc()]] });
    useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

    const result = await getArticles({ limit: 5 });

    expect(result.hasMore).toBe(false);
    expect(result.nextCursor).toBeNull();
  });

  it('sorts on datePublished ALONE, never {datePublished, _id}', async () => {
    // Adding `_id` to the sort key looks more correct and is catastrophic: no
    // index carries `_id` within `datePublished` order, so the planner drops
    // the streaming SORT_MERGE and blocks on a sort over most of the
    // collection. Measured: that variant did not finish inside 60 seconds.
    const articles = collectionStub({ find: [[articleDoc()]] });
    useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

    await getArticles({ limit: 5 });

    expect(articles.findCalls[0].sort).toEqual({ datePublished: -1 });
  });

  it('bounds the read server-side with maxTimeMS', async () => {
    // The driver's socket timeout is the LAST line of defence, not the first:
    // when it fires the server keeps executing the query anyway. maxTimeMS is
    // what actually abandons the work at the source.
    const articles = collectionStub({ find: [[articleDoc()]] });
    useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

    await getArticles({ limit: 5 });

    expect(articles.findCalls[0].maxTimeMS).toBe(15000);
  });

  it('excludes rejected and removed articles from every read', async () => {
    const articles = collectionStub({ find: [[articleDoc()]] });
    useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

    await getArticles({});

    expect(articles.findCalls[0].filter).toMatchObject({
      status: { $ne: 'rejected' },
      moderationStatus: { $ne: 'removed' },
    });
  });

  describe('keyset cursor', () => {
    const cursorFor = (publishedAt: string, id: string) =>
      Buffer.from(`${publishedAt}|${id}`, 'utf8').toString('base64url');

    it('keeps same-timestamp siblings with an id tie-break branch', async () => {
      // ~6% of recent articles share a timestamp with another article. A bare
      // `$lt` on the timestamp would silently drop every one of those siblings
      // at each page boundary — articles that exist and are simply never shown.
      const articles = collectionStub({ find: [[articleDoc()]] });
      useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

      await getArticles({ cursor: cursorFor('2026-09-01T06:30:00.000Z', 'a1') });

      const filter = articles.findCalls[0].filter as { $or: unknown[] };
      expect(filter.$or).toEqual([
        { datePublished: { $lt: new Date('2026-09-01T06:30:00.000Z') } },
        { datePublished: new Date('2026-09-01T06:30:00.000Z'), _id: { $lt: 'a1' } },
      ]);
    });

    it('never skips when reading from a cursor', async () => {
      // Skipping as well as seeking would drop a page's worth of articles on
      // every scroll — the two paging schemes are mutually exclusive.
      const articles = collectionStub({ find: [[articleDoc()]] });
      useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

      await getArticles({ cursor: cursorFor('2026-09-01T06:30:00.000Z', 'a1'), page: 9 });

      expect(articles.findCalls[0].skip).toBe(0);
    });

    it('falls back to offset paging when no cursor is supplied', async () => {
      const articles = collectionStub({ find: [[articleDoc()]] });
      useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

      await getArticles({ limit: 10, page: 3 });

      expect(articles.findCalls[0].skip).toBe(20);
    });

    it('ignores a malformed cursor rather than throwing at a reader', async () => {
      const articles = collectionStub({ find: [[articleDoc()]] });
      useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

      await getArticles({ cursor: 'not-a-cursor' });

      expect(articles.findCalls[0].filter).not.toHaveProperty('$or');
    });
  });

  describe('filters', () => {
    it('filters on the AI-classified categories by exact, lowercased slug', async () => {
      // An exact match seeks the category index; a case-insensitive regex
      // cannot, and walked the whole corpus for a rare category (2026-12-17).
      // Exact also cannot match "mental-health" for "health".
      const articles = collectionStub({ find: [[articleDoc()]] });
      useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

      await getArticles({ category: ' Health ' });

      const filter = articles.findCalls[0].filter as Record<string, unknown>;
      expect(filter['engagement.interest_categories']).toBe('health');
      expect(filter).not.toHaveProperty('articleSection');
    });

    it('treats a caller-supplied category as a literal, never a pattern', async () => {
      // These slugs arrive from the query string. As a literal, `.*` matches
      // nothing but itself, and nothing can throw at request time.
      const articles = collectionStub({ find: [[articleDoc()]] });
      useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

      await getArticles({ category: 'a.*b(' });

      const filter = articles.findCalls[0].filter as Record<string, unknown>;
      expect(filter['engagement.interest_categories']).toBe('a.*b(');
    });

    it('prefers the multi-category filter over the single one', async () => {
      const articles = collectionStub({ find: [[articleDoc()]] });
      useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

      await getArticles({ categories: ['health', 'Sport', 'health'], category: 'ignored' });

      const filter = articles.findCalls[0].filter as Record<string, { $in: string[] }>;
      expect(filter['engagement.interest_categories'].$in).toEqual(['health', 'sport']);
    });

    it('seeks the category index for a category feed, and the date index otherwise', async () => {
      const withCategory = collectionStub({ find: [[articleDoc()]] });
      useDb({ articles: withCategory, feedSources: collectionStub({ find: [[sourceDoc()]] }) });
      await getArticles({ categories: ['health'] });
      expect(withCategory.findCalls[0].hint).toBe('interestCategories_status_moderation_datePublished');
      // Equalities, not `$ne`: status and moderationStatus sit between the
      // category and the date in that index, and a range there makes the read
      // sort the whole category in memory.
      expect(withCategory.findCalls[0].filter).toMatchObject({
        status: { $in: ['approved', 'pending'] },
        moderationStatus: { $in: ['active', 'flagged'] },
      });

      const plain = collectionStub({ find: [[articleDoc()]] });
      useDb({ articles: plain, feedSources: collectionStub({ find: [[sourceDoc()]] }) });
      await getArticles({});
      expect(plain.findCalls[0].hint).toBe('status_1_datePublished_-1');
      expect(plain.findCalls[0].filter).toMatchObject({ status: { $ne: 'rejected' } });
    });

    it('starts a later category page at its cursor, not back at the newest article', async () => {
      const at = '2026-09-01T06:30:00.000Z';
      const cursor = Buffer.from(`${at}|a1`, 'utf8').toString('base64url');
      const articles = collectionStub({ find: [[articleDoc()]] });
      useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

      await getArticles({ category: 'health', cursor });

      const filter = articles.findCalls[0].filter as Record<string, unknown>;
      expect(filter.datePublished).toEqual({ $lte: new Date(at) });
      // The tie-break still decides which same-minute siblings were already seen.
      expect(filter.$or).toEqual([
        { datePublished: { $lt: new Date(at) } },
        { datePublished: new Date(at), _id: { $lt: 'a1' } },
      ]);
    });

    it('walks the date index when the category index does not exist', async () => {
      const articles = collectionStub({
        find: [new Error('hint provided does not correspond to an existing index'), [articleDoc()]],
      });
      useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const { articles: rows } = await getArticles({ category: 'health' });

      expect(rows).toHaveLength(1);
      expect(articles.findCalls.map((c) => c.hint)).toEqual([
        'interestCategories_status_moderation_datePublished',
        'status_1_datePublished_-1',
      ]);
      expect(spy).toHaveBeenCalled();
      spy.mockRestore();
    });

    it('resolves a country filter through feedSources rather than guessing', async () => {
      const feedSources = collectionStub({
        find: [[{ _id: 'src-1' }, { _id: 'src-9' }], [sourceDoc()]],
      });
      const articles = collectionStub({ find: [[articleDoc()]] });
      useDb({ articles, feedSources });

      await getArticles({ countries: ['ZW'] });

      expect(feedSources.findCalls[0].filter).toEqual({ countryCode: { $in: ['ZW'] } });
      expect(articles.findCalls[0].filter).toMatchObject({
        feedSourceId: { $in: ['src-1', 'src-9'] },
      });
    });
  });

  describe('withTotal', () => {
    it('caps the count and only runs it when asked', async () => {
      // Even capped at 5,000 this costs ~9.4s, because the scan reads 5,000 fat
      // documents to test two `$ne`s. Nothing in the UI renders the number.
      const articles = collectionStub({ find: [[articleDoc()]], count: 5000 });
      useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

      const result = await getArticles({ withTotal: true });

      expect(result.total).toBe(5000);
      expect(articles.countCalls[0].options).toMatchObject({ limit: 5000, maxTimeMS: 15000 });
    });

    it('reports null — not a plausible-looking guess — when it was not asked for', async () => {
      const articles = collectionStub({ find: [[articleDoc()]] });
      useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

      expect((await getArticles({})).total).toBeNull();
    });
  });

  describe('limit and page clamping', () => {
    it('clamps an unbounded limit before it reaches the driver', async () => {
      // Server Actions clamp already; this is the defensive second layer for
      // every other call path into the module.
      const articles = collectionStub({ find: [[articleDoc()]] });
      useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

      await getArticles({ limit: 100000 });

      expect(articles.findCalls[0].limit).toBe(101); // MAX_LIMIT (100) + 1
    });

    it('clamps a negative page to the first page', async () => {
      const articles = collectionStub({ find: [[articleDoc()]] });
      useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

      await getArticles({ page: -5 });

      expect(articles.findCalls[0].skip).toBe(0);
    });
  });
});

describe('getArticles (popular)', () => {
  const pool = [
    articleDoc({ _id: 'low', qualityScore: 0.2, datePublished: new Date('2026-09-03') }),
    articleDoc({ _id: 'unenriched', datePublished: new Date('2026-09-04') }),
    articleDoc({ _id: 'high', qualityScore: 0.9, datePublished: new Date('2026-09-01') }),
  ];

  it('does NOT ask MongoDB to sort by qualityScore', async () => {
    // `{qualityScore: -1, datePublished: -1}` has no index behind it, so it
    // plans as COLLSCAN → blocking in-memory SORT and did not finish inside 60s
    // over a 14-day window. The rail reads a recent pool on the index instead
    // and ranks it in application code, where sorting 200 objects is free.
    const articles = collectionStub({ find: [pool] });
    useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

    await getArticles({ sort: 'popular' });

    expect(articles.findCalls[0].sort).toEqual({ datePublished: -1 });
    expect(articles.findCalls[0].limit).toBe(200);
  });

  it('ranks the pool by quality, breaking ties on recency', async () => {
    const articles = collectionStub({ find: [pool] });
    useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

    const result = await getArticles({ sort: 'popular' });

    expect(result.articles.map((a) => a.id)).toEqual(['high', 'low', 'unenriched']);
  });

  it('ranks an un-enriched article last instead of dropping it', async () => {
    // No qualityScore means unranked, not bad. Dropping them would make the
    // rail silently exclude everything the pipeline has not reached yet — and
    // the newest articles are exactly the ones it has not reached.
    const articles = collectionStub({ find: [pool] });
    useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

    const result = await getArticles({ sort: 'popular' });

    expect(result.articles.map((a) => a.id)).toContain('unenriched');
  });

  it('reports the pool size as an exact total and never emits a cursor', async () => {
    // The pool IS the result set for this rail, so its size is exact. A cursor
    // over an application-side ranking would loop the client back to page one
    // forever.
    const articles = collectionStub({ find: [pool] });
    useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

    const result = await getArticles({ sort: 'popular', limit: 2 });

    expect(result.total).toBe(3);
    expect(result.hasMore).toBe(true);
    expect(result.nextCursor).toBeNull();
  });

  it('routes `trending` down the same pooled path', async () => {
    const articles = collectionStub({ find: [pool] });
    useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

    const result = await getArticles({ sort: 'trending' });

    expect(result.nextCursor).toBeNull();
    expect(articles.findCalls[0].limit).toBe(200);
  });

  it('pages within the pool by offset', async () => {
    const articles = collectionStub({ find: [pool] });
    useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

    const result = await getArticles({ sort: 'popular', limit: 2, page: 2 });

    expect(result.articles.map((a) => a.id)).toEqual(['unenriched']);
    expect(result.hasMore).toBe(false);
  });

  it('ignores a cursor, which has no meaning over an application-side ranking', async () => {
    const articles = collectionStub({ find: [pool] });
    useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

    await getArticles({
      sort: 'popular',
      cursor: Buffer.from('2026-09-01T00:00:00.000Z|a1', 'utf8').toString('base64url'),
    });

    expect(articles.findCalls[0].filter).not.toHaveProperty('$or');
  });
});

describe('getArticles (popular, one country)', () => {
  /**
   * If this regresses, top stories for a country open every article published
   * anywhere until 200 belong to it: 8,345 whole articles for Zimbabwe on
   * 2026-12-23, and past the 15 s limit when they are not in memory. The front
   * page then shows no top stories and says a section could not load.
   */
  const publishers = (n: number) => Array.from({ length: n }, (_, i) => sourceDoc({ _id: `src-${i}` }));
  const at = (day: number) => new Date(Date.UTC(2026, 8, day));

  it('picks the pool from the publisher index alone, then opens only those articles', async () => {
    const articles = collectionStub({
      find: [
        [{ _id: 'new', datePublished: at(4) }, { _id: 'old', datePublished: at(2) }],
        [
          articleDoc({ _id: 'old', qualityScore: 0.9, datePublished: at(2) }),
          articleDoc({ _id: 'new', qualityScore: 0.4, datePublished: at(4) }),
        ],
      ],
    });
    useDb({ articles, feedSources: collectionStub({ find: [publishers(2), publishers(2)] }) });

    const result = await getArticles({ sort: 'popular', countries: ['ZW'] });

    const [pick, open] = articles.findCalls;
    expect(pick.hint).toBe(PUBLISHER_FEED_INDEX);
    // Only fields the index holds, so no article is opened to choose the pool.
    expect(pick.options).toEqual({ projection: { _id: 1, datePublished: 1 } });
    expect(pick.sort).toEqual({ datePublished: -1 });
    expect(pick.limit).toBe(200);
    expect(pick.maxTimeMS).toBe(15000);
    expect(pick.filter).toEqual({
      articleSection: 'general',
      feedSourceId: { $in: ['src-0', 'src-1'] },
      status: { $in: ['approved', 'pending'] },
      moderationStatus: { $in: ['active', 'flagged'] },
    });
    expect(open.filter).toEqual({ _id: { $in: ['new', 'old'] } });
    expect(open.options).toEqual({ projection: LIST_PROJECTION });
    expect(open.maxTimeMS).toBe(15000);
    expect(articles.findCalls).toHaveLength(2);
    expect(result.articles.map((a) => a.id)).toEqual(['old', 'new']);
    expect(result.nextCursor).toBeNull();
  });

  it('never asks for more index streams than MongoDB will merge, and keeps the newest 200 overall', async () => {
    // Four streams a publisher, 200 at most: 50 publishers a read.
    const batch = (from: number) =>
      Array.from({ length: 150 }, (_, i) => ({ _id: `${from}-${i}`, datePublished: new Date(from - i * 1000) }));
    const articles = collectionStub({ find: [batch(2_000_000_000), batch(3_000_000_000), []] });
    useDb({ articles, feedSources: collectionStub({ find: [publishers(60), []] }) });

    await getArticles({ sort: 'popular', countries: ['ZA'] });

    const sizes = articles.findCalls.slice(0, 2).map((c) => (c.filter as { feedSourceId: { $in: string[] } }).feedSourceId.$in.length);
    expect(sizes).toEqual([50, 10]);
    const opened = (articles.findCalls[2].filter as { _id: { $in: string[] } })._id.$in;
    expect(opened).toHaveLength(200);
    expect(opened.slice(0, 150).every((id) => id.startsWith('3000000000-'))).toBe(true);
  });

  it('is empty, without reading any article, for a country with no publishers', async () => {
    const articles = collectionStub();
    useDb({ articles, feedSources: collectionStub({ find: [[], []] }) });

    const result = await getArticles({ sort: 'popular', countries: ['XX'] });

    expect(result.articles).toEqual([]);
    expect(articles.findCalls).toHaveLength(0);
  });

  it('walks the date index when nearly every publisher is selected', async () => {
    const articles = collectionStub({ find: [[articleDoc()]] });
    useDb({ articles, feedSources: collectionStub({ find: [publishers(251), publishers(1)] }) });

    await getArticles({ sort: 'popular', countries: ['ZA', 'NG'] });

    expect(articles.findCalls).toHaveLength(1);
    expect(articles.findCalls[0].hint).toBe('status_1_datePublished_-1');
  });

  it('leaves a category with a country on the category index', async () => {
    const articles = collectionStub({ find: [[articleDoc()]] });
    useDb({ articles, feedSources: collectionStub({ find: [publishers(1), publishers(1)] }) });

    await getArticles({ sort: 'popular', countries: ['ZW'], category: 'business' });

    expect(articles.findCalls[0].hint).toBe(CATEGORY_FEED_INDEX);
  });

  it('walks the date index, and says so, if the publisher index is dropped', async () => {
    const articles = collectionStub({
      find: [new Error('hint provided does not correspond to an existing index'), [articleDoc()]],
    });
    useDb({ articles, feedSources: collectionStub({ find: [publishers(1), publishers(1)] }) });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const result = await getArticles({ sort: 'popular', countries: ['ZW'] });

    expect(result.articles).toHaveLength(1);
    expect(articles.findCalls[1].hint).toBe('status_1_datePublished_-1');
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it('does not turn a timeout into a second, slower read', async () => {
    const articles = collectionStub({ find: [new Error('operation exceeded time limit')] });
    useDb({ articles, feedSources: collectionStub({ find: [publishers(1)] }) });

    await expect(getArticles({ sort: 'popular', countries: ['ZW'] })).rejects.toThrow('operation exceeded time limit');
    expect(articles.findCalls).toHaveLength(1);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// Single-article reads
// ───────────────────────────────────────────────────────────────────────────

describe('getArticleById / getArticleBySlug', () => {
  it('returns null for an id that resolves to nothing', async () => {
    // The article page turns exactly this null into a 404. If it ever became a
    // throw instead, a dead id would render the outage path (HTTP 200) and stay
    // in Google's index as a thin duplicate.
    useDb({ articles: collectionStub({ findOne: [null] }) });
    expect(await getArticleById('gone')).toBeNull();
  });

  it('returns null for an unknown slug', async () => {
    useDb({ articles: collectionStub({ findOne: [null] }) });
    expect(await getArticleBySlug('gone')).toBeNull();
  });

  it('resolves the article by slug with its source and full body', async () => {
    useDb({
      articles: collectionStub({ findOne: [articleDoc({ articleBodyMarkdown: '# Lead' })] }),
      feedSources: collectionStub({ findOne: [sourceDoc()] }),
    });

    const article = await getArticleBySlug('cyclone-warning');

    expect(article?.source).toBe('The Herald');
    expect(article?.country).toBe('ZW');
    expect(article?.content_markdown).toBe('# Lead');
  });

  it('reads the article page without its embedding and with a server time limit', async () => {
    // The page renders the bodies, never the 1024-number embedding (about half
    // of the stored document).
    const articles = collectionStub({ findOne: [articleDoc()] });
    useDb({ articles, feedSources: collectionStub({ findOne: [sourceDoc()] }) });

    await getArticleBySlug('cyclone-warning');
    await getArticleById('a1');

    for (const call of articles.findCalls) {
      expect(call.projection).toEqual({ embedding: 0 });
      expect((call.options as { maxTimeMS?: number }).maxTimeMS).toBe(15000);
    }
  });
});

// ───────────────────────────────────────────────────────────────────────────
// Related articles
// ───────────────────────────────────────────────────────────────────────────

describe('getRelatedArticles', () => {
  const NOW = Date.now();
  const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000);
  /** A full list of `n` articles on one tag, one every `everyHours`. */
  const stream = (prefix: string, tag: string, everyHours: number, n = RELATED_PER_TAG) =>
    Array.from({ length: n }, (_, i) => ({
      _id: `${prefix}${i}`,
      headline: `${prefix} story ${i}`,
      datePublished: hoursAgo(i * everyHours),
      engagement: { tags: [tag], interest_categories: [] as string[] },
    }));

  it('returns an empty list when the seed article does not exist', async () => {
    useDb({ articles: collectionStub({ findOne: [null] }) });
    expect(await getRelatedArticles('gone')).toEqual([]);
  });

  it('never runs a vector search: the index outgrew the cluster and timed out ~200 times an hour', async () => {
    const articles = collectionStub({
      findOne: [articleDoc({ embedding: [0.1, 0.2], engagement: { tags: ['cyclone'] } })],
      find: [[{ ...articleDoc({ _id: 'a2', headline: 'Second' }), engagement: { tags: ['cyclone'] } }]],
    });
    useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

    const related = await getRelatedArticles('a1', 1);

    expect(articles.aggregate).not.toHaveBeenCalled();
    expect(articles.findCalls[0].projection).not.toHaveProperty('embedding');
    expect(related.map((a) => a.id)).toEqual(['a2']);
  });

  it('reads each tag and the first category newest first, from a named index, under a short limit', async () => {
    const articles = collectionStub({
      findOne: [
        articleDoc({ engagement: { tags: ['cyclone', 'manicaland', 'cyclone', { slug: 'x' }], interest_categories: ['weather', 'news'] } }),
      ],
      find: [[]],
    });
    useDb({ articles, feedSources: collectionStub({ find: [[]] }) });

    await getRelatedArticles('a1', 3);

    const reads = articles.findCalls.slice(1, 4);
    expect(reads.map((r) => r.hint)).toEqual([TAG_FEED_INDEX, TAG_FEED_INDEX, CATEGORY_FEED_INDEX]);
    expect(reads[0].filter).toEqual({
      'engagement.tags': 'cyclone',
      status: { $in: ['approved', 'pending'] },
      moderationStatus: { $in: ['active', 'flagged'] },
    });
    expect(reads[1].filter).toMatchObject({ 'engagement.tags': 'manicaland' });
    expect(reads[2].filter).toMatchObject({ 'engagement.interest_categories': 'weather' });
    for (const r of reads) {
      expect(r.sort).toEqual({ datePublished: -1 });
      expect(r.limit).toBe(RELATED_PER_TAG);
      expect(r.maxTimeMS).toBe(RELATED_MAX_TIME_MS);
    }
    expect(RELATED_MAX_TIME_MS).toBeLessThanOrEqual(3000);
  });

  it('bounds the number of reads however many tags an article carries', async () => {
    const articles = collectionStub({
      findOne: [articleDoc({ engagement: { tags: Array.from({ length: 40 }, (_, i) => `t${i}`) } })],
      find: [[]],
    });
    useDb({ articles, feedSources: collectionStub({ find: [[]] }) });
    await getRelatedArticles('a1', 3);
    expect(articles.findCalls.filter((c) => c.hint === TAG_FEED_INDEX)).toHaveLength(8);
  });

  it('reads the winners as cards, in ranked order, without bodies or embedding', async () => {
    const candidate = (id: string, h: number) => ({
      ...articleDoc({ _id: id, headline: id, datePublished: hoursAgo(h) }),
      engagement: { tags: ['cyclone'] },
    });
    const articles = collectionStub({
      findOne: [articleDoc({ engagement: { tags: ['cyclone'] } })],
      // The $in read answers in any order; the rail keeps the ranking.
      find: [[candidate('new', 1), candidate('old', 5)], [candidate('old', 5), candidate('new', 1)]],
    });
    useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

    const related = await getRelatedArticles('a1', 2);

    expect(articles.findCalls[2].filter).toEqual({
      _id: { $in: ['new', 'old'] },
      status: { $in: ['approved', 'pending'] },
      moderationStatus: { $in: ['active', 'flagged'] },
    });
    expect(articles.findCalls[2].projection).toEqual(LIST_PROJECTION);
    expect(related.map((a) => a.id)).toEqual(['new', 'old']);
  });

  it('does not hydrate a winner moderated between ranking and card read', async () => {
    const picked = articleDoc({ _id: 'winner', headline: 'Winner', engagement: { tags: ['cyclone'] } });
    const replacement = articleDoc({ _id: 'replacement', headline: 'Replacement' });
    const articles = collectionStub({
      findOne: [articleDoc({ engagement: { tags: ['cyclone'] } })],
      // Candidate initially visible; the guarded winner read sees the removal.
      find: [[picked], [], [replacement]],
    });
    useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

    const related = await getRelatedArticles('a1', 1);

    expect(articles.findCalls[2].filter).toEqual({
      _id: { $in: ['winner'] },
      status: { $in: ['approved', 'pending'] },
      moderationStatus: { $in: ['active', 'flagged'] },
    });
    expect(related.map((article) => article.id)).toEqual(['replacement']);
  });

  it('a failed tag read is logged and the publisher fills the rail, rather than losing it', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const articles = collectionStub({
      findOne: [articleDoc({ engagement: { tags: ['cyclone'] } })],
      find: [new Error('hint provided does not correspond to an existing index'), [articleDoc({ _id: 'a3' })]],
    });
    useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

    const related = await getRelatedArticles('a1', 3);

    expect(related.map((a) => a.id)).toEqual(['a3']);
    expect(articles.findCalls[2].hint).toBeUndefined();
    // The id is reader-supplied, so it goes in as data, never in the format string.
    expect(quiet).toHaveBeenCalledWith(
      '[articles] related reads failed',
      { articleId: 'a1', failed: 1 },
      expect.any(Error),
    );
    quiet.mockRestore();
  });

  it('an article enrichment has not reached gets its publisher, same section, newest first', async () => {
    const articles = collectionStub({
      findOne: [articleDoc({ articleSection: 'Business' })],
      find: [[articleDoc({ _id: 'a3' })]],
    });
    useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

    await getRelatedArticles('a1', 4);

    // Visibility as equality lists, not `$ne`: a range before the date sort made
    // this read fetch 823 whole articles to return six (1.8 s).
    expect(articles.findCalls[1].filter).toEqual({
      _id: { $nin: ['a1'] },
      feedSourceId: 'src-1',
      articleSection: 'Business',
      status: { $in: ['approved', 'pending'] },
      moderationStatus: { $in: ['active', 'flagged'] },
    });
    expect(articles.findCalls[1].limit).toBe(4);
  });

  it('omits the section constraint when the article has none', async () => {
    const articles = collectionStub({ findOne: [articleDoc()], find: [[]] });
    useDb({ articles, feedSources: collectionStub({ find: [[]] }) });
    await getRelatedArticles('a1');
    expect(articles.findCalls[1].filter).not.toHaveProperty('articleSection');
  });

  describe('rankRelated', () => {
    const seed = { _id: 'a1', headline: 'Seed' };

    it('puts a tag that names the story above one every publisher uses, even when it is older', () => {
      const news = stream('news', 'news', 0.05);
      const glazer = stream('glazer', 'avram-glazer', 24 * 9);
      const ids = rankRelated(
        seed,
        [{ tag: 'news', articles: news }, { tag: 'avram-glazer', articles: glazer }],
        null,
        3,
        NOW,
      );
      expect(ids).toEqual(['glazer0', 'glazer1', 'glazer2']);
    });

    it('fills with the shared category before a tag every publisher uses', () => {
      const news = stream('news', 'news', 0.05);
      const football = stream('foot', 'x', 0.1).map((c) => ({
        ...c,
        engagement: { tags: [], interest_categories: ['football'] },
      }));
      const ids = rankRelated(seed, [{ tag: 'news', articles: news }], { slug: 'football', articles: football }, 2, NOW);
      expect(ids).toEqual(['foot0', 'foot1']);
    });

    it('adds up the tags two stories share', () => {
      const club = stream('club', 'manchester-united', 2);
      club[5].engagement.tags = ['manchester-united', 'premier-league'];
      const league = [club[5], ...stream('league', 'premier-league', 2)].slice(0, RELATED_PER_TAG);
      const ids = rankRelated(
        seed,
        [{ tag: 'manchester-united', articles: club }, { tag: 'premier-league', articles: league }],
        null,
        1,
        NOW,
      );
      expect(ids).toEqual(['club5']);
    });

    it('leaves out the article itself and repeats of one headline', () => {
      const wire = stream('wire', 'opec', 30, 4);
      wire[0]._id = 'a1';
      wire[1].headline = ' SEED ';
      wire[2].headline = 'Oil falls';
      wire[3].headline = 'Oil Falls';
      expect(rankRelated(seed, [{ tag: 'opec', articles: wire }], null, 3, NOW)).toEqual(['wire2']);
    });
  });
});

// ───────────────────────────────────────────────────────────────────────────
// Newsbytes
// ───────────────────────────────────────────────────────────────────────────

describe('getNewsByteArticles', () => {
  it('requires a short article that has an image in any of the stored shapes', async () => {
    // Newsbytes is an image-led rail: an entry with no image is a blank card.
    // The `$or` has one branch per image shape the pipeline has ever written,
    // so dropping a branch quietly empties that era of the corpus out of the rail.
    const articles = collectionStub({ find: [[articleDoc({ wordCount: 120 })]] });
    useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

    await getNewsByteArticles(4);

    const filter = articles.findCalls[0].filter as { wordCount: unknown; $or: unknown[] };
    expect(filter.wordCount).toEqual({ $lte: 300 });
    expect(filter.$or).toHaveLength(5);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// Search
// ───────────────────────────────────────────────────────────────────────────

describe('searchArticles', () => {
  it('leads with Atlas Search', async () => {
    const articles = collectionStub({ aggregate: [[articleDoc()]] });
    useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

    const results = await searchArticles('cyclone', 10);

    const pipeline = articles.aggregateCalls[0].pipeline as Array<Record<string, never>>;
    expect(pipeline[0]).toHaveProperty('$search');
    expect(results).toHaveLength(1);
  });

  it('narrows the search with a category filter when one is supplied', async () => {
    const articles = collectionStub({ aggregate: [[]] });
    useDb({ articles, feedSources: collectionStub({ find: [[]] }) });

    await searchArticles('cyclone', 10, { category: 'weather' });

    const stage = articles.aggregateCalls[0].pipeline[0] as {
      $search: { compound: { filter: unknown[] } };
    };
    expect(stage.$search.compound.filter).toContainEqual({
      equals: { path: 'articleSection', value: 'weather' },
    });
  });

  it('caps the search at its own short time budget', async () => {
    const articles = collectionStub({ aggregate: [[]] });
    useDb({ articles, feedSources: collectionStub({ find: [[]] }) });

    await searchArticles('cyclone', 10);

    expect(articles.aggregateCalls[0].options).toEqual({ maxTimeMS: SEARCH_MAX_TIME_MS });
    expect(SEARCH_MAX_TIME_MS).toBeLessThanOrEqual(5000);
  });

  it('says search is busy when Atlas Search fails, and never falls back to a regex scan', async () => {
    // The old fallback was a case-insensitive regex `find`: no index can serve
    // it, so it scanned the collection — and it ran exactly when search was
    // already failing. A "busy" answer costs nothing.
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const articles = collectionStub({ aggregate: [new Error('index not found')] });
    useDb({ articles, feedSources: collectionStub({ find: [[]] }) });

    await expect(searchArticles('cyclone', 10)).rejects.toBeInstanceOf(SearchBusyError);
    expect(articles.find).not.toHaveBeenCalled();
    quiet.mockRestore();
  });

  it('post-filters by country against the sources that actually belong to it', async () => {
    const articles = collectionStub({
      aggregate: [[articleDoc({ _id: 'zw' }), articleDoc({ _id: 'ng', feedSourceId: 'src-9' })]],
    });
    // First find resolves the country's sources; second resolves display names.
    const feedSources = collectionStub({ find: [[{ _id: 'src-1' }], [sourceDoc()]] });
    useDb({ articles, feedSources });

    const results = await searchArticles('cyclone', 10, { countryCode: 'ZW' });

    expect(results.map((a) => a.id)).toEqual(['zw']);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// Saved articles
// ───────────────────────────────────────────────────────────────────────────

describe('getSavedArticles', () => {
  it('short-circuits without touching the articles collection when nothing is saved', async () => {
    const articles = collectionStub();
    useDb({ articles, articleSaves: collectionStub({ find: [[]] }) });

    expect(await getSavedArticles('user:1')).toEqual({ articles: [], nextCursor: null });
    expect(articles.find).not.toHaveBeenCalled();
  });

  it('returns saves newest-first, in save order rather than publication order', async () => {
    // Mongo returns the `$in` result in storage order, so re-imposing the save
    // order here is what makes "Saved" read as a list the reader built.
    const saves = collectionStub({ find: [[{ articleId: 'b' }, { articleId: 'a' }]] });
    const articles = collectionStub({
      find: [[articleDoc({ _id: 'a' }), articleDoc({ _id: 'b' })]],
    });
    useDb({ articles, articleSaves: saves, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

    const result = await getSavedArticles('user:1');

    expect(result.articles.map((a) => a.id)).toEqual(['b', 'a']);
    // `_id` breaks ties between saves made in the same millisecond, so the
    // keyset cursor below never skips or repeats one.
    expect(saves.findCalls[0].sort).toEqual({ createdAt: -1, _id: -1 });
  });

  it('reads one bounded page and hands back a cursor when there is more', async () => {
    // It used to read every save the reader ever made, then `$in` all of them.
    const at = new Date('2026-12-01T10:00:00.000Z');
    const rows = Array.from({ length: SAVED_PAGE_MAX + 1 }, (_, i) => ({
      _id: `s${i}`,
      articleId: `a${i}`,
      createdAt: at,
    }));
    const saves = collectionStub({ find: [rows] });
    useDb({ articleSaves: saves, articles: collectionStub({ find: [[]] }) });

    const result = await getSavedArticles('user:1');

    expect(saves.findCalls[0].limit).toBe(SAVED_PAGE_MAX + 1);
    expect(saves.findCalls[0].maxTimeMS).toBe(15000);
    expect(saves.findCalls[0].projection).toEqual({ _id: 1, articleId: 1, createdAt: 1 });
    const last = rows[SAVED_PAGE_MAX - 1];
    expect(result.nextCursor).toBe(encodeSavedCursor(last.createdAt, last._id));
  });

  it('continues strictly after the cursor position', async () => {
    const at = new Date('2026-12-01T10:00:00.000Z');
    const saves = collectionStub({ find: [[]] });
    useDb({ articleSaves: saves });

    const result = await getSavedArticles('user:1', { cursor: encodeSavedCursor(at, 's9') });

    expect(saves.findCalls[0].filter).toEqual({
      sessionId: 'user:1',
      $or: [{ createdAt: { $lt: at } }, { createdAt: at, _id: { $lt: 's9' } }],
    });
    expect(result.nextCursor).toBeNull();
  });

  it('caps the page size at the maximum whatever the caller asks for', async () => {
    const saves = collectionStub({ find: [[]] });
    useDb({ articleSaves: saves });

    await getSavedArticles('user:1', { limit: 10_000 });

    expect(saves.findCalls[0].limit).toBe(SAVED_PAGE_MAX + 1);
  });

  it('ignores a malformed cursor and reads the first page', async () => {
    expect(decodeSavedCursor('not-a-cursor')).toBeNull();
    expect(decodeSavedCursor('x'.repeat(600))).toBeNull();
    const saves = collectionStub({ find: [[]] });
    useDb({ articleSaves: saves });

    await getSavedArticles('user:1', { cursor: 'not-a-cursor' });

    expect(saves.findCalls[0].filter).toEqual({ sessionId: 'user:1' });
  });

  it('renders a duplicated save row once', async () => {
    const saves = collectionStub({ find: [[{ articleId: 'a' }, { articleId: 'a' }]] });
    const articles = collectionStub({ find: [[articleDoc({ _id: 'a' })]] });
    useDb({ articles, articleSaves: saves, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

    const result = await getSavedArticles('user:1');

    expect(result.articles.map((a) => a.id)).toEqual(['a']);
    expect(articles.findCalls[0].filter).toEqual({ _id: { $in: ['a'] } });
  });

  it('drops a save whose article has since been deleted rather than emitting a hole', async () => {
    const saves = collectionStub({ find: [[{ articleId: 'a' }, { articleId: 'deleted' }]] });
    useDb({
      articles: collectionStub({ find: [[articleDoc({ _id: 'a' })]] }),
      articleSaves: saves,
      feedSources: collectionStub({ find: [[sourceDoc()]] }),
    });

    const result = await getSavedArticles('user:1');

    expect(result.articles.map((a) => a.id)).toEqual(['a']);
  });

  it('scopes the read to the caller’s own engagement subject', async () => {
    // `sessionId` is the engagement subject key — a WorkOS user or an anonymous
    // cookie. If this filter were ever dropped, one reader's saved list would
    // be everyone's.
    const saves = collectionStub({ find: [[]] });
    useDb({ articleSaves: saves });

    await getSavedArticles('user:abc');

    expect(saves.findCalls[0].filter).toEqual({ sessionId: 'user:abc' });
  });
});

// ───────────────────────────────────────────────────────────────────────────
// Topic timeline
// ───────────────────────────────────────────────────────────────────────────

describe('topicSpellings', () => {
  it('covers the cases feeds write a tag in, spaced and hyphenated', () => {
    // Seen on the live corpus: "Top stories", "Local News", "Moyen-Orient".
    expect(topicSpellings('top-stories')).toEqual([
      'top-stories', 'Top-stories', 'Top-Stories', 'TOP-STORIES',
      'top stories', 'Top stories', 'Top Stories', 'TOP STORIES',
    ]);
  });

  it('says a one-word topic once per case', () => {
    expect(topicSpellings('news')).toEqual(['news', 'News', 'NEWS']);
  });

  it('does not start a new word after an accented letter', () => {
    expect(topicSpellings('amériques')).toEqual(['amériques', 'Amériques', 'AMÉRIQUES']);
  });
});

describe('getTopicTimeline', () => {
  it('reads tags and categories as two exact matches, each on its own index', async () => {
    // One `$or` over the two fields cannot stream in date order: the planner
    // folds the spellings into one scan and fetches every match to sort it.
    const articles = collectionStub({ find: [[articleDoc()], []] });
    useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

    const result = await getTopicTimeline('zimbabwe-elections');

    expect(articles.findCalls).toHaveLength(2);
    const [tags, categories] = articles.findCalls;
    expect(tags.hint).toBe('tags_datePublished');
    expect(tags.filter).toMatchObject({
      'engagement.tags': { $in: topicSpellings('zimbabwe-elections') },
      status: { $ne: 'rejected' },
      moderationStatus: { $ne: 'removed' },
    });
    expect(categories.hint).toBe('interestCategories_status_moderation_datePublished');
    expect(categories.filter).toMatchObject({
      'engagement.interest_categories': 'zimbabwe-elections',
      status: { $in: ['approved', 'pending'] },
      moderationStatus: { $in: ['active', 'flagged'] },
    });
    for (const call of [tags, categories]) {
      expect(call.filter).not.toHaveProperty('$or');
      expect(call.filter).toHaveProperty('datePublished.$gte');
      expect(call.sort).toEqual({ datePublished: -1 });
      expect(call.projection).toEqual(LIST_PROJECTION);
    }
    // The total is what was read, not a second pass over the window.
    expect(result.total).toBe(1);
    expect(result.capped).toBe(false);
  });

  it('merges the two reads newest first, and lists an article found both ways once', async () => {
    const day = (id: string, d: number) =>
      articleDoc({ _id: id, datePublished: new Date(Date.UTC(2026, 8, d)) });
    const articles = collectionStub({
      find: [[day('both', 5), day('tag-only', 2)], [day('category-only', 7), day('both', 5)]],
    });
    useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

    const result = await getTopicTimeline('health');

    expect(result.articles.map((a) => a.id)).toEqual(['category-only', 'both', 'tag-only']);
    expect(result.total).toBe(3);
  });

  it('caps the window and never counts, so one topic page cannot scan the corpus', async () => {
    const articles = collectionStub({ find: [[]], count: 5000 });
    useDb({ articles, feedSources: collectionStub({ find: [[]] }) });

    await getTopicTimeline('drought', { days: 9999, limit: 9999 });

    for (const call of articles.findCalls) expect(call.limit).toBe(100); // MAX_LIMIT
    // A count over the window fetched every article in it, bodies included,
    // to print one number (2026-12-11).
    expect(articles.countDocuments).not.toHaveBeenCalled();
  });

  it('walks the date index until the tag index has been built', async () => {
    // Deploying before the index exists must leave topic pages as they were.
    const articles = collectionStub({
      find: [
        new Error('hint provided does not correspond to an existing index'),
        [],
        [articleDoc()],
      ],
    });
    useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const result = await getTopicTimeline('drought');

    expect(result.total).toBe(1);
    expect(articles.findCalls[2].hint).toBe('status_1_datePublished_-1');
    expect(articles.findCalls[2].filter).toHaveProperty(['engagement.tags']);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it('says the total is a floor when the read stopped at its limit', async () => {
    const full = Array.from({ length: 3 }, (_, i) => articleDoc({ _id: `a-${i}` }));
    const more = Array.from({ length: 3 }, (_, i) => articleDoc({ _id: `b-${i}` }));
    const articles = collectionStub({ find: [full, more] });
    useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

    const result = await getTopicTimeline('drought', { limit: 3 });

    expect(result.total).toBe(3);
    expect(result.capped).toBe(true);
  });

  it('matches a hostile slug literally, never as a pattern', async () => {
    const articles = collectionStub({ find: [[]] });
    useDb({ articles, feedSources: collectionStub({ find: [[]] }) });

    await getTopicTimeline('a.*b');

    const [tags, categories] = articles.findCalls.map((c) => c.filter as Record<string, unknown>);
    expect(tags['engagement.tags']).toEqual({ $in: ['a.*b', 'A.*b', 'A.*B'] });
    expect(categories['engagement.interest_categories']).toBe('a.*b');
  });
});

/**
 * The cheap half of the article route's two reads.
 *
 * `/article/[id]` must decide 404-or-not BEFORE it streams anything, because
 * the status line goes out with the shell and cannot be taken back. So the
 * decision rides this — a covered `_id` projection — rather than
 * `getArticleById`, which pulls the ~25 KB document and then joins `feedSources`
 * and the publisher organisation. If a future edit widens the projection, the
 * status decision quietly starts waiting on a document FETCH again.
 */
describe('articleExists', () => {
  let articles: CollectionStub;

  function stub(result: unknown) {
    articles = collectionStub({ findOne: [result] });
    vi.mocked(getDb).mockResolvedValue(dbStub({ articles }) as unknown as never);
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('asks for the _id alone, so the read is covered by _id_', async () => {
    stub({ _id: 'a1' });
    await articleExists('a1');

    const [call] = articles.findCalls;
    expect(call.filter).toEqual({ _id: 'a1' });
    expect(call.projection).toEqual({ _id: 1 });
  });

  it('bounds itself like every other read here', async () => {
    stub({ _id: 'a1' });
    await articleExists('a1');
    expect((articles.findCalls[0].options as { maxTimeMS?: number }).maxTimeMS).toBe(15000);
  });

  it('answers true for a document that is there', async () => {
    stub({ _id: 'a1' });
    await expect(articleExists('a1')).resolves.toBe(true);
  });

  it('answers false for one that is not — this is the 404', async () => {
    stub(null);
    await expect(articleExists('missing')).resolves.toBe(false);
  });

  it('answers NULL when the read fails, which is not a 404', async () => {
    // The distinction the whole route turns on: `false` is a finding about the
    // id, `null` is a statement about our cluster. Collapsing them to a boolean
    // answers 404 for every live article the moment Mongo hiccups.
    vi.mocked(getDb).mockRejectedValue(new Error('no primary available'));
    await expect(articleExists('a1')).resolves.toBeNull();
  });
});

// ───────────────────────────────────────────────────────────────────────────
// The feed index hint
// ───────────────────────────────────────────────────────────────────────────

describe('feed reads name their index', () => {
  /**
   * If this regresses, a reader whose saved countries differ from the default
   * waits behind a skeleton while MongoDB races five candidate indexes before
   * running a query it answers in milliseconds. Measured 2026-09-25 on the
   * live cluster: 28,138 ms of planning under load, 0 ms with the hint, same
   * keys examined and same rows returned.
   */
  it('hints the newest-first index on the latest feed', async () => {
    const articles = collectionStub({ find: [[articleDoc()]] });
    useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });

    await getArticles({ limit: 5 });

    expect(articles.findCalls[0].hint).toBe('status_1_datePublished_-1');
  });

  it('hints it on the popular rail and on a cursor page too', async () => {
    const popular = collectionStub({ find: [[articleDoc()]] });
    useDb({ articles: popular, feedSources: collectionStub({ find: [[sourceDoc()]] }) });
    await getArticles({ sort: 'popular' });
    expect(popular.findCalls[0].hint).toBe('status_1_datePublished_-1');

    const paged = collectionStub({ find: [[articleDoc()]] });
    useDb({ articles: paged, feedSources: collectionStub({ find: [[sourceDoc()]] }) });
    const cursor = Buffer.from('2026-09-01T06:30:00.000Z|a1', 'utf8').toString('base64url');
    await getArticles({ cursor });
    expect(paged.findCalls[0].hint).toBe('status_1_datePublished_-1');
  });

  it('reads unhinted rather than failing when the index has been dropped', async () => {
    const articles = collectionStub({
      find: [
        new Error('hint provided does not correspond to an existing index'),
        [articleDoc()],
      ],
    });
    useDb({ articles, feedSources: collectionStub({ find: [[sourceDoc()]] }) });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const { articles: rows } = await getArticles({ limit: 5 });

    expect(rows).toHaveLength(1);
    expect(articles.findCalls).toHaveLength(2);
    expect(articles.findCalls[1].hint).toBeUndefined();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it('does not retry an error that has nothing to do with the hint', async () => {
    const articles = collectionStub({ find: [new Error('operation exceeded time limit')] });
    useDb({ articles, feedSources: collectionStub() });

    await expect(getArticles({ limit: 5 })).rejects.toThrow('operation exceeded time limit');
    expect(articles.findCalls).toHaveLength(1);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// Article cards (scale step 12)
// ───────────────────────────────────────────────────────────────────────────

describe('article cards switch (automatic, from news.pipelineState)', () => {
  // Cards are written outside this app, by an always-on follower of the
  // `articles` change stream. There is no setting: lists read cards only when
  // the backfill marker exists AND the follower's heartbeat is fresh, because a
  // card read before then would show a short or stale feed.
  const NOW = new Date('2026-12-21T12:00:00.000Z');
  const marker = { _id: 'article-cards-backfill', completedAt: new Date('2026-12-20T00:00:00.000Z') };
  const freshBeat = { _id: 'article-cards-resume', updatedAt: new Date(NOW.getTime() - 30_000) };
  const staleBeat = { _id: 'article-cards-resume', updatedAt: new Date(NOW.getTime() - CARDS_HEARTBEAT_MAX_AGE_MS - 1) };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function state(rows: unknown[] | Error) {
    return collectionStub({ find: [rows] });
  }

  it('the rule needs both the marker and a fresh heartbeat', () => {
    const now = NOW.getTime();
    expect(cardsReady(marker, freshBeat, now)).toBe(true);
    expect(cardsReady(null, freshBeat, now)).toBe(false);
    expect(cardsReady(marker, null, now)).toBe(false);
    expect(cardsReady(marker, staleBeat, now)).toBe(false);
    expect(cardsReady({ completedAt: 'yesterday' }, freshBeat, now)).toBe(false);
  });

  it('reads lists from articles when the backfill is not marked complete', async () => {
    const db = dbStub({ pipelineState: state([freshBeat]) });
    expect(await listCollectionName(db as never)).toBe('articles');
  });

  it('reads lists from articles when the follower heartbeat is stale', async () => {
    const db = dbStub({ pipelineState: state([marker, staleBeat]) });
    expect(await listCollectionName(db as never)).toBe('articles');
  });

  it('reads lists from articles when the state read fails', async () => {
    const db = dbStub({ pipelineState: state(new Error('socket timeout')) });
    expect(await listCollectionName(db as never)).toBe('articles');
  });

  it('caches the answer, then checks again after the TTL', async () => {
    const pipelineState = collectionStub({ find: [[marker, freshBeat], []] });
    const db = dbStub({ pipelineState });
    expect(await listCollectionName(db as never)).toBe('articleCards');
    expect(await listCollectionName(db as never)).toBe('articleCards');
    expect(pipelineState.findCalls).toHaveLength(1);
    vi.setSystemTime(new Date(NOW.getTime() + CARDS_STATE_TTL_MS + 1));
    expect(await listCollectionName(db as never)).toBe('articles');
    expect(pipelineState.findCalls).toHaveLength(2);
  });

  it('reads the feed, newsbytes and saved lists from articleCards when ready', async () => {
    const articleCards = collectionStub({ find: [[articleDoc({ wordCount: 120 })]] });
    const articles = collectionStub({ find: [[articleDoc()]] });
    useDb({
      articles,
      articleCards,
      pipelineState: state([marker, freshBeat]),
      feedSources: collectionStub({ find: [[sourceDoc()]] }),
    });

    await getArticles({ limit: 5 });
    await getNewsByteArticles(4);

    expect(articleCards.findCalls).toHaveLength(2);
    expect(articles.findCalls).toHaveLength(0);
    // A card has no body fields, but the projection stays: it is what keeps a
    // body off the wire if one were ever written to a card.
    expect(articleCards.findCalls[0].projection).toEqual(LIST_PROJECTION);
  });

  it('keeps the single-article read on articles, which has the body', async () => {
    const articles = collectionStub({ findOne: [articleDoc({ articleBodyMarkdown: '# Lead' })] });
    const articleCards = collectionStub();
    useDb({
      articles,
      articleCards,
      pipelineState: state([marker, freshBeat]),
      feedSources: collectionStub({ findOne: [sourceDoc()] }),
    });

    const article = await getArticleBySlug('cyclone-warning');

    expect(article?.content_markdown).toBe('# Lead');
    expect(articleCards.findOne).not.toHaveBeenCalled();
  });
});
