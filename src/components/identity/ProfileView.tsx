"use client";

/**
 * A reader's Profile, in four tabs: You, Interests, Activities and My news.
 * It opens without an account too, because everything but the name works there.
 */

import { LayoutGrid, ShieldCheck, User } from "@/lib/icons";
import {
  ActivityPicker,
  AppList,
  InterestPicker,
  OrganizationList,
} from "@/components/ui/mzizi-profile-parts";
import { bunduAppsFor } from "@/components/ui/app-switcher";
import {
  SettingsLinkRow,
  SettingsSection,
} from "@/components/ui/settings-layout";
import type { EntityAccess } from "@/lib/auth/entity-access";
import {
  PROFILE_TABS,
  profileHref,
  signInHref,
  type ProfileTabId,
} from "@/lib/identity-links";
import type { IdentityPerson } from "@/lib/identity-page";
import { allowsLine, roleLabel } from "@/lib/membership-words";
import { useSharedActivities } from "@/lib/use-shared-activities";
import { useSharedInterests } from "@/lib/use-shared-interests";
import { IdentityPage } from "./IdentityPage";
import { NewsTab } from "./NewsTab";
import { useTabAddress } from "./use-tab-address";

export function ProfileView({
  person,
  organizations,
  adminTier,
}: {
  person: IdentityPerson | null;
  organizations: EntityAccess[];
  /** The kind of staff access, or null for everyone else. */
  adminTier: string | null;
}) {
  const { tab, section, openTab, openSection, closeSection } =
    useTabAddress(PROFILE_TABS);
  const apps = tab === "you" && section === "apps";
  const signedIn = person !== null;

  return (
    <IdentityPage
      view="profile"
      person={person}
      tabs={PROFILE_TABS}
      activeTab={tab}
      onTabChange={openTab}
      columns={tab === "you"}
      section={
        apps
          ? {
              id: "apps",
              title: "Bundu apps",
              description: "One account works in all of them.",
              onBack: closeSection,
            }
          : undefined
      }
    >
      {apps ? (
        <SettingsSection title="Bundu apps" hideTitle rows>
          <AppList apps={bunduAppsFor()} currentApp="news" />
        </SettingsSection>
      ) : tab === "interests" ? (
        <InterestsTab signedIn={signedIn} />
      ) : tab === "activities" ? (
        <ActivitiesTab
          signedIn={signedIn}
          onAddInterest={() => openTab("interests")}
        />
      ) : tab === "news" ? (
        <NewsTab signedIn={signedIn} />
      ) : (
        <YouTab
          signedIn={signedIn}
          organizations={organizations}
          adminTier={adminTier}
          onOpenApps={() => openSection("apps")}
        />
      )}
    </IdentityPage>
  );
}

function YouTab({
  signedIn,
  organizations,
  adminTier,
  onOpenApps,
}: {
  signedIn: boolean;
  organizations: EntityAccess[];
  adminTier: string | null;
  onOpenApps: () => void;
}) {
  return (
    <>
      <SettingsSection title="Your account" quiet rows>
        {!signedIn && (
          <SettingsLinkRow
            icon={<User />}
            label="Sign in"
            value="Keep one name in every Mukoko app"
            href={signInHref(profileHref())}
          />
        )}
        {/* Only a link: /admin checks who is asking on every request. */}
        {adminTier && (
          <SettingsLinkRow
            icon={<ShieldCheck />}
            label="Admin console"
            value={`Signed in with ${adminTier} access`}
            href="/admin"
          />
        )}
        <SettingsLinkRow
          icon={<LayoutGrid />}
          label="Bundu apps"
          value="News, Weather and Events"
          data-section="apps"
          onClick={onOpenApps}
        />
      </SettingsSection>
      {/* An empty list can also mean that it was not read, so nothing is said. */}
      {organizations.length > 0 && (
        <SettingsSection title="Your organizations" quiet rows>
          <OrganizationList
            organizations={organizations.map((o) => ({
              id: o.entityId,
              name: o.entityName ?? "Unnamed organization",
              role: roleLabel(o.title, o.role),
              allows: allowsLine(o.capabilities),
            }))}
          />
        </SettingsSection>
      )}
    </>
  );
}

/** Mzizi's "Sign in to keep these", for a reader who is signed out. */
const keepThese = (signedIn: boolean, tab: ProfileTabId) =>
  signedIn ? undefined : { href: signInHref(profileHref(tab)) };

function InterestsTab({ signedIn }: { signedIn: boolean }) {
  const { interests, ...picks } = useSharedInterests();
  return (
    <InterestPicker
      {...picks}
      interests={[...interests]}
      signIn={keepThese(signedIn, "interests")}
    />
  );
}

function ActivitiesTab({
  signedIn,
  onAddInterest,
}: {
  signedIn: boolean;
  onAddInterest: () => void;
}) {
  const { groups, ...picks } = useSharedActivities();
  const interests = useSharedInterests();
  return (
    <ActivityPicker
      {...picks}
      groups={[...groups]}
      interests={interests.selected}
      loading={picks.loading || interests.loading}
      failed={picks.failed || interests.failed}
      onRetry={() => {
        interests.onRetry();
        picks.onRetry();
      }}
      signIn={keepThese(signedIn, "activities")}
      onAddInterest={onAddInterest}
    />
  );
}
