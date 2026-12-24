"use client";

import { useMemo } from "react";
import { useAuth } from "@workos-inc/authkit-nextjs/components";
import { getMyPicksAction } from "@/lib/actions/picks";
import { activityGroups, type SharedInterest } from "@/lib/shared-interests";
import { ACTIVITIES_ON_DEVICE } from "@/lib/activities-on-device";
import { usePicks, type Picks } from "@/lib/use-picks";
import { useSharedInterests } from "@/lib/use-shared-interests";

async function load() {
  const picks = await getMyPicksAction();
  if (!picks) throw new Error("The activities could not be read.");
  return picks.activities;
}

/** Everything the Activities tab needs. The same in every Mukoko app. */
export function useSharedActivities(): Picks & { groups: SharedInterest[] } {
  const { user, loading } = useAuth();
  const interests = useSharedInterests();
  const picks = usePicks({
    ...ACTIVITIES_ON_DEVICE,
    userId: user?.id ?? null,
    authLoading: loading,
    load,
  });
  const groups = useMemo(
    () => activityGroups(interests.selected, picks.selected),
    [interests.selected, picks.selected],
  );
  return {
    groups,
    ...picks,
    loading: picks.loading || interests.loading,
    failed: picks.failed || interests.failed,
    onRetry: () => {
      interests.onRetry();
      picks.onRetry();
    },
  };
}
