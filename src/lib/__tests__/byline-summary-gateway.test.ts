/**
 * A byline's stored summary, read from the Servers API.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const mockFetch = vi.fn()
const getArticlesByIds = vi.fn()

const SUMMARY = {
  key: 'org-herald/staff-reporter',
  kind: 'desk',
  slug: 'staff-reporter',
  newsroomId: 'org-herald',
  variants: ['Staff Reporter'],
  journalistIds: [],
  total: 2,
  firstPublished: '2026-12-01T00:00:00.000Z',
  lastPublished: '2026-12-20T00:00:00.000Z',
  sources: [{ key: 'src-herald', count: 2 }],
  newsrooms: [{ key: 'org-herald', count: 2 }],
  countries: [{ key: 'ZW', count: 2 }],
  topics: [],
  categories: [],
  tags: [{ key: 'Harare', count: 1 }],
  recentArticleIds: ['a2', 'a1'],
  windowDays: 365,
  computedAt: '2026-12-25T00:00:00.000Z',
}

beforeEach(() => {
  vi.resetModules()
  vi.stubGlobal('fetch', mockFetch)
  vi.stubEnv('SERVERS_API_URL', 'https://api.nyuchiservers.com')
  vi.stubEnv('SERVERS_API_KEY', 'nyk_news.nys_secret')
  vi.stubEnv('NEWS_DATA_SOURCE', '')
  vi.doMock('@/lib/mongodb/articles', () => ({ getArticlesByIds }))
})

afterEach(() => {
  vi.doUnmock('@/lib/mongodb/articles')
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

async function load() {
  return import('@/lib/nyuchi-api/bylines')
}

describe('getBylineSummary', () => {
  it('reads a desk by slug and newsroom, cached and tagged', async () => {
    mockFetch.mockResolvedValueOnce(Response.json({ data: SUMMARY, meta: {} }))
    const { getBylineSummary } = await load()
    const result = await getBylineSummary('staff-reporter', 'org-herald')
    expect(result).toEqual({ status: 'ok', summary: SUMMARY })
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('https://api.nyuchiservers.com/v1/news/bylines/staff-reporter?newsroomId=org-herald')
    expect(init.headers['x-nyuchi-internal-key']).toBe('nyk_news.nys_secret')
    expect(init.next).toEqual({ revalidate: 900, tags: ['authors'] })
  })

  it('sends no newsroom for a person', async () => {
    mockFetch.mockResolvedValueOnce(Response.json({ data: { ...SUMMARY, kind: 'person' }, meta: {} }))
    const { getBylineSummary } = await load()
    await getBylineSummary('jose-silva')
    expect(mockFetch.mock.calls[0][0]).toBe('https://api.nyuchiservers.com/v1/news/bylines/jose-silva')
  })

  it('reads a 404 as not summarised yet, not as no such byline', async () => {
    mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ code: 'not_summarised' }), { status: 404 }))
    const { getBylineSummary } = await load()
    await expect(getBylineSummary('jose-silva')).resolves.toEqual({ status: 'not-summarised' })
  })

  it('throws on a 503, so a failure is never an empty answer', async () => {
    mockFetch.mockResolvedValueOnce(new Response('{}', { status: 503 }))
    const { getBylineSummary } = await load()
    await expect(getBylineSummary('jose-silva')).rejects.toMatchObject({ status: 503 })
  })
})

describe('summaryToProfile', () => {
  it('keeps every figure and fetches only the newest cards, in order', async () => {
    getArticlesByIds.mockResolvedValueOnce([{ id: 'a2' }, { id: 'a1' }])
    const { summaryToProfile } = await load()
    const profile = await summaryToProfile(SUMMARY as never)
    expect(getArticlesByIds).toHaveBeenCalledWith(['a2', 'a1'])
    expect(profile).toMatchObject({
      ok: true,
      total: 2,
      firstPublished: '2026-12-01T00:00:00.000Z',
      lastPublished: '2026-12-20T00:00:00.000Z',
      sources: [{ key: 'src-herald', count: 2 }],
      countries: [{ key: 'ZW', count: 2 }],
      tags: [{ key: 'Harare', count: 1 }],
      windowDays: 365,
    })
    expect(profile.articles).toHaveLength(2)
  })

  it('leaves the dates out when nothing is in the window', async () => {
    getArticlesByIds.mockResolvedValueOnce([])
    const { summaryToProfile } = await load()
    const profile = await summaryToProfile({
      ...SUMMARY,
      total: 0,
      firstPublished: null,
      lastPublished: null,
      recentArticleIds: [],
    } as never)
    expect(profile.firstPublished).toBeUndefined()
    expect(profile.lastPublished).toBeUndefined()
  })
})
