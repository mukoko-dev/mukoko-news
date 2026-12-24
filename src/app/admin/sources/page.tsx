import { AlertCircle } from 'lucide-react'
import { getAdminSources, type AdminSource } from '@/lib/mongodb/admin'
import { SourcesManager } from '@/components/admin/sources-manager'
import { SourceSuggestionsReview } from '@/components/admin/source-suggestions-review'
import { getSourceSuggestions } from '@/lib/admin/gateway'

export const metadata = { title: 'Sources' }
export const dynamic = 'force-dynamic'

// Server Component: reads feed sources from MongoDB and hands them to the
// client manager, which performs mutations via the gateway Worker.
export default async function AdminSourcesPage() {
  let sources: AdminSource[] = []
  let dbError = false
  const suggested = getSourceSuggestions()
  try {
    sources = await getAdminSources()
  } catch (err) {
    console.error('[ADMIN] sources read failed', err)
    dbError = true
  }
  const suggestions = await suggested

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-foreground mb-1">Sources</h1>
        <p className="text-text-secondary">
          Manage RSS feeds and news sources. Toggling a source or refreshing feeds
          routes through the gateway Worker.
        </p>
      </div>

      <section aria-labelledby="suggested-sources" className="mb-8">
        <h2 id="suggested-sources" className="mb-1 text-lg font-bold text-foreground">
          Suggested by readers
        </h2>
        <p className="mb-3 text-sm text-text-secondary">
          Approve an outlet only if it is a real newsroom based in the country shown. We then
          collect everything it publishes.
        </p>
        {suggestions.data?.suggestions ? (
          <SourceSuggestionsReview initialSuggestions={suggestions.data.suggestions} />
        ) : (
          <p className="text-sm text-warning">Could not load the suggestions.</p>
        )}
      </section>

      {dbError ? (
        <div className="flex items-center gap-3 rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-warning">
          <AlertCircle className="w-5 h-5 shrink-0" />
          Could not load sources from the database.
        </div>
      ) : (
        <SourcesManager initialSources={sources} />
      )}
    </div>
  )
}
