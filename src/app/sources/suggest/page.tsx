import type { Metadata } from 'next'
import { getFullUrl } from '@/lib/constants'
import { SuggestSourceForm } from '@/components/sources/suggest-source-form'

export const metadata: Metadata = {
  title: 'Suggest a news source',
  description:
    'Is your local newspaper, radio station or news site missing from Mukoko News? Tell us, and we will review it.',
  alternates: { canonical: getFullUrl('/sources/suggest') },
}

export default function SuggestSourcePage() {
  return (
    <div className="mx-auto w-full max-w-[var(--width-form)] px-[var(--page-gutter)] sm:px-[var(--page-gutter-sm)] py-[var(--page-block-reading)]">
      <div className="mb-8">
        <h1 className="mb-2 font-serif text-2xl font-bold">Suggest a news source</h1>
        <p className="text-text-secondary">
          Is your local newspaper, radio station or news site missing? Tell us about it. A person on
          our team reviews every suggestion before we add it.
        </p>
      </div>
      <SuggestSourceForm />
    </div>
  )
}
