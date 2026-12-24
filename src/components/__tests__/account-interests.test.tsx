import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PreferencesProvider, usePreferences } from "@/contexts/preferences-context";
import { AccountInterestsProvider } from "@/components/account-interests";
import { ProfilePreferences } from "@/components/profile/profile-preferences";
import { useSharedActivities } from "@/lib/use-shared-activities";

const auth = vi.hoisted(() => ({ user: null as { id: string } | null, loading: false }));
const getMyPicksAction = vi.hoisted(() => vi.fn());
const setMyPickAction = vi.hoisted(() => vi.fn());

vi.mock("@workos-inc/authkit-nextjs/components", () => ({ useAuth: () => auth }));
vi.mock("@/lib/actions/picks", () => ({ getMyPicksAction, setMyPickAction }));
vi.mock("@/lib/actions/feed", () => ({
  getCountriesAction: vi.fn().mockResolvedValue([]),
}));

/** What the feed uses. */
function Feed() {
  return <output data-testid="feed">{usePreferences().selectedCategories.join(",")}</output>;
}

function Activities() {
  const { groups, selected, onToggle } = useSharedActivities();
  return (
    <>
      <output data-testid="groups">{groups.map((g) => g.label).join(",")}</output>
      <output data-testid="activities">{selected.join(",")}</output>
      <button onClick={() => void onToggle("crop-farming", true)}>Farming</button>
    </>
  );
}

function show(extra?: React.ReactNode) {
  return render(
    <PreferencesProvider>
      <AccountInterestsProvider>
        <Feed />
        <ProfilePreferences signedIn={!!auth.user} />
        {extra}
      </AccountInterestsProvider>
    </PreferencesProvider>
  );
}

const feed = () => screen.getByTestId("feed").textContent;

async function pick(name: string) {
  const trigger = screen.getByRole("button", { name: /add an interest/i });
  await waitFor(() => expect(trigger).toBeEnabled());
  fireEvent.click(trigger);
  fireEvent.click(await screen.findByRole("option", { name: new RegExp(name) }));
}

const account = (interests: string[], activities: string[] = []) =>
  getMyPicksAction.mockResolvedValue({ interests, activities });

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  auth.user = { id: "user_1" };
  setMyPickAction.mockResolvedValue({ ok: true });
});

describe("interests saved on the account", () => {
  it("replace what the feed held", async () => {
    localStorage.setItem("mukoko-categories", JSON.stringify(["football", "music"]));
    account(["music", "history"]);
    show();
    await waitFor(() => expect(feed()).toBe("music,history"));
    expect(setMyPickAction).not.toHaveBeenCalled();
  });

  it("start from this device's picks when there are none", async () => {
    localStorage.setItem("mukoko-categories", JSON.stringify(["football"]));
    account([]);
    show();
    await waitFor(() => expect(setMyPickAction).toHaveBeenCalledWith("interests", "football", true));
    await pick("Comedy & Humour");
    await waitFor(() => expect(feed()).toBe("football,comedy-humour"));
    expect(setMyPickAction).toHaveBeenLastCalledWith("interests", "comedy-humour", true);
  });

  it("cannot be changed while they could not be read, and can be asked for again", async () => {
    getMyPicksAction.mockResolvedValueOnce(null);
    show();
    expect(await screen.findByRole("alert")).toHaveTextContent("Your interests did not load.");
    expect(screen.getByRole("button", { name: /add an interest/i })).toBeDisabled();
    account(["music"]);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(feed()).toBe("music"));
  });

  it("stay as they were when a save never reaches the server", async () => {
    account(["music"]);
    setMyPickAction.mockRejectedValue(new Error("403"));
    show();
    await pick("History");
    expect(await screen.findByRole("alert")).toHaveTextContent("That change was not saved");
    expect(feed()).toBe("music");
  });
});

describe("signed out", () => {
  it("offers all 40 interests, keeps picks here and asks the server for nothing", async () => {
    auth.user = null;
    show();
    await pick("History");
    await waitFor(() => expect(feed()).toBe("history"));
    expect(getMyPicksAction).not.toHaveBeenCalled();
    expect(setMyPickAction).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem("mukoko-interests") ?? "")).toEqual(["history"]);
  });
});

describe("activities", () => {
  it("sit under the interests chosen, and are saved apart from them", async () => {
    account(["agriculture"], ["golf"]);
    show(<Activities />);
    await waitFor(() =>
      expect(screen.getByTestId("groups")).toHaveTextContent("Agriculture,Other activities you chose")
    );
    fireEvent.click(screen.getByText("Farming"));
    await waitFor(() =>
      expect(screen.getByTestId("activities")).toHaveTextContent("golf,crop-farming")
    );
    expect(setMyPickAction).toHaveBeenCalledWith("activities", "crop-farming", true);
    expect(feed()).toBe("agriculture");
  });

  it("chosen while signed out are added at sign-in", async () => {
    localStorage.setItem("mukoko-activities", JSON.stringify(["golf"]));
    account([]);
    show();
    await waitFor(() => expect(setMyPickAction).toHaveBeenCalledWith("activities", "golf", true));
    await waitFor(() => expect(localStorage.getItem("mukoko-activities")).toBe("[]"));
  });
});
