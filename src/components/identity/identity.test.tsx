/** The identity module: the Profile and Settings pages every Mukoko app shares. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const page = vi.hoisted(() => ({ search: "", pathname: "/profile" }));
const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  usePathname: () => page.pathname,
  useSearchParams: () => new URLSearchParams(page.search),
  useRouter: () => ({ push }),
}));
const signOut = vi.hoisted(() => vi.fn());
vi.mock("@workos-inc/authkit-nextjs/components", () => ({
  useAuth: () => ({ user: null, loading: false, signOut }),
}));
const updateProfileAction = vi.hoisted(() => vi.fn());
vi.mock("@/lib/actions/profile", () => ({ updateProfileAction }));
vi.mock("@/lib/actions/picks", () => ({
  getMyPicksAction: vi.fn(),
  setMyPickAction: vi.fn(),
}));
vi.mock("@/lib/actions/feed", () => ({
  getCountriesAction: vi.fn().mockRejectedValue(new Error("offline")),
}));
const addresses = vi.hoisted(() => ({
  getMyAddressesAction: vi.fn(),
  saveMyAddressAction: vi.fn(),
  removeMyAddressAction: vi.fn(),
}));
vi.mock("@/lib/actions/addresses", () => addresses);

import { AccountInterestsProvider } from "@/components/account-interests";
import { ThemeProvider } from "@/components/theme-provider";
import { PreferencesProvider } from "@/contexts/preferences-context";
import { allowsLine, roleLabel } from "@/lib/membership-words";
import {
  PROFILE_TABS,
  profileHref,
  SETTINGS_TABS,
  settingsHref,
  signInHref,
} from "@/lib/identity-links";
import { inAppHref } from "./IdentityPage";
import { ProfileView } from "./ProfileView";
import { SettingsView } from "./SettingsView";

const person = {
  name: "Tendai Moyo",
  email: "tendai@example.com",
  pictureUrl: null,
};
type Props = React.ComponentProps<typeof ProfileView>;

const show = (children: React.ReactNode) =>
  render(
    <ThemeProvider>
      <PreferencesProvider>
        <AccountInterestsProvider>{children}</AccountInterestsProvider>
      </PreferencesProvider>
    </ThemeProvider>,
  );
const profile = (search = "", props: Partial<Props> = {}) => {
  page.search = search;
  page.pathname = "/profile";
  return show(
    <ProfileView
      person={null}
      organizations={[]}
      adminTier={null}
      {...props}
    />,
  );
};
const settings = (search = "", who: typeof person | null = null) => {
  page.search = search;
  page.pathname = "/settings";
  return show(<SettingsView person={who} />);
};
const link = (name: string | RegExp) => screen.getByRole("link", { name });

beforeEach(() => {
  vi.clearAllMocks();
  addresses.getMyAddressesAction.mockResolvedValue(null);
  localStorage.clear();
  window.matchMedia ??= vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
});

it("has the agreed tabs, the first at the page's own address", () => {
  expect(PROFILE_TABS.map((t) => t.label)).toEqual([
    "You",
    "Interests",
    "Activities",
    "My news",
  ]);
  expect(SETTINGS_TABS.map((t) => t.label)).toEqual([
    "General",
    "Notifications",
    "Privacy",
    "Security",
  ]);
  expect(profileHref()).toBe("/profile");
  expect(settingsHref("security")).toBe("/settings?tab=security");
  expect(signInHref("/profile?tab=interests")).toBe(
    "/sign-in?returnTo=%2Fprofile%3Ftab%3Dinterests",
  );
});

describe("Profile", () => {
  it("works signed out, with a way to sign in and no name to edit", () => {
    profile();
    expect(screen.getByText("You are not signed in")).toBeInTheDocument();
    expect(link("Sign in")).toHaveAttribute(
      "href",
      "/sign-in?returnTo=%2Fprofile",
    );
    expect(screen.queryByRole("button", { name: /name/i })).toBeNull();
    expect(screen.queryByText("Admin console")).toBeNull();
  });

  it("shows the name and email, and no list that may not have been read", () => {
    profile("", { person });
    expect(screen.getByText("Tendai Moyo")).toBeInTheDocument();
    expect(screen.getByText("tendai@example.com")).toBeInTheDocument();
    expect(screen.queryByText("Your organizations")).toBeNull();
  });

  it("shows memberships in words, and the admin row only to staff", () => {
    profile("", {
      person,
      adminTier: "Editor",
      organizations: [
        {
          entityId: "e1",
          entityName: "Harare Weekly",
          entityType: "organization",
          role: "admin",
          roleEvidence: "verified_match",
        },
      ],
    });
    expect(screen.getByText("Harare Weekly")).toBeInTheDocument();
    expect(link(/Admin console/)).toHaveAttribute(
      "href",
      "https://admin.mukoko.com/news",
    );
  });

  it("shows a family once with Guardian, separately from organizations", () => {
    profile("", {
      person,
      organizations: [
        {
          entityId: "family-1",
          entityName: "Our family",
          entityType: "family",
          role: "guardian",
          roleEvidence: "verified_match",
        },
        {
          entityId: "org-1",
          entityName: "Our organization",
          entityType: "organization",
          role: null,
          roleEvidence: "verified_match",
        },
      ],
    });
    expect(screen.getAllByText("Our family")).toHaveLength(1);
    expect(screen.getByText("Your families")).toBeInTheDocument();
    expect(screen.getByText("Guardian")).toBeInTheDocument();
    expect(screen.getByText("Role unavailable")).toBeInTheDocument();
    expect(screen.queryByText("Member")).toBeNull();
    expect(screen.queryByText(/You can /)).toBeNull();
  });

  it("shows unobtrusive per-role evidence without replacing canonical roles or implying authority", () => {
    profile("", {
      person,
      membershipsDegraded: true,
      organizations: [
        {
          entityId: "family-1",
          entityName: "Our family",
          entityType: "family",
          role: "guardian",
          roleEvidence: "mongo_only",
        },
        {
          entityId: "org-1",
          entityName: "Role disagrees",
          entityType: "organization",
          role: "member",
          roleEvidence: "verified_mismatch",
        },
        {
          entityId: "org-2",
          entityName: "Role lookup failed",
          entityType: "organization",
          role: "admin",
          roleEvidence: "unavailable",
        },
        {
          entityId: "org-3",
          entityName: "Separate seat",
          entityType: "organization",
          role: "founder",
          roleEvidence: "staff_separate",
        },
        {
          entityId: "org-4",
          entityName: "Matched role",
          entityType: "organization",
          role: "editor",
          roleEvidence: "verified_match",
        },
      ],
    });
    expect(screen.getByText("Guardian")).toBeInTheDocument();
    expect(screen.getByText("Member")).toBeInTheDocument();
    expect(
      screen.getByText(
        /Recorded role differs from WorkOS; needs reconciliation/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/WorkOS role could not be verified/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /Separate entity membership. Staff permissions are checked separately/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Editor")).toBeInTheDocument();
    expect(screen.queryByText("Admin console")).toBeNull();
    expect(screen.queryByText(/You can /)).toBeNull();
  });

  it("shows canonical staff name and role without an organization seat or admin grant", () => {
    profile("", {
      person,
      staffAffiliation: {
        status: "verified",
        name: "Canonical staff organization",
        roleSlugs: ["staff-admin"],
      },
      organizations: [
        {
          entityId: "family-1",
          entityName: "Our family",
          entityType: "family",
          role: "guardian",
          roleEvidence: "verified_match",
        },
      ],
    });
    expect(screen.getByText("Staff affiliation")).toBeInTheDocument();
    expect(screen.getAllByText("Canonical staff organization")).toHaveLength(1);
    expect(screen.getByText("Staff-admin")).toBeInTheDocument();
    expect(
      screen.getByText(/Platform permissions are checked separately/),
    ).toBeInTheDocument();
    expect(screen.getByText("Guardian")).toBeInTheDocument();
    expect(screen.queryByText("Your organizations")).toBeNull();
    expect(screen.queryByText("Admin console")).toBeNull();
  });

  it("shows an unavailable staff proof without inventing an affiliation", () => {
    profile("", {
      person,
      staffAffiliation: { status: "unavailable" },
      organizations: [
        {
          entityId: "family-1",
          entityName: "Our family",
          entityType: "family",
          role: "guardian",
          roleEvidence: "verified_match",
        },
      ],
    });
    expect(
      screen.getByText(/Your staff affiliation could not be verified/),
    ).toHaveAttribute("role", "status");
    expect(screen.getByText("Guardian")).toBeInTheDocument();
    expect(screen.queryByText("Admin console")).toBeNull();
  });

  it("shows verified rows but explicitly warns about an incomplete directory", () => {
    profile("", {
      person,
      membershipsDegraded: true,
      organizations: [
        {
          entityId: "family-1",
          entityName: "Our family",
          entityType: "family",
          role: "guardian",
          roleEvidence: "verified_match",
        },
      ],
    });
    expect(screen.getByText("Guardian")).toBeInTheDocument();
    expect(
      screen.getByText(/Some memberships could not be verified/),
    ).toHaveAttribute("role", "status");
  });

  it("distinguishes a failed membership read from an empty list", () => {
    profile("", { person, organizations: null });
    expect(
      screen.getByText(/Your memberships could not be loaded/),
    ).toHaveAttribute("role", "status");
    expect(screen.queryByText("You are not in an organization.")).toBeNull();
  });

  it("saves one full name and shows it", async () => {
    updateProfileAction.mockResolvedValue({ ok: true });
    profile("", { person });
    fireEvent.click(screen.getByRole("button", { name: /name/i }));
    const field = screen.getByRole("textbox");
    expect(field).toHaveValue("Tendai Moyo");
    fireEvent.change(field, { target: { value: "Rudo Moyo" } });
    fireEvent.click(screen.getByRole("button", { name: /^save/i }));
    expect(await screen.findByText("Rudo Moyo")).toBeInTheDocument();
    expect(updateProfileAction).toHaveBeenCalledWith({ name: "Rudo Moyo" });
  });

  it("shows the person's own addresses", async () => {
    addresses.getMyAddressesAction.mockResolvedValue({
      home: "Avondale, Harare",
      work: "",
      canSave: true,
    });
    profile("", { person });
    expect(await screen.findByText("Avondale, Harare")).toBeTruthy();
    expect(screen.getByText("Work address")).toBeTruthy();
  });

  it("saves an address through the form", async () => {
    addresses.getMyAddressesAction.mockResolvedValue({
      home: "",
      work: "",
      canSave: true,
    });
    addresses.saveMyAddressAction.mockResolvedValue({ ok: true });
    profile("section=home", { person });
    const field = await screen.findByRole("textbox", { name: "Home address" });
    fireEvent.change(field, { target: { value: "Avondale, Harare" } });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() =>
      expect(addresses.saveMyAddressAction).toHaveBeenCalledWith(
        "home",
        "Avondale, Harare",
      ),
    );
  });

  it("leaves them out for a child and when they can't be read", async () => {
    addresses.getMyAddressesAction.mockResolvedValue({
      home: "",
      work: "",
      canSave: false,
    });
    profile("", { person });
    await waitFor(() =>
      expect(addresses.getMyAddressesAction).toHaveBeenCalled(),
    );
    expect(screen.queryByText("Home address")).toBeNull();
  });

  it("asks a visitor to sign in, and reads nothing", () => {
    profile("section=work");
    expect(link(/Sign in.*Then you can add this/).getAttribute("href")).toBe(
      signInHref("/profile?section=work"),
    );
    expect(addresses.getMyAddressesAction).not.toHaveBeenCalled();
  });

  it("asks a signed-out reader to sign in to keep interests and activities", async () => {
    profile("tab=interests");
    expect(
      await screen.findByRole("button", { name: "Football" }),
    ).toHaveAttribute("aria-pressed", "false");
    // On the card, and beside the choices.
    for (const signIn of screen.getAllByRole("link", { name: "Sign in" }))
      expect(signIn).toHaveAttribute(
        "href",
        signInHref("/profile?tab=interests"),
      );
  });

  it("opens the activities of the interests chosen on this device", async () => {
    localStorage.setItem("mukoko-interests", JSON.stringify(["agriculture"]));
    profile("tab=activities");
    expect(
      await screen.findByRole("heading", { name: "Agriculture" }),
    ).toBeInTheDocument();
    // On the card, and beside the choices.
    for (const signIn of screen.getAllByRole("link", { name: "Sign in" }))
      expect(signIn).toHaveAttribute(
        "href",
        signInHref("/profile?tab=activities"),
      );
  });

  it("My news: saved stories and countries; the dashboard only when signed in", () => {
    profile("tab=news");
    expect(link(/Saved stories/)).toHaveAttribute("href", "/saved");
    expect(
      screen.getByRole("button", { name: "Add a country" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Publisher dashboard")).toBeNull();
  });

  it("the Bundu apps section names this app and leaves the family app out", () => {
    profile("section=apps");
    expect(screen.getByText("You are here")).toBeInTheDocument();
    expect(screen.queryByText("Bundu Family")).toBeNull();
  });
});

describe("Settings", () => {
  it("changes the theme and the contrast at once", async () => {
    settings();
    fireEvent.click(screen.getByRole("radio", { name: "Dark" }));
    await waitFor(() => expect(document.documentElement).toHaveClass("dark"));
    fireEvent.click(screen.getByRole("radio", { name: "Higher" }));
    await waitFor(() =>
      expect(document.documentElement).toHaveAttribute("data-contrast", "more"),
    );
  });

  it("offers sign out only to someone signed in", () => {
    settings().unmount();
    expect(screen.queryByText("Sign out")).toBeNull();
    settings("", person);
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(signOut).toHaveBeenCalledWith({ returnTo: "/" });
  });

  it("says plainly that News sends no notifications", () => {
    settings("tab=notifications");
    expect(
      screen.getByText("Mukoko News sends no notifications"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("sends the reader to the account's one Security page for devices", () => {
    settings("tab=security", person);
    expect(
      screen.getByRole("link", { name: /Where you are signed in/ }),
    ).toHaveAttribute("href", "https://identity.mukoko.com/security?app=news");
  });

  it("signs out here without the Security page", () => {
    settings("tab=security", person);
    fireEvent.click(screen.getByRole("button", { name: /sign out/i }));
    expect(signOut).toHaveBeenCalledWith({ returnTo: "/" });
  });

  it("asks someone signed out to sign in first", () => {
    settings("tab=security");
    expect(
      screen.getByRole("link", { name: /Then you can see where/ }),
    ).toHaveAttribute("href", signInHref("/settings?tab=security"));
    expect(screen.queryByRole("button", { name: /sign out/i })).toBeNull();
  });
});

it("puts a membership in words", () => {
  expect(allowsLine(["entity:read"])).toBe("You can see it");
  expect(allowsLine(["entity:read", "entity:manage", "entity:members"])).toBe(
    "You can see, change and add people to it",
  );
  expect(allowsLine([])).toBe("");
  expect(roleLabel("Head of News", "admin")).toBe("Head of News");
  expect(roleLabel(null, "admin")).toBe("Admin");
  expect(roleLabel(null, null)).toBe("Member");
});

it("changes page inside the app, and leaves the rest to the browser", () => {
  const press = (href: string, over = {}) => {
    const target = document.createElement("a");
    target.setAttribute("href", href);
    return inAppHref({
      target,
      button: 0,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      defaultPrevented: false,
      ...over,
    });
  };
  expect(press("/settings?tab=privacy")).toBe("/settings?tab=privacy");
  expect(press("/help", { metaKey: true })).toBeNull();
  expect(press("https://weather.mukoko.com")).toBeNull();
  expect(press("//weather.mukoko.com")).toBeNull();
  expect(press("/sign-in?returnTo=%2Fprofile")).toBeNull();
});
