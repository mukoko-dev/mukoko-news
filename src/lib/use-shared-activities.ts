"use client";

import { useAuth } from "@workos-inc/authkit-nextjs/components";
import { getMyPicksAction } from "@/lib/actions/picks";
import { SHARED_INTERESTS } from "@/lib/shared-interests";
import { ACTIVITIES_ON_DEVICE } from "@/lib/activities-on-device";
import { usePicks, type Picks } from "@/lib/use-picks";

async function load() {
  const picks = await getMyPicksAction();
  if (!picks) throw new Error("The activities could not be read.");
  return picks.activities;
}

/**
 * Everything the Activities tab needs. The same in every Mukoko app. `groups`
 * is the whole list: Mzizi's picker shows what belongs to the interests chosen.
 */
export function useSharedActivities(): Picks & {
  groups: typeof SHARED_INTERESTS;
} {
  const { user, loading } = useAuth();
  const picks = usePicks({
    ...ACTIVITIES_ON_DEVICE,
    userId: user?.id ?? null,
    authLoading: loading,
    load,
  });
  return { groups: SHARED_INTERESTS, ...picks };
}
