import type { Metadata } from 'next'
import { BadgeCheck } from '@/lib/icons'
import { getFullUrl } from '@/lib/constants'
import { findOutlet } from '@/lib/publisher/permission'
import { PublisherClaimForm } from '@/components/publisher/publisher-claim-form'

export const metadata: Metadata = {
  title: 'Claim your publication',
  description:
    'Verify that you represent a news source on Mukoko News. Verified publishers earn a trust boost on their sources.',
  alternates: { canonical: getFullUrl('/publishers/claim') },
}

export default async function PublisherClaimPage({
  searchParams,
}: {
  searchParams: Promise<{ outlet?: string | string[] }>
}) {
  // The claim email names the outlet. Without one, or when it can't be read, the
  // person types its name.
  const { outlet: id } = await searchParams
  const outlet = typeof id === 'string' && id ? await findOutlet(id.slice(0, 128)) : null

  return (
    <div className="mx-auto w-full max-w-[var(--width-form)] px-[var(--page-gutter)] sm:px-[var(--page-gutter-sm)] py-[var(--page-block-reading)]">
      <div className="text-center mb-8">
        <div className="w-16 h-16 bg-container-sodalite rounded-full flex items-center justify-center mx-auto mb-4">
          <BadgeCheck className="w-8 h-8 text-on-container-sodalite" />
        </div>
        <h1 className="font-serif text-2xl font-bold mb-2">
          {outlet ? `Claim ${outlet.name}` : 'Claim your publication'}
        </h1>
        <p className="text-text-secondary">
          {outlet ? 'Tell us your role there.' : 'Tell us which news source you represent.'} Our team reviews every claim; once verified,
          your organization is marked verified and its sources earn a trust boost.
        </p>
      </div>
      <PublisherClaimForm outlet={outlet} />
    </div>
  )
}
