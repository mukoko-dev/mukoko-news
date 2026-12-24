import { describe, expect, it } from "vitest";
import { canPick, picksOf } from "@/lib/person-picks";
import { activityGroups, SHARED_INTERESTS } from "@/lib/shared-interests";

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

describe("activityGroups", () => {
  it("shows chosen interests that have activities, in list order", () => {
    const groups = activityGroups(["football", "music", "agriculture"], []);
    expect(groups.map((g) => g.id)).toEqual(["agriculture", "football"]);
  });

  it("keeps activities whose interest is not chosen, under their own heading", () => {
    const groups = activityGroups(["football"], ["football", "crop-farming"]);
    expect(groups.map((g) => g.label)).toEqual([
      "Football",
      "Other activities you chose",
    ]);
    expect(groups[1].activities.map((a) => a.id)).toEqual(["crop-farming"]);
  });

  it("is empty when nothing is chosen", () => {
    expect(activityGroups([], [])).toEqual([]);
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
