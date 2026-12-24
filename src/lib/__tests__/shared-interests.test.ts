import { describe, expect, it } from "vitest";
import { canPick, picksOf } from "@/lib/person-picks";
import { SHARED_INTERESTS } from "@/lib/shared-interests";

describe("the shared list", () => {
  it("holds 40 interests and 55 activities, each once", () => {
    const interests = SHARED_INTERESTS.map((i) => i.id);
    const activities = SHARED_INTERESTS.flatMap((i) =>
      i.activities.map((a) => a.id),
    );
    expect(new Set(interests).size).toBe(40);
    expect(interests).toHaveLength(40);
    expect(new Set(activities).size).toBe(55);
    expect(activities).toHaveLength(55);
  });
});

describe("picksOf", () => {
  it("leaves out removed activities and what it cannot read", () => {
    expect(
      picksOf({
        interests: ["music", 4],
        activities: [
          { activityId: "football", tombstone: false },
          { activityId: "golf", tombstone: true },
          "running",
        ],
      }),
    ).toEqual({ interests: ["music"], activities: ["football"] });
    expect(picksOf({})).toEqual({ interests: [], activities: [] });
  });
});

it("an activity is not an interest", () => {
  expect(canPick("interests", "crop-farming")).toBe(false);
  expect(canPick("activities", "agriculture")).toBe(false);
  expect(canPick("activities", "crop-farming")).toBe(true);
});
