/**
 * The Nyuchi Servers API (`api.nyuchiservers.com`): the one read path this app
 * is moving to.
 *
 * WHY
 * ---
 * On 2026-10-02 this app's direct MongoDB reads saturated the Atlas cluster
 * that ingestion writes to, and on 2026-12-17 MongoDB warned again that the
 * Nyuchi Platform cluster was overwhelmed, with this app's feed, topic and
 * author reads at the top of the slow log. Internal apps read the data through
 * the Servers API (nyuchi/nyuchi-servers-api, on Cloudflare), which keeps the
 * queries index-aware and the answers cached in one place. The public Nyuchi
 * API is not built for internal use, so this client no longer calls it.
 *
 * The paths are the same `/v1/news/...` contracts the Nyuchi API served; the
 * Servers API's news namespaces are a port of them.
 *
 * THROUGH THE NEWS GATEWAY, WITH NO KEY HERE
 * -----------------------------------------
 * `NEWS_GATEWAY_URL` sends every read to the news gateway instead, whose Workers
 * hold the key (mukoko-news-gateway, `workers/README.md`). The paths and the
 * answers are the same, and this app then needs no key and sends none. It wins
 * over `SERVERS_API_KEY`. It is off until it is set, and it is a setting of its
 * own because `GATEWAY_API_URL` is already set and must not switch reads on.
 *
 * THE SWITCH, AND WHY MERGING THIS CHANGES NOTHING ON ITS OWN
 * ----------------------------------------------------------
 * `NEWS_DATA_SOURCE` picks the path: `gateway` (the default) or `mongo`. The
 * gateway path is taken only when it is CONFIGURED: `NEWS_GATEWAY_URL`, or
 * `SERVERS_API_KEY`, this
 * app's own internal key (`nyk_<id>.nys_<secret>`, scopes `news-read` and
 * `news-analytics-read`). `SERVERS_API_URL` overrides the address, for a
 * staging origin. With neither set, every read runs exactly as it did before.
 *
 * A read carries no person's token, so nothing a reader may not see comes back.
 * The one exception is the console's full answer through the news gateway: the
 * gateway checks the reader's own sign-in, because this app sends it no key.
 *
 * WHEN THE GATEWAY FAILS, NOTHING FALLS BACK TO MONGODB
 * -----------------------------------------------------
 * `viaGateway` used to answer a failed gateway call by running the direct
 * MongoDB read instead. That moved the load onto Atlas at exactly the moment
 * something was already slow or down: a gateway outage became an Atlas
 * stampede, the failure mode of 2026-10-02 in reverse. Now a failed call logs
 * `[gateway-unavailable]` and either returns the caller's `unavailable` value
 * (an empty-but-typed, explicitly degraded result) or rethrows, so:
 *
 *   - a gateway `fetch` with `next.revalidate` keeps serving its last good
 *     response from Next's data cache while revalidation fails;
 *   - a read inside `unstable_cache` keeps its last good entry, because a
 *     throwing revalidation is not cached;
 *   - an ISR page whose render throws keeps serving the last good page;
 *   - with nothing cached yet, the caller's own fail-soft path renders the
 *     degraded state (`ok: false`, an empty rail, the pinned country list).
 *
 * The direct read still runs when the gateway is NOT enabled
 * (`NEWS_DATA_SOURCE=mongo`, or no key): that switch is the deliberate way back
 * to Atlas, and it is an operator decision, not an automatic one.
 *
 * SERVER ONLY. The key is a first-party credential; it is read from server env
 * and must never reach a client bundle. Import this only from Server Actions,
 * Server Components and Route Handlers. Nothing here logs the key or a body.
 */

export type DataSource = 'gateway' | 'mongo'

/** `NEWS_DATA_SOURCE`, defaulting to the gateway. Anything unrecognised is the default. */
export function dataSource(): DataSource {
  return process.env.NEWS_DATA_SOURCE?.trim().toLowerCase() === 'mongo' ? 'mongo' : 'gateway'
}

/** Where the Servers API answers. */
export const DEFAULT_SERVERS_API_URL = 'https://api.nyuchiservers.com'

interface GatewayConfig {
  baseUrl: string
  /** `null` through the news gateway: its Workers hold the key. */
  key: string | null
}

function config(): GatewayConfig | null {
  const gateway = process.env.NEWS_GATEWAY_URL?.trim()
  if (gateway) return { baseUrl: gateway.replace(/\/+$/, ''), key: null }
  const key = process.env.SERVERS_API_KEY?.trim()
  if (!key) return null
  const baseUrl = (process.env.SERVERS_API_URL?.trim() || DEFAULT_SERVERS_API_URL).replace(/\/+$/, '')
  return { baseUrl, key }
}

