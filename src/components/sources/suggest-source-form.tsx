'use client'

import { useState, useTransition } from 'react'
import Link from '@/components/ui/intent-link'
import { CheckCircle2, Loader2, Send } from '@/lib/icons'
import { useAuth } from '@workos-inc/authkit-nextjs/components'
import { COUNTRIES } from '@/lib/constants'
import { suggestSource } from '@/lib/sources/actions'

const INPUT =
  'w-full min-h-12 rounded-xl border border-control bg-background px-3 py-2.5 text-base text-foreground placeholder:text-text-tertiary outline-none focus-visible:ring-2 focus-visible:ring-primary/50'
const BUTTON =
  'inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-primary px-6 py-3 font-medium text-on-primary transition-opacity hover:opacity-90 disabled:opacity-60'

/** A signed-in reader suggests a news source; staff review it in the Mukoko admin console. */
export function SuggestSourceForm() {
  const { user, loading } = useAuth()
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<{ name: string; alreadySuggested: boolean } | null>(null)

  if (loading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center" role="status" aria-label="Loading">
        <Loader2 className="h-7 w-7 animate-spin text-primary" />
      </div>
    )
  }

  if (!user) {
    return (
      <div className="rounded-[var(--radius-card)] bg-surface p-8 text-center ring-1 ring-foreground/10">
        <p className="mb-6 text-text-secondary">
          Sign in to suggest a source. It keeps spam out of the review queue.
        </p>
        <Link href="/sign-in?returnTo=/sources/suggest" className={BUTTON}>
          Sign in to continue
        </Link>
      </div>
    )
  }

  if (done) {
    return (
      <div role="status" className="rounded-2xl border border-success/40 bg-success/10 p-8 text-center">
        <CheckCircle2 className="mx-auto mb-4 h-12 w-12 text-success" />
        <h2 className="mb-2 font-serif text-xl font-bold">Thank you</h2>
        <p className="mb-6 text-text-secondary">
          {done.alreadySuggested
            ? `${done.name} is already waiting for review. We have added your voice to it.`
            : `We will review ${done.name}. If we add it, its stories will appear in Mukoko News.`}
        </p>
        <button type="button" onClick={() => setDone(null)} className={BUTTON}>
          Suggest another
        </button>
      </div>
    )
  }

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setError(null)
    const form = new FormData(e.currentTarget)
    const value = (name: string) => String(form.get(name) ?? '').trim()
    const name = value('name')
    startTransition(async () => {
      const res = await suggestSource({
        name,
        url: value('url'),
        countryCode: value('countryCode'),
        feedUrl: value('feedUrl') || undefined,
        note: value('note') || undefined,
      }).catch(() => ({ ok: false, error: 'You seem to be offline. Please try again.' }) as const)
      if (res.ok) setDone({ name, alreadySuggested: res.alreadySuggested === true })
      else setError(res.error ?? 'We could not save your suggestion. Please try again.')
    })
  }

  return (
    <form onSubmit={onSubmit} className="space-y-5 rounded-2xl border border-outline bg-surface p-6">
      <Field label="Name of the source" htmlFor="name">
        <input id="name" name="name" required maxLength={200} placeholder="e.g. Harare Post" className={INPUT} />
      </Field>

      <Field label="Website" htmlFor="url">
        {/* Not type="url": that refuses "hararepost.co.zw", which is how people write it. */}
        <input
          id="url"
          name="url"
          required
          inputMode="url"
          autoCapitalize="none"
          autoCorrect="off"
          maxLength={500}
          placeholder="hararepost.co.zw"
          className={INPUT}
        />
      </Field>

      <Field label="Country it is based in" htmlFor="countryCode">
        <select id="countryCode" name="countryCode" required defaultValue="" className={INPUT}>
          <option value="" disabled>
            Choose a country
          </option>
          {COUNTRIES.map((c) => (
            <option key={c.code} value={c.code}>
              {c.flag} {c.name}
            </option>
          ))}
        </select>
      </Field>

      <Field label="Why should we carry it? (optional)" htmlFor="note">
        <textarea
          id="note"
          name="note"
          rows={3}
          maxLength={1000}
          placeholder="What it covers, and who reads it."
          className={INPUT}
        />
      </Field>

      <details>
        <summary className="cursor-pointer py-2 text-sm text-text-secondary">I know its RSS feed link</summary>
        <div className="mt-2">
          <Field label="RSS feed (optional)" htmlFor="feedUrl">
            <input
              id="feedUrl"
              name="feedUrl"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              maxLength={500}
              placeholder="hararepost.co.zw/feed"
              className={INPUT}
            />
          </Field>
        </div>
      </details>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </div>
      )}

      <button type="submit" disabled={pending} className={`w-full ${BUTTON}`}>
        {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        Send suggestion
      </button>
    </form>
  )
}

function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-1.5 block text-sm font-medium">
        {label}
      </label>
      {children}
    </div>
  )
}
