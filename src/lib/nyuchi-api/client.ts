/**
 * The Nyuchi API (`api.nyuchi.com/v1`) — the one read path this app is moving to.
 *
 * WHY
 * ---
 * On 2026-10-02 this app's direct MongoDB reads saturated the Atlas cluster
 * that ingestion writes to: the analytics console timed out on every query and
 * `/topic/[slug]` returned ~21.6k 500s in a day. The agreed architecture
 * (nyuchi/api-gateway `docs/architecture/data-access.md`) puts the API gateway
 * in front of the data — Doris for aggregation and search, MongoDB for single
 * records, cached and rate limited there — and makes this app a thin client of
 * the same `/v1` contracts the super apps will use.
 *
 * THE SWITCH, AND WHY MERGING THIS CHANGES NOTHING ON ITS OWN
 * ----------------------------------------------------------
 * `NEWS_DATA_SOURCE` picks the path: `gateway` (the default) or `mongo`. The
 * gateway path is taken only when it is CONFIGURED — `NYUCHI_API_URL` plus the
 * internal key pair `NYUCHI_API_CLIENT_ID` / `NYUCHI_API_CLIENT_SECRET`. With
 * any of those unset, every read runs exactly as it did before.
 *
 * WHEN THE GATEWAY FAILS, NOTHING FALLS BACK TO MONGODB
 * -----------------------------------------------------
 * `viaGateway` used to answer a failed gateway call by running the direct
 * MongoDB read instead. That moved the load onto Atlas at exactly the moment
 * something was already slow or down — a gateway outage became an Atlas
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
 * (`NEWS_DATA_SOURCE=mongo`, or the API unconfigured) — that switch is the
 * deliberate way back to Atlas, and it is an operator decision, not an
 * automatic one.
 *
 * SERVER ONLY. The key pair is a first-party credential; it is read from
 * server env and must never reach a client bundle. Import this only from
 * Server Actions, Server Components and Route Handlers.
 */

export type DataSource = 'gateway' | 'mongo'

/** `NEWS_DATA_SOURCE`, defaulting to the gateway. Anything unrecognised is the default. */
export function dataSource(): DataSource {
  return process.env.NEWS_DATA_SOURCE?.trim().toLowerCase() === 'mongo' ? 'mongo' : 'gateway'
}

interface GatewayConfig {
  baseUrl: string
  clientId: string
  clientSecret: string
}

function config(): GatewayConfig | null {
  const baseUrl = process.env.NYUCHI_API_URL?.trim().replace(/\/+$/, '')
  const clientId = process.env.NYUCHI_API_CLIENT_ID?.trim()
  const clientSecret = process.env.NYUCHI_API_CLIENT_SECRET?.trim()
  if (!baseUrl || !clientId || !clientSecret) return null
  return { baseUrl, clientId, clientSecret }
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
  if (!cfg) throw new GatewayError('Nyuchi API is not configured', null)

  const url = `${cfg.baseUrl}${path}${buildQuery(params)}`
  let res: Response
  try {
    res = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'X-Client-Id': cfg.clientId,
        'X-Client-Secret': cfg.clientSecret,
      },
      signal: AbortSignal.timeout(options.timeoutMs ?? 8000),
      ...(options.revalidate > 0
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
