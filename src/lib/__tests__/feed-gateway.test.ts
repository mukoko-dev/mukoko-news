/**
 * The feed through the Servers API's `/v1/news/feed`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const mockFetch = vi.fn()
const getArticles = vi.fn()

function configure() {
  vi.stubEnv('SERVERS_API_KEY', 'nyk_news.nys_secret')
}

const DOC = {
  _id: 'a1',
  headline: 'Feed story',
  feedSourceId: 'src-herald',
  datePublished: '2026-12-17T09:00:00.000Z',
  createdAt: '2026-12-17T09:00:00.000Z',
  updatedAt: '2026-12-17T09:00:00.000Z',
}

const PAGE = {
  count: 1,
  data: [DOC],
  sources: [{ _id: 'src-herald', name: 'The Herald' }],
  nextCursor: '1797500000000_a1',
  hasMore: true,
  cached: false,
}

beforeEach(() => {
  vi.resetModules()
  vi.stubGlobal('fetch', mockFetch)
  vi.stubEnv('SERVERS_API_URL', '')
  vi.stubEnv('SERVERS_API_KEY', '')
  vi.stubEnv('NEWS_DATA_SOURCE', '')
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.doMock('next/cache', () => ({ unstable_cache: (fn: (...a: unknown[]) => unknown) => fn }))
  vi.doMock('next/headers', () => ({ cookies: vi.fn() }))
  vi.doMock('@/lib/mongodb/articles', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/mongodb/articles')>()),
    getArticles,
  }))
  getArticles.mockResolvedValue({ articles: [], total: null, nextCursor: null, hasMore: false })
})

afterEach(() => {
  vi.doUnmock('next/cache')
  vi.doUnmock('next/headers')
  vi.doUnmock('@/lib/mongodb/articles')
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

async function action() {
  return (await import('@/lib/actions/feed')).getArticlesAction
}

describe('getArticlesAction through the Servers API', () => {
  it('reads /v1/news/feed with the app key alone and returns the API cursor', async () => {
    configure()
    mockFetch.mockResolvedValueOnce(Response.json(PAGE))
    const page = await (await action())({ limit: 20, categories: ['Sport', 'sport', 'health'], countries: ['zw'] })
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe(
      'https://api.nyuchiservers.com/v1/news/feed?limit=20&category=sport&category=health&country=ZW'
    )
    expect(init.headers['x-nyuchi-internal-key']).toBe('nyk_news.nys_secret')
    expect(init.headers.Authorization).toBeUndefined()
    expect(page.articles.map((a) => a.id)).toEqual(['a1'])
    expect(page.nextCursor).toBe('1797500000000_a1')
    expect(page.hasMore).toBe(true)
    expect(page.total).toBeNull()
    expect(getArticles).not.toHaveBeenCalled()
  })

  it('sends the cursor back unchanged', async () => {
    configure()
    mockFetch.mockResolvedValueOnce(Response.json({ ...PAGE, nextCursor: null, hasMore: false }))
    const page = await (await action())({ limit: 20, cursor: '1797500000000_a1' })
    expect(mockFetch.mock.calls[0][0]).toBe(
      'https://api.nyuchiservers.com/v1/news/feed?limit=20&cursor=1797500000000_a1'
    )
    expect(page.hasMore).toBe(false)
  })

  it('a failed API call is an empty page, never a direct read against Atlas', async () => {
    configure()
    mockFetch.mockResolvedValueOnce(new Response('{}', { status: 503 }))
    const page = await (await action())({ limit: 20 })
    expect(page.articles).toEqual([])
    expect(getArticles).not.toHaveBeenCalled()
  })

  it('popular reads the ranked pool at the API, paged by page number', async () => {
    configure()
    mockFetch.mockResolvedValueOnce(Response.json({ ...PAGE, nextCursor: null, hasMore: true, total: 200 }))
    const page = await (await action())({ limit: 5, sort: 'popular', page: 2 })
    expect(mockFetch.mock.calls[0][0]).toBe('https://api.nyuchiservers.com/v1/news/feed?limit=5&sort=popular&page=2')
    expect(page.total).toBe(200)
    expect(page.nextCursor).toBeNull()
    expect(page.hasMore).toBe(true)
    expect(getArticles).not.toHaveBeenCalled()
  })

  it('a numbered page of the latest feed is an empty last page, not a skip', async () => {
    configure()
    const page = await (await action())({ limit: 20, page: 3 })
    expect(page.articles).toEqual([])
    expect(page.hasMore).toBe(false)
    expect(mockFetch).not.toHaveBeenCalled()
    expect(getArticles).not.toHaveBeenCalled()
  })

  it('without the key nothing changes: the direct read runs', async () => {
    await (await action())({ limit: 20 })
    expect(mockFetch).not.toHaveBeenCalled()
    expect(getArticles).toHaveBeenCalledOnce()
  })
})
