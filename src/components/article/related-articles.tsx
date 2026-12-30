'use client'

import { useEffect, useRef, useState } from 'react'
import Link from '@/components/ui/intent-link'
import { getRelatedArticlesAction } from '@/lib/actions/feed'
import { CompactCard } from '@/components/compact-card'
import type { Article } from '@/lib/api'

/**
 * "More in <category>" — the reader's next step.
 *
 * Backed by `getRelatedArticlesAction`, which reads the newest articles sharing
 * this one's tags and category and falls back to the same publisher's latest for
 * articles enrichment has not tagged yet. The Mongo read has existed since
 * the read layer was written and had **no caller**: there was no Server Action,
 * so the article page ended at the body and the only way onward was the back
 * button — on the one page where the reader has already told us what interests
 * them.
 *
 * Loaded only when the reader approaches the rail: these are the most reads
 * on this page and the rail sits below the fold. Readers who leave before
 * reaching it incur no recommendation read. An inert observation marker is
 * the only placeholder; no empty "More in …" heading or skeleton is shown.
 */
export function RelatedArticles(props: { articleId: string; category?: string }) {
  return <RelatedArticlesForStory key={props.articleId} {...props} />
}

function RelatedArticlesForStory({
  articleId,
  category,
}: {
  articleId: string
  category?: string
}) {
  const marker = useRef<HTMLDivElement>(null)
  const [related, setRelated] = useState<Article[]>([])

  useEffect(() => {
    let live = true
    let started = false
    let observer: IntersectionObserver | undefined
    const load = () => {
      if (!live || started) return
      started = true
      observer?.disconnect()
      getRelatedArticlesAction(articleId, 3)
        .then((articles) => {
          if (live) setRelated(articles)
        })
        // Never retain a success from another story or render an error rail.
        .catch(() => {
          if (live) setRelated([])
        })
    }

    if (marker.current && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) load()
      }, { rootMargin: '600px 0px' })
      observer.observe(marker.current)
    } else {
      // Progressive enhancement: browsers without the API keep the old behavior.
      load()
    }
    return () => {
      live = false
      observer?.disconnect()
    }
  }, [articleId])

  if (related.length === 0) return <div ref={marker} aria-hidden="true" className="h-px" />

  const heading = category ? `More in ${category}` : 'Related stories'
  const seeAll = category ? `/discover?category=${encodeURIComponent(category)}` : '/discover'

  return (
    <section aria-labelledby="related-heading" className="mt-12">
      <div className="mb-4 flex items-baseline justify-between gap-3">
        <h2 id="related-heading" className="font-serif text-2xl font-semibold text-foreground">
          {heading}
        </h2>
        <Link
          href={seeAll}
          className="shrink-0 rounded-sm text-sm font-medium text-secondary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        >
          See all
        </Link>
      </div>

      <ul className="grid gap-3">
        {related.map((item, index) => (
          <li key={item.id}>
            <CompactCard article={item} index={index} />
          </li>
        ))}
      </ul>
    </section>
  )
}
