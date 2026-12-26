import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  mockNames,
  mockIdentity,
  mockProfile,
  mockOrgMap,
  mockSources,
  mockGatewayEnabled,
  mockSummary,
  mockSummaryToProfile,
} = vi.hoisted(() => ({
  mockNames: vi.fn(),
  mockIdentity: vi.fn(),
  mockProfile: vi.fn(),
  mockOrgMap: vi.fn(),
  mockSources: vi.fn(),
  mockGatewayEnabled: vi.fn(),
  mockSummary: vi.fn(),
  mockSummaryToProfile: vi.fn(),
}));

vi.mock('@/lib/mongodb/authors', () => ({
  getBylineNames: mockNames,
  getBylineIdentity: mockIdentity,
  getAuthorProfile: mockProfile,
}));
vi.mock('@/lib/mongodb/organizations', () => ({ getPublisherOrganizationMap: mockOrgMap }));
vi.mock('@/lib/mongodb/sources', () => ({ getSources: mockSources }));
vi.mock('@/lib/nyuchi-api/client', () => ({ gatewayEnabled: mockGatewayEnabled }));
vi.mock('@/lib/nyuchi-api/bylines', () => ({
  getBylineSummary: mockSummary,
  summaryToProfile: mockSummaryToProfile,
}));
// The cache wrapper is Next's; these tests are about the routing rules around it.
vi.mock('next/cache', () => ({
  unstable_cache: (fn: (...a: unknown[]) => unknown) => fn,
}));

import { getAuthorPageAction, type AuthorPageResult } from '@/lib/actions/authors';

/** Narrow to the served page, failing loudly rather than reading through a union. */
function ok(result: AuthorPageResult): { page: NonNullable<Extract<AuthorPageResult, { status: 'ok' }>['page']> } {
  if (result.status !== 'ok') throw new Error(`expected a served page, got ${result.status}`);
  return { page: result.page };
}

const PERSON = {
  slug: 'abubakar-ibrahim',
  name: 'Abubakar Ibrahim',
  variants: ['Abubakar Ibrahim', 'abubakar ibrahim'],
  articles: 323,
  newsroomIds: ['org-joy', 'org-bd'],
  desk: false,
};

const DESK = {
  slug: 'staff-reporter',
  name: 'Staff Reporter',
  variants: ['Staff Reporter'],
  articles: 198,
  newsroomIds: ['org-herald', 'org-nation'],
  desk: true,
};

const EMPTY_PROFILE = {
  ok: true,
  total: 0,
  sources: [],
  newsrooms: [],
  countries: [],
  topics: [],
  categories: [],
  tags: [],
  articles: [],
  windowDays: 365,
};

/**
 * The rules that decide which URLs exist.
 *
 * Each one is a rule about what the page may CLAIM, not a routing preference:
 * a desk byline served unscoped asserts that one journalist filed 198 articles
 * across ten mastheads in four countries, and a person served at a second,
 * newsroom-prefixed URL shows a different article count on each of two pages
 * about the same journalist.
 */
