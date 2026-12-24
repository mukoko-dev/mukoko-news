import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PreferencesProvider, usePreferences } from "@/contexts/preferences-context";
import { AccountInterestsProvider } from "@/components/account-interests";
import { ProfilePreferences } from "@/components/profile/profile-preferences";

const auth = vi.hoisted(() => ({ user: null as { id: string } | null, loading: false }));
const getMyProfileAction = vi.hoisted(() => vi.fn());
const updateInterestsAction = vi.hoisted(() => vi.fn());
const getInterestsAction = vi.hoisted(() => vi.fn());

vi.mock("@workos-inc/authkit-nextjs/components", () => ({ useAuth: () => auth }));
vi.mock("@/lib/actions/profile", () => ({ getMyProfileAction, updateInterestsAction }));
vi.mock("@/lib/actions/feed", () => ({
  getInterestsAction,
  getCountriesAction: vi.fn().mockResolvedValue([]),
}));

function Picks() {
  return <output data-testid="picks">{usePreferences().selectedCategories.join(",")}</output>;
}

function show() {
  return render(
    <PreferencesProvider>
      <AccountInterestsProvider>
        <Picks />
        <ProfilePreferences signedIn={!!auth.user} />
      </AccountInterestsProvider>
    </PreferencesProvider>
  );
}

const picks = () => screen.getByTestId("picks").textContent;

async function pick(name: string) {
  const trigger = screen.getByRole("button", { name: /add an interest/i });
  await waitFor(() => expect(trigger).toBeEnabled());
  fireEvent.click(trigger);
  fireEvent.click(await screen.findByRole("option", { name: new RegExp(name) }));
}

describe("interests saved on the account", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    auth.user = { id: "user_1" };
    // The bot check in front of the site refuses the request.
    getInterestsAction.mockRejectedValue(new Error("403"));
    updateInterestsAction.mockResolvedValue({ ok: true });
  });

  it("replace what this device held", async () => {
    localStorage.setItem("mukoko-categories", JSON.stringify(["football", "music"]));
    getMyProfileAction.mockResolvedValue({ personId: "p1", interests: ["music", "history"] });
    show();
    await waitFor(() => expect(picks()).toBe("music,history"));
  });

  it("leave this device's picks alone when there are none", async () => {
    localStorage.setItem("mukoko-categories", JSON.stringify(["football"]));
    getMyProfileAction.mockResolvedValue({ personId: "p1", interests: [] });
    show();
    await pick("Comedy & Humour");
    expect(updateInterestsAction).toHaveBeenCalledWith(["football", "comedy-humour"]);
  });

  it("are never overwritten when they could not be read", async () => {
    getMyProfileAction.mockResolvedValue({ personId: null, interests: [] });
    show();
    await pick("Comedy & Humour");
    expect(picks()).toBe("comedy-humour");
    expect(updateInterestsAction).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Saved on this device only");
  });

  it("say so when the save never reaches the server", async () => {
    getMyProfileAction.mockResolvedValue({ personId: "p1", interests: ["music"] });
    updateInterestsAction.mockRejectedValue(new Error("403"));
    show();
    await waitFor(() => expect(picks()).toBe("music"));
    await pick("History");
    expect(await screen.findByRole("alert")).toHaveTextContent("Saved on this device only");
  });

  it("are not asked for when signed out, and every interest is still offered", async () => {
    auth.user = null;
    show();
    fireEvent.click(screen.getByRole("button", { name: /add an interest/i }));
    expect(await screen.findAllByRole("option")).toHaveLength(40);
    expect(getMyProfileAction).not.toHaveBeenCalled();
  });
});
