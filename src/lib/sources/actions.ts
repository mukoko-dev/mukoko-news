'use server'

import { withAuth } from '@workos-inc/authkit-nextjs'
import { z } from 'zod'

// A signed-in reader suggests a news source. The gateway (POST
// /api/user/source-suggestions) resolves the person, checks the source is new
// and queues it for staff; nothing is collected until they approve it.

const GATEWAY_BASE = process.env.GATEWAY_API_URL || 'https://news.mukoko.dev'

export interface SuggestSourceResult {
  ok: boolean
  /** True when another reader had already suggested this source. */
  alreadySuggested?: boolean
  error?: string
}

const suggestionSchema = z.object({
  name: z.string().trim().min(1, 'Give the name of the news source.').max(200),
  url: z.string().trim().min(1, "Give the source's website.").max(500),
  countryCode: z.string().length(2, 'Choose a country.'),
  feedUrl: z.string().trim().max(500).optional(),
  note: z.string().trim().max(1000).optional(),
})

export type SourceSuggestionInput = z.input<typeof suggestionSchema>

export async function suggestSource(input: SourceSuggestionInput): Promise<SuggestSourceResult> {
  const parsed = suggestionSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the form and try again.' }
  }

  const { accessToken } = await withAuth()
  if (!accessToken) return { ok: false, error: 'Please sign in to suggest a source.' }

  try {
    const res = await fetch(`${GATEWAY_BASE}/api/user/source-suggestions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(parsed.data),
      cache: 'no-store',
    })
    const data = (await res.json().catch(() => ({}))) as { status?: string; error?: string }
    if (!res.ok) {
      // A 4xx says what the reader can change; a 5xx says nothing useful to them.
      const explained = res.status >= 400 && res.status < 500 ? data.error : undefined
      return { ok: false, error: explained ?? 'We could not save your suggestion. Please try again.' }
    }
    return { ok: true, alreadySuggested: data.status === 'already_suggested' }
  } catch (err) {
    console.error('[SOURCES] suggestion failed', err)
    return { ok: false, error: 'We could not save your suggestion. Please try again.' }
  }
}
