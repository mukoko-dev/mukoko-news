"use client";

import NextLink from "next/link";
import { useState, type ComponentProps } from "react";

type IntentLinkProps = ComponentProps<typeof NextLink>;

/**
 * `next/link`, fetching the next page when a reader reaches for the link
 * rather than when the link scrolls into view.
 *
 * Next's default prefetches every link in the viewport. A page here carries
 * the sidebar, the island, the footer and a list of stories, so one page view
 * asked for a dozen or more others, and most page views are crawlers that never
 * follow a link in the browser (mukoko-news#376).
 *
 * Hover, keyboard focus and touch all arrive before the click, so a reader
 * still gets the head start. Something that only loads pages gets none.
 *
 * Use this everywhere in place of `next/link`; `intent-link.test.tsx` holds it.
 * Pass `prefetch` to choose for one link.
 */
export default function IntentLink({
  prefetch,
  onMouseEnter,
  onFocus,
  onTouchStart,
  ...props
}: IntentLinkProps) {
  const [reached, setReached] = useState(false);

  return (
    <NextLink
      {...props}
      // `null` is Next's own default behaviour, `false` is never.
      prefetch={prefetch === undefined ? (reached ? null : false) : prefetch}
      onMouseEnter={(event) => {
        setReached(true);
        onMouseEnter?.(event);
      }}
      onFocus={(event) => {
        setReached(true);
        onFocus?.(event);
      }}
      onTouchStart={(event) => {
        setReached(true);
        onTouchStart?.(event);
      }}
    />
  );
}