/** True when reads should go to the gateway: selected AND configured. */
export function gatewayEnabled(): boolean {
  return dataSource() === 'gateway' && config() !== null
}

/** The gateway answered, but not with data. Carries the status so callers can tell 503 from 401. */
export class GatewayError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message)
    this.name = 'GatewayError'
  }
}

export interface GatewayEnvelope<T> {
  data: T
  meta: {
    engine?: string
    asOf?: string | null
    cached?: boolean
    [key: string]: unknown
  }
}

export type QueryValue = string | number | null | undefined | ReadonlyArray<string>

export interface GatewayGetOptions {
  /**
   * Next.js data-cache lifetime for this response, in seconds. `0` means
   * `no-store`: use it for credentialed or per-request answers.
   */
  revalidate: number
  /** Cache tags, so a future `revalidateTag` can drop them. */
  tags?: string[]
  /** Whole-call budget. A slow gateway fails fast rather than holding the render. */
  timeoutMs?: number
  /**
   * The signed-in reader's access token, for an answer that needs one. It is
   * sent only to the news gateway, and the answer is never cached.
   */
  accessToken?: string
}

/** Build `?a=1&b=x&b=y` — arrays repeat the key, empties are omitted. */
export function buildQuery(params: Record<string, QueryValue>): string {
  const qs = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const v of value) if (v) qs.append(key, v)
    } else {
      qs.append(key, String(value))
    }
  }
  const s = qs.toString()
  return s ? `?${s}` : ''
}

/**
 * GET a `/v1` path and return its `{data, meta}` envelope.
 *
 * Throws `GatewayError` for a missing configuration, a non-2xx (the gateway
 * answers 503 rather than an empty 200 when it cannot count), a timeout, or a
 * body that is not an envelope. It never returns a placeholder: a value that
 * comes back from here was produced by the API.
 */
export async function gatewayGet<T>(
  path: string,
  params: Record<string, QueryValue>,
  options: GatewayGetOptions,
): Promise<GatewayEnvelope<T>> {
  const cfg = config()
  if (!cfg) throw new GatewayError('The Servers API is not configured', null)

  const accessToken = cfg.key === null ? options.accessToken : undefined
  const url = `${cfg.baseUrl}${path}${buildQuery(params)}`
  let res: Response
  try {
    res = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        ...(cfg.key === null ? {} : { 'x-nyuchi-internal-key': cfg.key }),
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      signal: AbortSignal.timeout(options.timeoutMs ?? 8000),
      ...(options.revalidate > 0 && !accessToken
        ? { next: { revalidate: options.revalidate, tags: options.tags } }
        : { cache: 'no-store' as const }),
    })
  } catch (error) {
    throw new GatewayError(`GET ${path} failed: ${(error as Error)?.name ?? 'Error'}`, null)
  }

  if (!res.ok) {
    await res.body?.cancel()
    throw new GatewayError(`GET ${path} answered ${res.status}`, res.status)
  }

  let body: unknown
  try {
    body = await res.json()
  } catch {
    throw new GatewayError(`GET ${path} returned a body that is not JSON`, res.status)
  }
  if (!body || typeof body !== 'object' || !('data' in body)) {
    throw new GatewayError(`GET ${path} returned no data envelope`, res.status)
  }
  return body as GatewayEnvelope<T>
}

/**
 * Run `viaApi` when the gateway is enabled, else `direct`.
 *
 * If `viaApi` fails, log `[gateway-unavailable]` and return `unavailable()`
 * when the caller supplied one, else rethrow. It never runs `direct` after a
 * gateway failure: see "WHEN THE GATEWAY FAILS" above for why, and for where
 * the last good answer comes from instead.
 *
 * Do not pass `unavailable` from inside `unstable_cache`: the degraded value
 * would be cached as if it were an answer. Rethrowing there is what keeps the
 * last good entry.
 *
 * `name` is the read, so the logs say which path failed and how often.
 */
export async function viaGateway<T>(
  name: string,
  viaApi: () => Promise<T>,
  direct: () => Promise<T>,
  unavailable?: () => T,
): Promise<T> {
  if (!gatewayEnabled()) return direct()
  try {
    return await viaApi()
  } catch (error) {
    const status = error instanceof GatewayError ? error.status : null
    console.warn(`[gateway-unavailable] ${name}${status ? ` (${status})` : ''}:`, (error as Error)?.message)
    if (unavailable) return unavailable()
    throw error
  }
}
