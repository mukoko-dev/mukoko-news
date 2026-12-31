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
import type {
  ProfileMembership,
  StaffAffiliation,
  RoleEvidence,
} from "@/lib/profile-memberships";
import {
  PROFILE_TABS,
  profileHref,
  signInHref,
  type ProfileTabId,
} from "@/lib/identity-links";
import type { IdentityPerson } from "@/lib/identity-page";
import { roleLabel } from "@/lib/membership-words";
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
  membershipsDegraded = false,
  staffAffiliation = { status: "none" },
  adminTier,
}: {
  person: IdentityPerson | null;
  organizations: ProfileMembership[] | null;
  membershipsDegraded?: boolean;
  staffAffiliation?: StaffAffiliation;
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
          membershipsDegraded={membershipsDegraded}
          staffAffiliation={staffAffiliation}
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
  membershipsDegraded,
  staffAffiliation,
  adminTier,
  onOpenApps,
}: {
  addresses: MyAddresses | null | undefined;
  onOpenAddress: (kind: AddressKind) => void;
  organizations: ProfileMembership[] | null;
  membershipsDegraded: boolean;
  staffAffiliation: StaffAffiliation;
  adminTier: string | null;
  onOpenApps: () => void;
}) {
  const families = organizations?.filter((o) => o.entityType === "family");
  const other = organizations?.filter((o) => o.entityType !== "family");
  const roleNotes: Partial<Record<RoleEvidence, string>> = {
    verified_mismatch:
      "Recorded role differs from WorkOS; needs reconciliation.",
    unavailable: "WorkOS role could not be verified.",
    staff_separate:
      "Separate entity membership. Staff permissions are checked separately.",
  };
  const display = (rows: ProfileMembership[]) =>
    rows.map((o) => ({
      id: o.entityId,
      name:
        o.entityName ??
        (o.entityType === "family" ? "Unnamed family" : "Unnamed organization"),
      role: o.role?.trim() ? roleLabel(null, o.role) : "Role unavailable",
      allows: roleNotes[o.roleEvidence],
    }));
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
      {(organizations === null || membershipsDegraded) && (
        <SettingsSection title="Your memberships" quiet rows>
          <p role="status">
            {organizations === null
              ? "Your memberships could not be loaded. Please try again later."
              : "Some memberships could not be verified. The list may be incomplete."}
          </p>
        </SettingsSection>
      )}
      {organizations !== null && staffAffiliation.status !== "none" && (
        <SettingsSection title="Staff affiliation" quiet rows>
          {staffAffiliation.status === "verified" ? (
            <OrganizationList
              organizations={[
                {
                  id: "verified-staff-affiliation",
                  name: staffAffiliation.name,
                  role: staffAffiliation.roleSlugs.length
                    ? staffAffiliation.roleSlugs
                        .map((slug) => roleLabel(null, slug))
                        .join(", ")
                    : "Staff role unavailable",
                  allows:
                    "Staff affiliation only. Platform permissions are checked separately.",
                },
              ]}
            />
          ) : (
            <p role="status">Your staff affiliation could not be verified.</p>
          )}
        </SettingsSection>
      )}
      {!!families?.length && (
        <SettingsSection title="Your families" quiet rows>
          <OrganizationList organizations={display(families)} />
        </SettingsSection>
      )}
      {!!other?.length && (
        <SettingsSection title="Your organizations" quiet rows>
          <OrganizationList organizations={display(other)} />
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
