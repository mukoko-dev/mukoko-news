import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PreferencesProvider, usePreferences } from "@/contexts/preferences-context";
import { AccountInterestsProvider } from "@/components/account-interests";
import {
  ActivityPicker,
  InterestPicker,
} from "@/components/ui/mzizi-profile-parts";
import { useSharedActivities } from "@/lib/use-shared-activities";
import { useSharedInterests } from "@/lib/use-shared-interests";

const auth = vi.hoisted(() => ({ user: null as { id: string } | null, loading: false }));
const getMyPicksAction = vi.hoisted(() => vi.fn());
const setMyPickAction = vi.hoisted(() => vi.fn());

vi.mock("@workos-inc/authkit-nextjs/components", () => ({ useAuth: () => auth }));
vi.mock("@/lib/actions/picks", () => ({ getMyPicksAction, setMyPickAction }));

/** What the feed uses. */
function Feed() {
  return <output data-testid="feed">{usePreferences().selectedCategories.join(",")}</output>;
}

function Activities() {
  const { groups, ...picks } = useSharedActivities();
  const { selected } = useSharedInterests();
  return (
    <ActivityPicker {...picks} groups={[...groups]} interests={selected} />
  );
}

function Interests() {
  const { interests, ...picks } = useSharedInterests();
  return <InterestPicker {...picks} interests={[...interests]} />;
}

function show(extra?: React.ReactNode) {
  return render(
    <PreferencesProvider>
      <AccountInterestsProvider>
        <Feed />
        <Interests />
        {extra}
      </AccountInterestsProvider>
    </PreferencesProvider>
  );
}

const feed = () => screen.getByTestId("feed").textContent;

async function pick(name: string) {
  fireEvent.click(await screen.findByRole("button", { name }));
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
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Your interests did not load.",
    );
    expect(screen.queryByRole("button", { name: "Music" })).toBeNull();
    account(["music"]);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(feed()).toBe("music"));
  });

  it("stay as they were when a save never reaches the server", async () => {
    account(["music"]);
    setMyPickAction.mockRejectedValue(new Error("403"));
    show();
    await pick("History");
    expect(
      await screen.findByText(/That change was not saved/),
    ).toBeInTheDocument();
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
    expect(
      await screen.findByRole("heading", { name: "Agriculture" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Other activities you chose" }),
    ).toBeInTheDocument();
    const farming = screen.getByRole("button", {
      name: "Maize & Crop Farming",
    });
    fireEvent.click(farming);
    await waitFor(() =>
      expect(farming).toHaveAttribute("aria-pressed", "true"),
    );
    expect(screen.getByRole("button", { name: "Golf" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(setMyPickAction).toHaveBeenCalledWith(
      "activities",
      "crop-farming",
      true,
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
