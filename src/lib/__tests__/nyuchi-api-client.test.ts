/**
 * The Nyuchi API client and its switch.
 *
 * What must hold, because each one failing is silent:
 *   - with the gateway unconfigured, NOTHING changes: no request is made and the
 *     direct read runs (merging the migration before its infrastructure exists
 *     must be a no-op);
 *   - `NEWS_DATA_SOURCE=mongo` forces the direct path even when configured;
 *   - a gateway failure (503, timeout, a body with no envelope) NEVER runs the
 *     direct MongoDB read: it returns the caller's degraded value or rethrows,
 *     so an API outage cannot become an Atlas stampede;
 *   - the internal key travels in headers and never in the URL;
 *   - credentialed reads are `no-store`; public ones carry `next.revalidate`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const mockFetch = vi.fn()

function configure() {
  vi.stubEnv('SERVERS_API_URL', 'https://api.nyuchiservers.com/')
  vi.stubEnv('SERVERS_API_KEY', 'nyk_news.nys_secret')
}

async function load() {
  return import('../nyuchi-api/client')
}

beforeEach(() => {
  vi.resetModules()
  vi.stubGlobal('fetch', mockFetch)
  vi.stubEnv('SERVERS_API_URL', '')
  vi.stubEnv('SERVERS_API_KEY', '')
  vi.stubEnv('NEWS_DATA_SOURCE', '')
  vi.stubEnv('NEWS_GATEWAY_URL', '')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

describe('the switch', () => {
  it('defaults to the gateway, but only takes it when configured', async () => {
    const { dataSource, gatewayEnabled } = await load()
    expect(dataSource()).toBe('gateway')
    expect(gatewayEnabled()).toBe(false)
    configure()
    expect(gatewayEnabled()).toBe(true)
  })

  it('NEWS_DATA_SOURCE=mongo forces the direct path even when configured', async () => {
    configure()
    vi.stubEnv('NEWS_DATA_SOURCE', 'MONGO')
    const { gatewayEnabled, viaGateway } = await load()
    expect(gatewayEnabled()).toBe(false)
    const api = vi.fn()
    expect(await viaGateway('t', api, async () => 'direct')).toBe('direct')
    expect(api).not.toHaveBeenCalled()
  })

  it('unconfigured: the direct read runs and no request is made', async () => {
    const { viaGateway } = await load()
    const api = vi.fn()
    expect(await viaGateway('t', api, async () => 'direct')).toBe('direct')
    expect(api).not.toHaveBeenCalled()
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('a gateway failure never runs the direct read: it rethrows and says so', async () => {
    configure()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { viaGateway, GatewayError } = await load()
    const direct = vi.fn(async () => 'direct')
    await expect(
      viaGateway(
        'analytics.corpus',
        async () => {
          throw new GatewayError('down', 503)
        },
        direct
      )
    ).rejects.toThrow('down')
    expect(direct).not.toHaveBeenCalled()
    expect(warn.mock.calls[0][0]).toBe('[gateway-unavailable] analytics.corpus (503):')
  })

  it('a gateway failure returns the caller’s degraded value when it gives one', async () => {
    configure()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { viaGateway, GatewayError } = await load()
    const direct = vi.fn(async () => 'direct')
    const result = await viaGateway(
      't',
      async () => {
        throw new GatewayError('down', 503)
      },
      direct,
      () => 'degraded'
    )
    expect(result).toBe('degraded')
    expect(direct).not.toHaveBeenCalled()
  })
})

describe('gatewayGet', () => {
  it('sends the key in headers, repeats array params, and drops empties', async () => {
    configure()
    mockFetch.mockResolvedValueOnce(Response.json({ data: { ok: 1 }, meta: { engine: 'doris' } }))
    const { gatewayGet } = await load()
    const body = await gatewayGet(
      '/v1/news/analytics/corpus',
      { q: 'fuel', country: ['ZW', 'NG'], category: [], to: undefined, minQuality: 0.5 },
      { revalidate: 60, tags: ['x'] }
    )
    expect(body.data).toEqual({ ok: 1 })
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('https://api.nyuchiservers.com/v1/news/analytics/corpus?q=fuel&country=ZW&country=NG&minQuality=0.5')
    expect(url).not.toContain('nys_secret')
    expect(init.headers['x-nyuchi-internal-key']).toBe('nyk_news.nys_secret')
    expect(init.headers['X-Client-Id']).toBeUndefined()
    expect(init.next).toEqual({ revalidate: 60, tags: ['x'] })
    expect(init.cache).toBeUndefined()
  })

  it('a credentialed read is no-store', async () => {
    configure()
    mockFetch.mockResolvedValueOnce(Response.json({ data: {}, meta: {} }))
    const { gatewayGet } = await load()
    await gatewayGet('/v1/x', {}, { revalidate: 0 })
    expect(mockFetch.mock.calls[0][1].cache).toBe('no-store')
    expect(mockFetch.mock.calls[0][1].next).toBeUndefined()
  })

  it('a 503 is an error carrying its status, never a value', async () => {
    configure()
    mockFetch.mockResolvedValueOnce(new Response('{"detail":"down"}', { status: 503 }))
    const { gatewayGet, GatewayError } = await load()
    const err = await gatewayGet('/v1/x', {}, { revalidate: 0 }).catch((e) => e)
    expect(err).toBeInstanceOf(GatewayError)
    expect(err.status).toBe(503)
  })

  it('a body without a data envelope is an error', async () => {
    configure()
    mockFetch.mockResolvedValueOnce(Response.json({ total: 0 }))
    const { gatewayGet, GatewayError } = await load()
    await expect(gatewayGet('/v1/x', {}, { revalidate: 0 })).rejects.toBeInstanceOf(GatewayError)
  })

  it('a network failure or timeout is an error', async () => {
    configure()
    mockFetch.mockRejectedValueOnce(new DOMException('timed out', 'TimeoutError'))
    const { gatewayGet, GatewayError } = await load()
    await expect(gatewayGet('/v1/x', {}, { revalidate: 0 })).rejects.toBeInstanceOf(GatewayError)
  })
})

describe('through the news gateway', () => {
  const sent = () => {
    const [url, init] = mockFetch.mock.calls[0]
    return { url, init, headers: new Headers(init.headers) }
  }
  beforeEach(() => {
    mockFetch.mockImplementation(async () => Response.json({ data: [], meta: {} }))
  })

  it('is not switched on by the gateway address the app already has', async () => {
    vi.stubEnv('GATEWAY_API_URL', 'https://news.mukoko.dev')
    const { gatewayEnabled } = await load()
    expect(gatewayEnabled()).toBe(false)
  })

  it('needs no key, and sends none even when there is one', async () => {
    configure()
    vi.stubEnv('NEWS_GATEWAY_URL', 'https://news.mukoko.dev/')
    const { gatewayEnabled, gatewayGet } = await load()
    expect(gatewayEnabled()).toBe(true)
    await gatewayGet('/v1/news/feed', { limit: 5 }, { revalidate: 30 })
    expect(sent().url).toBe('https://news.mukoko.dev/v1/news/feed?limit=5')
    expect(sent().headers.has('x-nyuchi-internal-key')).toBe(false)
    expect(sent().headers.has('authorization')).toBe(false)
    expect(sent().init.next).toMatchObject({ revalidate: 30 })
  })

  it('mongo still wins', async () => {
    vi.stubEnv('NEWS_GATEWAY_URL', 'https://news.mukoko.dev')
    vi.stubEnv('NEWS_DATA_SOURCE', 'mongo')
    expect((await load()).gatewayEnabled()).toBe(false)
  })

  it('sends a reader’s sign-in when a read needs it, and never caches that answer', async () => {
    vi.stubEnv('NEWS_GATEWAY_URL', 'https://news.mukoko.dev')
    const { gatewayGet } = await load()
    await gatewayGet('/v1/news/x', {}, { revalidate: 60, accessToken: 'reader' })
    expect(sent().headers.get('authorization')).toBe('Bearer reader')
    expect(sent().init.cache).toBe('no-store')
    expect(sent().init.next).toBeUndefined()
  })

  it('never sends a reader’s sign-in to the Servers API', async () => {
    configure()
    const { gatewayGet } = await load()
    await gatewayGet('/v1/news/x', {}, { revalidate: 0, accessToken: 'reader' })
    expect(sent().headers.has('authorization')).toBe(false)
    expect(sent().headers.get('x-nyuchi-internal-key')).toBe('nyk_news.nys_secret')
  })
})
