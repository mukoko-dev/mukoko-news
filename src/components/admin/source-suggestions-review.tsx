'use client'

import { useState } from 'react'
import { Check, ExternalLink, Loader2, X } from 'lucide-react'
import {
  approveSourceSuggestion,
  rejectSourceSuggestion,
  type GatewayResult,
  type SourceSuggestion,
} from '@/lib/admin/gateway'
import { COUNTRIES } from '@/lib/constants'

const countryName = (code: string) => COUNTRIES.find((c) => c.code === code)?.name ?? code
const FIELD =
  'w-full min-w-0 rounded-lg border border-control sm:w-auto sm:flex-1 bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40'

/** Sources readers have suggested. Approving finds the feed and starts collecting it. */
export function SourceSuggestionsReview({ initialSuggestions }: { initialSuggestions: SourceSuggestion[] }) {
  const [suggestions, setSuggestions] = useState(initialSuggestions)
  const [notice, setNotice] = useState<string | null>(null)

  if (suggestions.length === 0 && !notice) {
    return <p className="text-sm text-text-tertiary">No suggestions are waiting for review.</p>
  }

  const settled = (s: SourceSuggestion, message: string) => {
    setSuggestions((prev) => prev.filter((p) => p.id !== s.id))
    setNotice(message)
  }

  return (
    <div className="space-y-3">
      {notice && (
        <div role="status" className="rounded-xl border border-outline bg-surface px-4 py-3 text-sm text-foreground">
          {notice}
        </div>
      )}
      {suggestions.map((s) => (
        <SuggestionCard key={s.id} suggestion={s} onSettled={settled} />
      ))}
    </div>
  )
}

function SuggestionCard({
  suggestion: s,
  onSettled,
}: {
  suggestion: SourceSuggestion
  onSettled: (s: SourceSuggestion, message: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [feedUrl, setFeedUrl] = useState(s.feedUrl ?? '')
  const [rejecting, setRejecting] = useState(false)
  const [reason, setReason] = useState('')

  const decide = (request: Promise<GatewayResult>, message: string) => {
    setBusy(true)
    setError(null)
    request
      .then((res) => {
        if (res.ok) onSettled(s, message)
        else setError(res.error ?? 'Could not save the decision.')
      })
      .catch(() => setError('Could not save the decision.'))
      .finally(() => setBusy(false))
  }

  return (
    <div className="rounded-xl border border-outline bg-surface p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="font-medium text-foreground">{s.name}</h3>
        <span className="text-xs text-text-tertiary">
          {countryName(s.countryCode)} · {s.readers === 1 ? '1 reader' : `${s.readers} readers`}
        </span>
        {/^https?:\/\//i.test(s.url) && (
          <a
            href={s.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex max-w-full items-center gap-1 text-xs text-secondary hover:underline"
          >
            <span className="truncate">{s.url.replace(/^https?:\/\//i, '')}</span>
            <ExternalLink className="h-3 w-3 shrink-0" />
          </a>
        )}
      </div>
      {s.note && <p className="mt-2 text-sm text-text-secondary">{s.note}</p>}

      <div className="mt-3 flex flex-wrap gap-2">
        {rejecting ? (
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={1000}
            aria-label={`Reason for rejecting ${s.name}`}
            placeholder="Reason (readers who suggest it again will see this)"
            className={FIELD}
          />
        ) : (
          <input
            value={feedUrl}
            onChange={(e) => setFeedUrl(e.target.value)}
            maxLength={500}
            aria-label={`Feed link for ${s.name}`}
            placeholder="Feed link (leave empty to find it)"
            className={FIELD}
          />
        )}
        {!rejecting && (
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              decide(
                approveSourceSuggestion(s.id, feedUrl.trim() || undefined),
                `${s.name} is added. Its stories arrive after the next collection.`,
              )
            }
            className="inline-flex items-center gap-1.5 rounded-lg bg-success/10 px-3 py-2 text-xs font-medium text-success transition-colors hover:bg-success/20 disabled:opacity-60"
          >
            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
            Approve
          </button>
        )}
        <button
          type="button"
          disabled={busy || (rejecting && !reason.trim())}
          onClick={() =>
            rejecting
              ? decide(rejectSourceSuggestion(s.id, reason), `${s.name} was not added.`)
              : setRejecting(true)
          }
          className="inline-flex items-center gap-1.5 rounded-lg bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive transition-colors hover:bg-destructive/20 disabled:opacity-60"
        >
          <X className="h-3 w-3" />
          {rejecting ? 'Confirm rejection' : 'Reject'}
        </button>
        {rejecting && (
          <button
            type="button"
            disabled={busy}
            onClick={() => setRejecting(false)}
            className="rounded-lg px-3 py-2 text-xs font-medium text-text-secondary hover:bg-elevated"
          >
            Cancel
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
