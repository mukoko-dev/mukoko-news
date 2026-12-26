"use client";

import { useAccountInterests } from "@/components/account-interests";
import { SHARED_INTERESTS } from "@/lib/shared-interests";
import type { Picks } from "@/lib/use-picks";

/**
 * Everything the Interests tab needs. The same in every Mukoko app. Here the
 * list is held once for the whole page, because the feed uses it.
 */
export function useSharedInterests(): Picks & {
  interests: typeof SHARED_INTERESTS;
} {
  return { interests: SHARED_INTERESTS, ...useAccountInterests() };
}