describe('getAuthorPageAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGatewayEnabled.mockReturnValue(false);
    mockNames.mockResolvedValue({ ok: true, names: [...PERSON.variants, ...DESK.variants] });
    mockIdentity.mockImplementation(async (slug: string, variants: string[]) => ({
      ok: true,
      identity: variants.length ? [PERSON, DESK].find((b) => b.slug === slug) : undefined,
    }));
    mockProfile.mockResolvedValue(EMPTY_PROFILE);
    mockSources.mockResolvedValue([{ id: 'src-joy-news', name: 'Joy News' }]);
    mockOrgMap.mockResolvedValue(
      new Map([
        ['org-joy', { id: 'org-joy', name: 'Joy News', isVerified: false }],
        ['org-herald', { id: 'org-herald', name: 'The Herald', isVerified: true }],
        ['org-nation', { id: 'org-nation', name: 'Daily Nation', isVerified: false }],
      ])
    );
  });

  it('serves a person across the whole corpus', async () => {
    const { page } = ok(await getAuthorPageAction('abubakar-ibrahim'));
    expect(page.name).toBe('Abubakar Ibrahim');
    expect(page.desk).toBe(false);
    expect(page.newsroom).toBeUndefined();
    // Every spelling of the byline, and NO newsroom scope.
    expect(mockProfile).toHaveBeenCalledWith({
      variants: PERSON.variants,
      newsroomIds: undefined,
    });
  });

  it('scopes a desk byline to the newsroom named in the URL', async () => {
    const { page } = ok(await getAuthorPageAction('staff-reporter', 'the-herald'));
    expect(page.newsroom).toEqual({ id: 'org-herald', name: 'The Herald' });
    expect(mockProfile).toHaveBeenCalledWith({
      variants: DESK.variants,
      newsroomIds: ['org-herald'],
    });
  });

  it('refuses to serve a desk byline unscoped', async () => {
    await expect(getAuthorPageAction('staff-reporter')).resolves.toEqual({ status: 'not-found' });
    expect(mockProfile).not.toHaveBeenCalled();
  });

  it('refuses a newsroom the desk has never filed to', async () => {
    // Answering with the unscoped profile here is exactly the false attribution
    // the scoping exists to prevent, so this 404s instead.
    await expect(getAuthorPageAction('staff-reporter', 'the-guardian')).resolves.toEqual({ status: 'not-found' });
    expect(mockProfile).not.toHaveBeenCalled();
  });

  it('refuses to give a person a second, newsroom-prefixed address', async () => {
    await expect(getAuthorPageAction('abubakar-ibrahim', 'joy-news')).resolves.toEqual({ status: 'not-found' });
  });

  it('resolves the newsroom segment through the same fold as the link', async () => {
    // The byline link builds the segment with `authorSlug`; if this matched on
    // anything else, a masthead with an accent or an apostrophe would produce a
    // link that 404s and nothing would report it.
    mockOrgMap.mockResolvedValue(
      new Map([['org-herald', { id: 'org-herald', name: "L'Événement", isVerified: false }]])
    );

    const { page } = ok(await getAuthorPageAction('staff-reporter', 'l-evenement'));
    expect(page.newsroom?.name).toBe("L'Événement");
  });

  it('404s a byline the corpus does not carry', async () => {
    await expect(getAuthorPageAction('nobody-at-all')).resolves.toEqual({ status: 'not-found' });
  });

  it('looks up only the spellings that fold to the slug', async () => {
    await getAuthorPageAction('Abubakar-Ibrahim');
    expect(mockIdentity).toHaveBeenCalledWith('abubakar-ibrahim', PERSON.variants);
  });

  it('does NOT 404 when the names read failed — it reports unavailable', async () => {
    // ⚠️ This test used to assert the opposite, and it passed throughout the
    // outage it was written to prevent. A 404 is the platform stating that a
    // named journalist does not exist; we are only entitled to say that when we
    // read the bylines and they were not there. A failed read is `ok: false`,
    // and the caller owes the reader a 5xx, not a verdict.
    mockNames.mockResolvedValue({ ok: false, names: [] });
    await expect(getAuthorPageAction('abubakar-ibrahim')).resolves.toEqual({
      status: 'unavailable',
    });
  });

  it('does NOT 404 when the identity read failed either', async () => {
    mockIdentity.mockResolvedValue({ ok: false });
    await expect(getAuthorPageAction('abubakar-ibrahim')).resolves.toEqual({
      status: 'unavailable',
    });
  });

  it('404s a byline whose articles are all hidden or out of the window', async () => {
    // The name list is unfiltered, so a rejected article's byline is in it.
    mockIdentity.mockResolvedValue({ ok: true });
    await expect(getAuthorPageAction('abubakar-ibrahim')).resolves.toEqual({
      status: 'not-found',
    });
  });

  it('still 404s a byline missing from a name list that read fine', async () => {
    mockNames.mockResolvedValue({ ok: true, names: [] });
    await expect(getAuthorPageAction('abubakar-ibrahim')).resolves.toEqual({
      status: 'not-found',
    });
  });

  it('labels sources and newsrooms from their own records', async () => {
    mockProfile.mockResolvedValue({
      ...EMPTY_PROFILE,
      sources: [
        { key: 'src-joy-news', count: 313 },
        { key: 'src-unknown', count: 2 },
      ],
      newsrooms: [{ key: 'org-joy', count: 313 }],
    });

    const { page } = ok(await getAuthorPageAction('abubakar-ibrahim'));
    expect(page.sources[0].label).toBe('Joy News');
    // An id the catalogue cannot name falls back to the id rather than to a
    // blank row — a nameless source is unresolved, not nonexistent.
    expect(page.sources[1].label).toBe('src-unknown');
    expect(page.newsrooms[0].label).toBe('Joy News');
  });

  it('merges tag spellings and points each at its own timeline', async () => {
    mockProfile.mockResolvedValue({
      ...EMPTY_PROFILE,
      tags: [
        { key: 'Ghana', count: 35 },
        { key: 'ghana', count: 5 },
        { key: 'World Cup', count: 47 },
      ],
    });

    const { page } = ok(await getAuthorPageAction('abubakar-ibrahim'));
    // "Ghana" and "ghana" are one tag: 40 articles under the spelling readers
    // actually see, ranked on the merged count rather than on either half.
    expect(page.tags).toEqual([
      { key: 'world cup', label: 'World Cup', count: 47, href: '/topic/world-cup' },
      { key: 'ghana', label: 'Ghana', count: 40, href: '/topic/ghana' },
    ]);
  });

  it('addresses a tag the way the timeline reads it back', async () => {
    // `/topic/[slug]` turns the slug into a name with `slug.replace(/-/g, ' ')`.
    // Folding diacritics here — as the byline slug does — would address
    // `/topic/cote-d-ivoire`, which matches nothing and renders as a story with
    // no coverage rather than as a broken link.
    mockProfile.mockResolvedValue({
      ...EMPTY_PROFILE,
      tags: [{ key: "Côte d'Ivoire", count: 9 }],
    });

    const { page } = ok(await getAuthorPageAction('abubakar-ibrahim'));
    expect(decodeURIComponent(page.tags[0].href)).toBe("/topic/côte-d'ivoire");
  });
});

