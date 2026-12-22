import { describe, it, expect, vi, beforeEach } from 'vitest';

import { collectionStub, dbStub, type CollectionStub } from './helpers/mongo';

const { mockGetDb, mockGetArticlesByIds } = vi.hoisted(() => ({
  mockGetDb: vi.fn(),
  mockGetArticlesByIds: vi.fn(async () => []),
}));

vi.mock('@/lib/mongodb/client', () => ({
  getDb: mockGetDb,
  QUERY_MAX_TIME_MS: 5000,
}));
vi.mock('@/lib/mongodb/articles', () => ({ getArticlesByIds: mockGetArticlesByIds }));

import {
  AUTHOR_WINDOW_DAYS,
  getAuthorProfile,
  getBylineIdentity,
  getBylineNames,
} from '@/lib/mongodb/authors';

/**
 * Mocked at the driver seam so these assert on the PIPELINE that was issued.
 *
 * That matters more here than usual: the shape of each pipeline decides whether
 * MongoDB reads one key per byline or one per article, and none of it shows up
 * in the returned value.
 */
describe('getBylineNames', () => {
  let articles: CollectionStub;

  function stub(rows: unknown[] | Error) {
    articles = collectionStub({ aggregate: [rows] });
    mockGetDb.mockResolvedValue(dbStub({ articles }));
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('puts nothing in front of the group, so its cost does not grow with the corpus', async () => {
    // THE regression (2026-12-22): a `$match` here, on anything but the name,
    // makes MongoDB walk one index key per article instead of one per byline.
    // At 824,297 articles that never finished, and author pages answered 500.
    stub([]);
    await getBylineNames();
    expect(articles.aggregateCalls).toHaveLength(1);
    expect(articles.aggregateCalls[0].pipeline[0]).toEqual({ $group: { _id: '$author.name' } });
  });

  it('bounds the read, and keeps it off the primary', async () => {
    stub([]);
    await getBylineNames();
    expect(articles.aggregateCalls[0].options).toMatchObject({
      maxTimeMS: 5000,
      readPreference: 'secondaryPreferred',
    });
  });

  it('returns names exactly as stored, dropping what is not a name', async () => {
    // Untrimmed on purpose: these are matched against the stored value.
    stub([{ _id: ' Mary Moyo' }, { _id: null }, { _id: '  ' }, { _id: 'Tom Hunt' }]);
    await expect(getBylineNames()).resolves.toEqual({ ok: true, names: [' Mary Moyo', 'Tom Hunt'] });
  });

  it('reports ok:false when the cluster cannot be reached, never a bare empty list', async () => {
    mockGetDb.mockRejectedValue(new Error('mongo down'));
    await expect(getBylineNames()).resolves.toEqual({ ok: false, names: [] });
  });

  it('reports ok:false when the aggregation itself times out', async () => {
    stub(new Error('operation exceeded time limit'));
    await expect(getBylineNames()).resolves.toEqual({ ok: false, names: [] });
  });
});

describe('getBylineIdentity', () => {
  let articles: CollectionStub;

  function stub(...results: Array<unknown[] | Error>) {
    articles = collectionStub({ aggregate: results });
    mockGetDb.mockResolvedValue(dbStub({ articles }));
  }

  function match() {
    return (articles.aggregateCalls[0].pipeline[0] as { $match: Record<string, unknown> }).$match;
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('counts only the spellings it was given', async () => {
    stub([]);
    await getBylineIdentity('mary-moyo', ['Mary Moyo', 'MARY MOYO']);
    expect(match()['author.name']).toEqual({ $in: ['Mary Moyo', 'MARY MOYO'] });
  });

  it('asks nothing of the database for a slug no name folds to', async () => {
    stub([]);
    await expect(getBylineIdentity('nobody', [])).resolves.toEqual({ ok: true });
    expect(articles.aggregateCalls).toHaveLength(0);
  });

  it('names its covering index, so the planner does not race the others', async () => {
    stub([]);
    await getBylineIdentity('mary-moyo', ['Mary Moyo']);
    expect(articles.aggregateCalls[0].options).toMatchObject({
      hint: 'authorName_1_datePublished_-1_covering',
    });
  });

  it('reads unhinted rather than failing when that index has been dropped', async () => {
    stub(new Error('hint provided does not correspond to an existing index'), []);
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const result = await getBylineIdentity('mary-moyo', ['Mary Moyo']);

    expect(result.ok).toBe(true);
    expect(articles.aggregateCalls).toHaveLength(2);
    expect((articles.aggregateCalls[1].options as { hint?: string }).hint).toBeUndefined();
  });

  it('windows the read on the documented number of days', async () => {
    stub([]);
    const before = Date.now();
    await getBylineIdentity('mary-moyo', ['Mary Moyo']);

    const since = (match().datePublished as { $gte: Date }).$gte;
    expect((before - since.getTime()) / 86_400_000).toBeCloseTo(AUTHOR_WINDOW_DAYS, 1);
  });

  it('excludes rejected and removed articles', async () => {
    stub([]);
    await getBylineIdentity('mary-moyo', ['Mary Moyo']);
    expect(match().status).toEqual({ $ne: 'rejected' });
    expect(match().moderationStatus).toEqual({ $ne: 'removed' });
  });

  it('folds spellings of one byline onto one identity', async () => {
    stub([
      { _id: 'Abubakar Ibrahim', articles: 300, newsroomIds: ['org-joy'] },
      { _id: ' abubakar ibrahim', articles: 23, newsroomIds: ['org-bd', 'org-joy', null] },
    ]);

    const { identity } = await getBylineIdentity('abubakar-ibrahim', ['Abubakar Ibrahim', ' abubakar ibrahim']);
    expect(identity).toEqual({
      slug: 'abubakar-ibrahim',
      // The most-published spelling: the rows arrive count-descending.
      name: 'Abubakar Ibrahim',
      // As stored, stray space included, or the profile read would miss it.
      variants: ['Abubakar Ibrahim', ' abubakar ibrahim'],
      articles: 323,
      // Each newsroom once, and the unresolved one dropped rather than counted
      // as a newsroom called "null".
      newsroomIds: ['org-joy', 'org-bd'],
      desk: false,
    });
  });

  it('marks a desk byline as a desk', async () => {
    stub([{ _id: 'Staff Reporter', articles: 198, newsroomIds: ['a', 'b'] }]);
    const { identity } = await getBylineIdentity('staff-reporter', ['Staff Reporter']);
    expect(identity?.desk).toBe(true);
  });

  it('finds nobody when no visible article carries the byline', async () => {
    stub([]);
    await expect(getBylineIdentity('mary-moyo', ['Mary Moyo'])).resolves.toEqual({ ok: true });
  });

  it('reports ok:false when the read fails, which is not "nobody"', async () => {
    stub(new Error('operation exceeded time limit'));
    await expect(getBylineIdentity('mary-moyo', ['Mary Moyo'])).resolves.toEqual({ ok: false });
  });
});

describe('getAuthorProfile', () => {
  let articles: CollectionStub;

  function stub(rows: unknown[]) {
    articles = collectionStub({ aggregate: [rows] });
    mockGetDb.mockResolvedValue(dbStub({ articles }));
  }

  const FACETS = [
    {
      totals: [{ total: 323, first: new Date('2026-06-20'), last: new Date('2026-09-08') }],
      sources: [{ _id: 'src-joy-news', count: 313 }],
      newsrooms: [{ _id: 'org-joy', count: 313 }],
      countries: [{ _id: 'GH', count: 313 }],
      topics: [],
      categories: [{ _id: 'international', count: 152 }],
      tags: [{ _id: 'World Cup', count: 47 }],
      recent: [{ _id: 'a1' }, { _id: 'a2' }],
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetArticlesByIds.mockResolvedValue([]);
  });

  it('answers every panel from ONE pass over the corpus', async () => {
    // The `$match` has no index behind it, so it is the entire cost. Seven
    // queries would be seven scans for one page.
    stub(FACETS);
    await getAuthorProfile({ variants: ['Abubakar Ibrahim'] });
    expect(articles.aggregateCalls).toHaveLength(1);
  });

  it('matches the byline by equality, never by regex', async () => {
    // An equality match can be served by an index if one is ever added to
    // `author.name`; a regex can not. Given the collection is 1.5 GB, that is
    // the difference between a page that can be made fast and one that cannot.
    stub(FACETS);
    await getAuthorProfile({ variants: ['Abubakar Ibrahim', 'abubakar ibrahim'] });

    const { $match } = articles.aggregateCalls[0].pipeline[0] as {
      $match: Record<string, unknown>;
    };
    expect($match['author.name']).toEqual({
      $in: ['Abubakar Ibrahim', 'abubakar ibrahim'],
    });
    expect(JSON.stringify($match)).not.toContain('$regex');
  });

  it('scopes to the given newsrooms — this is what makes a desk page truthful', async () => {
    // "Staff Reporter" is 198 articles across ten mastheads in four countries.
    // Without this clause the desk page asserts one journalist wrote them all.
    stub(FACETS);
    await getAuthorProfile({ variants: ['Staff Reporter'], newsroomIds: ['org-herald'] });

    const { $match } = articles.aggregateCalls[0].pipeline[0] as {
      $match: Record<string, unknown>;
    };
    expect($match.mediaOrganizationId).toEqual({ $in: ['org-herald'] });
  });

  it('does not scope a byline that was not given a newsroom', async () => {
    stub(FACETS);
    await getAuthorProfile({ variants: ['Abubakar Ibrahim'] });
    const { $match } = articles.aggregateCalls[0].pipeline[0] as {
      $match: Record<string, unknown>;
    };
    expect($match.mediaOrganizationId).toBeUndefined();
  });

  it('reads tags stored as slugs AND as objects', async () => {
    // The corpus holds both: current enrichment writes plain slugs, older
    // articles carry `{slug, name}`. Reading one shape reports a long-serving
    // byline as covering nothing.
    stub(FACETS);
    await getAuthorProfile({ variants: ['x'] });

    const facet = (
      articles.aggregateCalls[0].pipeline[1] as { $facet: Record<string, unknown[]> }
    ).$facet;
    expect(JSON.stringify(facet.tags)).toContain('$engagement.tags.slug');
    expect(JSON.stringify(facet.tags)).toContain('$cond');
  });

  it('carries the totals, breakdowns and hydrated articles through', async () => {
    stub(FACETS);
    mockGetArticlesByIds.mockResolvedValue([{ id: 'a1' }, { id: 'a2' }] as never);

    const profile = await getAuthorProfile({ variants: ['Abubakar Ibrahim'] });
    expect(profile.total).toBe(323);
    expect(profile.firstPublished).toBe('2026-06-20T00:00:00.000Z');
    expect(profile.sources).toEqual([{ key: 'src-joy-news', count: 313 }]);
    expect(profile.categories).toEqual([{ key: 'international', count: 152 }]);
    expect(profile.tags).toEqual([{ key: 'World Cup', count: 47 }]);
    expect(profile.articles).toHaveLength(2);
    // Hydrated in the ranked order the facet returned, not re-sorted by Mongo.
    expect(mockGetArticlesByIds).toHaveBeenCalledWith(['a1', 'a2']);
  });

  it('does not query at all for an empty byline', async () => {
    stub(FACETS);
    const profile = await getAuthorProfile({ variants: ['', '   '] });
    expect(articles.aggregateCalls).toHaveLength(0);
    expect(profile.total).toBe(0);
  });

  it('marks a profile the match genuinely found nothing for as ok', async () => {
    // A desk scoped to a newsroom it has stopped filing to. Zero is the answer,
    // and the page is entitled to say so.
    stub([{ totals: [], sources: [], newsrooms: [], countries: [], topics: [], categories: [], tags: [], recent: [] }]);
    const profile = await getAuthorProfile({ variants: ['Staff Reporter'] });
    expect(profile.ok).toBe(true);
    expect(profile.total).toBe(0);
  });

  it('reports ok:false when the read fails, so zero is never published as a count', async () => {
    mockGetDb.mockRejectedValue(new Error('mongo down'));
    const profile = await getAuthorProfile({ variants: ['Abubakar Ibrahim'] });
    expect(profile.ok).toBe(false);
    expect(profile.total).toBe(0);
    expect(profile.articles).toEqual([]);
  });
});
