"use client";

/**
 * A reader's Profile, in four tabs: You, Interests, Activities and My news.
 * It opens without an account too, because everything but the name works there.
 */

import { LayoutGrid, ShieldCheck } from "@/lib/icons";
import {
  ActivityPicker,
  AppList,
  InterestPicker,
  OrganizationList,
} from "@/components/ui/mzizi-profile-parts";
import {
  isAddressKind,
  type AddressKind,
  type MyAddresses,
} from "@/lib/addresses";
import { bunduAppsFor } from "@/components/ui/app-switcher";
import {
  SettingsLinkRow,
  SettingsSection,
} from "@/components/ui/settings-layout";
import { NEWS_ADMIN_URL } from "@/lib/admin-console";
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
import {
  ADDRESS_SECTIONS,
  AddressRows,
  AddressSection,
  useAddresses,
} from "./Addresses";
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
  const address = tab === "you" && isAddressKind(section) ? section : null;
  const signedIn = person !== null;

  const mine = useAddresses(signedIn);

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
          : address
            ? {
                id: address,
                ...ADDRESS_SECTIONS[address],
                onBack: closeSection,
              }
            : undefined
      }
    >
      {apps ? (
        <SettingsSection title="Bundu apps" hideTitle rows>
          <AppList apps={bunduAppsFor()} currentApp="news" />
        </SettingsSection>
      ) : address ? (
        <AddressSection kind={address} signedIn={signedIn} {...mine} />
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
          addresses={mine.addresses}
          onOpenAddress={openSection}
          organizations={organizations}
          adminTier={adminTier}
          onOpenApps={() => openSection("apps")}
        />
      )}
    </IdentityPage>
  );
}

function YouTab({
  addresses,
  onOpenAddress,
  organizations,
  adminTier,
  onOpenApps,
}: {
  addresses: MyAddresses | null | undefined;
  onOpenAddress: (kind: AddressKind) => void;
  organizations: EntityAccess[];
  adminTier: string | null;
  onOpenApps: () => void;
}) {
  return (
    <>
      <SettingsSection title="Your account" quiet rows>
        <AddressRows addresses={addresses} onOpen={onOpenAddress} />
        {/* Only a link: the console checks who is asking on every request. */}
        {adminTier && (
          <SettingsLinkRow
            icon={<ShieldCheck />}
            label="Admin console"
            value={`Signed in with ${adminTier} access`}
            href={NEWS_ADMIN_URL}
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