/** A stored summary as the Servers API answers it (nyuchi/nyuchi-servers-api#342). */
function summary(over: Record<string, unknown> = {}) {
  return {
    key: 'abubakar-ibrahim',
    kind: 'person',
    slug: 'abubakar-ibrahim',
    newsroomId: null,
    variants: ['Abubakar Ibrahim', 'abubakar ibrahim'],
    journalistIds: [],
    total: 323,
    firstPublished: '2026-01-02T00:00:00.000Z',
    lastPublished: '2026-12-24T00:00:00.000Z',
    sources: [{ key: 'src-joy-news', count: 313 }],
    newsrooms: [{ key: 'org-joy', count: 313 }],
    countries: [],
    topics: [],
    categories: [],
    tags: [],
    recentArticleIds: ['a1'],
    windowDays: 365,
    computedAt: '2026-12-25T00:00:00.000Z',
    ...over,
  };
}

/**
 * With the Servers API configured, a page is the byline's stored summary: one
 * point read, never the whole-year count. The URL rules are the same.
 */
describe('getAuthorPageAction with stored summaries', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGatewayEnabled.mockReturnValue(true);
    mockSources.mockResolvedValue([{ id: 'src-joy-news', name: 'Joy News' }]);
    mockOrgMap.mockResolvedValue(
      new Map([
        ['org-joy', { id: 'org-joy', name: 'Joy News', isVerified: false }],
        ['org-herald', { id: 'org-herald', name: 'The Herald', isVerified: true }],
      ])
    );
    mockSummaryToProfile.mockImplementation(async (s: { total: number; sources: unknown[]; newsrooms: unknown[] }) => ({
      ...EMPTY_PROFILE,
      total: s.total,
      sources: s.sources,
      newsrooms: s.newsrooms,
    }));
  });

  it('serves a person from the summary and counts nothing', async () => {
    mockSummary.mockResolvedValue({ status: 'ok', summary: summary() });
    const { page } = ok(await getAuthorPageAction('Abubakar-Ibrahim'));
    expect(mockSummary).toHaveBeenCalledWith('abubakar-ibrahim');
    expect(page.name).toBe('Abubakar Ibrahim');
    expect(page.desk).toBe(false);
    expect(page.profile.total).toBe(323);
    expect(page.sources[0].label).toBe('Joy News');
    expect(mockNames).not.toHaveBeenCalled();
    expect(mockIdentity).not.toHaveBeenCalled();
    expect(mockProfile).not.toHaveBeenCalled();
  });

  it('asks for a desk scoped to the masthead named in the URL', async () => {
    mockSummary.mockImplementation(async (_slug: string, newsroomId?: string) =>
      newsroomId === 'org-herald'
        ? {
            status: 'ok',
            summary: summary({
              key: 'org-herald/staff-reporter',
              kind: 'desk',
              slug: 'staff-reporter',
              newsroomId: 'org-herald',
              variants: ['Staff Reporter'],
            }),
          }
        : { status: 'not-summarised' }
    );
    const { page } = ok(await getAuthorPageAction('staff-reporter', 'the-herald'));
    expect(mockSummary).toHaveBeenCalledWith('staff-reporter', 'org-herald');
    expect(page.desk).toBe(true);
    expect(page.newsroom).toEqual({ id: 'org-herald', name: 'The Herald' });
    expect(mockProfile).not.toHaveBeenCalled();
  });

  it('never serves a desk summary at a person\'s address', async () => {
    mockSummary.mockResolvedValue({ status: 'ok', summary: summary({ kind: 'desk' }) });
    await expect(getAuthorPageAction('staff-reporter')).resolves.toEqual({ status: 'not-found' });
  });

  it('404s a summary with nothing in the window', async () => {
    mockSummary.mockResolvedValue({ status: 'ok', summary: summary({ total: 0, variants: [] }) });
    await expect(getAuthorPageAction('abubakar-ibrahim')).resolves.toEqual({ status: 'not-found' });
    expect(mockProfile).not.toHaveBeenCalled();
  });

  it('counts the articles as before while a byline has no summary yet', async () => {
    mockSummary.mockResolvedValue({ status: 'not-summarised' });
    mockNames.mockResolvedValue({ ok: true, names: PERSON.variants });
    mockIdentity.mockResolvedValue({ ok: true, identity: PERSON });
    mockProfile.mockResolvedValue(EMPTY_PROFILE);
    const { page } = ok(await getAuthorPageAction('abubakar-ibrahim'));
    expect(page.name).toBe('Abubakar Ibrahim');
    expect(mockProfile).toHaveBeenCalledTimes(1);
  });

  it('reports unavailable, and does not count, when the API fails', async () => {
    // Falling back to the count when the API is struggling would move the load
    // onto MongoDB at the worst moment.
    mockSummary.mockRejectedValue(new Error('GET /v1/news/bylines/abubakar-ibrahim answered 503'));
    await expect(getAuthorPageAction('abubakar-ibrahim')).resolves.toEqual({ status: 'unavailable' });
    expect(mockProfile).not.toHaveBeenCalled();
    expect(mockIdentity).not.toHaveBeenCalled();
  });
});
