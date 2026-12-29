/**
 * What the news gateway knows about a permission email's link, and about the
 * outlet a claim link names. The gateway keeps the answers and acts on them
 * (mukoko-dev/mukoko-news-gateway, services/PublisherEmailService.ts).
 */

const GATEWAY_BASE = process.env.GATEWAY_API_URL || 'https://news.mukoko.dev'

/** "stop" keeps the stories and ends the emails. */
export type PermissionAnswer = 'yes' | 'no' | 'stop'
type Permission = 'yes' | 'no' | 'waiting' | 'never'

/** The buttons say what the email's buttons say. The gateway words the email. */
export const ANSWERS: Record<PermissionAnswer, string> = {
  yes: 'Yes, keep our stories',
  no: 'No, take them down',
  stop: "Keep our stories, but don't email us",
}

export interface PermissionRequest {
  permission: Permission
  /** What they pressed last, or null. */
  answer: PermissionAnswer | null
  /** The names of the outlets the email was about. */
  outlets: string[]
}

export interface ClaimableOutlet {
  id: string
  name: string
  url: string | null
}

async function read<T>(path: string, body?: object): Promise<T | null> {
  try {
    const res = await fetch(`${GATEWAY_BASE}${path}`, {
      method: body ? 'POST' : 'GET',
      ...(body
        ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
        : {}),
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    })
    if (res.ok) return (await res.json()) as T
    if (res.status !== 404) console.error(`[PUBLISHER] gateway answered ${res.status}`)
  } catch (err) {
    // Never the address or the body: they hold the link's secret.
    console.error('[PUBLISHER] gateway not reached:', err instanceof Error ? err.name : 'unknown')
  }
  return null
}

/** Null when the link belongs to nobody, or can't be looked up right now. */
export const findPermission = (link: string) =>
  read<PermissionRequest>('/api/publisher-permission/link', { t: link })

/** True once the gateway has saved it. */
export async function savePermission(link: string, answer: PermissionAnswer): Promise<boolean> {
  return (await read('/api/publisher-permission/answer', { t: link, answer })) !== null
}

export const findOutlet = (id: string) =>
  read<ClaimableOutlet>(`/api/publishers/${encodeURIComponent(id)}`)
