"use client";

import { useEffect, useState, createContext, useContext, type ReactNode } from "react";
import { useAuth } from "@workos-inc/authkit-nextjs/components";
import { usePreferences } from "@/contexts/preferences-context";
import { getMyProfileAction } from "@/lib/actions/profile";

/**
 * Where a reader's interests stand against their account:
 *
 *   - `signed-out`: they live on this device only.
 *   - `loading`: the account has not answered. A change now would be saved over
 *     picks this device has not seen, so the picker waits.
 *   - `ready`: this device shows the account's picks, and a change is saved.
 *   - `unavailable`: the account could not be read. Changes stay on this device,
 *     because saving would replace picks we could not read.
 */
export type AccountInterestsStatus = "signed-out" | "loading" | "ready" | "unavailable";

const StatusContext = createContext<AccountInterestsStatus>("signed-out");

export function useAccountInterestsStatus(): AccountInterestsStatus {
  return useContext(StatusContext);
}

/**
 * Bring the interests saved on a reader's account onto this device, on whatever
 * page they open first.
 *
 * This used to happen only on /profile, so interests picked in Mukoko Events, or
 * on another phone, did nothing to the feed until the reader opened that page.
 * The account's list REPLACES the device's: adding the two together brought back
 * an interest the reader had removed elsewhere. An account with nothing saved
 * leaves the device's picks alone, so what was chosen before signing in is kept.
 */
export function AccountInterestsProvider({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const { replaceCategories } = usePreferences();
  const [status, setStatus] = useState<AccountInterestsStatus>("loading");
  const userId = user?.id ?? null;

  useEffect(() => {
    if (loading) return;
    if (!userId) {
      setStatus("signed-out");
      return;
    }
    let active = true;
    setStatus("loading");
    getMyProfileAction()
      .then((profile) => {
        if (!active) return;
        // No `personId` means the record was not read: absent, or a failed read.
        if (!profile?.personId) {
          setStatus("unavailable");
          return;
        }
        if (profile.interests.length > 0) replaceCategories(profile.interests);
        setStatus("ready");
      })
      .catch(() => {
        if (active) setStatus("unavailable");
      });
    return () => {
      active = false;
    };
  }, [userId, loading, replaceCategories]);

  return <StatusContext.Provider value={status}>{children}</StatusContext.Provider>;
}
