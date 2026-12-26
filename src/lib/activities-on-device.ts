import { setMyPickAction } from "@/lib/actions/picks";
import { isActivityId } from "@/lib/shared-interests";
import type { PicksSource } from "@/lib/use-picks";

/** Activities chosen while signed out, and how they reach the account. */
export const ACTIVITIES_ON_DEVICE: Pick<
  PicksSource,
  "storageKey" | "isKnown" | "save"
> = {
  storageKey: "mukoko-activities",
  isKnown: isActivityId,
  save: async (id, on) => {
    const { ok } = await setMyPickAction("activities", id, on);
    if (!ok) throw new Error("The activity was not saved.");
  },
};
