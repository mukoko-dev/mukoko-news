"use client";

import { createContext, useContext, useEffect, type ReactNode } from "react";
import { useAuth } from "@workos-inc/authkit-nextjs/components";
import { usePreferences } from "@/contexts/preferences-context";
import { getMyPicksAction, setMyPickAction } from "@/lib/actions/picks";
import { isInterestId } from "@/lib/shared-interests";
import { carryOver, usePicks, type Picks } from "@/lib/use-picks";
import { ACTIVITIES_ON_DEVICE } from "@/lib/activities-on-device";

const NOT_ASKED_YET: Picks = {
  selected: [],
  onToggle: () => Promise.reject(new Error("Interests are not loaded.")),
  loading: true,
  failed: false,
  onRetry: () => {},
};

const InterestsContext = createContext<Picks>(NOT_ASKED_YET);

/** The reader's interests. Screens use `useSharedInterests`. */
export const useAccountInterests = () => useContext(InterestsContext);

async function load() {
  const picks = await getMyPicksAction();
  if (!picks) throw new Error("The interests could not be read.");
  return picks.interests;
}

async function save(id: string, on: boolean) {
  const { ok } = await setMyPickAction("interests", id, on);
  if (!ok) throw new Error("The interest was not saved.");
}

/** What this app kept before interests were shared: the feed's own list. */
function earlier(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem("mukoko-categories") ?? "[]");
    return Array.isArray(list) ? list.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/**
 * The reader's interests, on whatever page they open first, so the feed uses
 * what they picked in Mukoko Events or on another phone. How they behave is in
 * `use-picks.ts`, the same in every app; this hands the list to the feed.
 */
export function AccountInterestsProvider({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const { replaceCategories } = usePreferences();
  const userId = user?.id ?? null;
  const picks = usePicks({
    storageKey: "mukoko-interests",
    userId,
    authLoading: loading,
    isKnown: isInterestId,
    load,
    save,
    earlier,
    onChange: replaceCategories,
  });

  // Activities chosen while signed out go to the account too, once. What fails
  // stays on the device, and the profile says so.
  useEffect(() => {
    if (userId) carryOver(ACTIVITIES_ON_DEVICE).catch(() => {});
  }, [userId]);

  return <InterestsContext.Provider value={picks}>{children}</InterestsContext.Provider>;
}
