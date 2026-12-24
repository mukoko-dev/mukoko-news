"use client";

/**
 * Settings, in four tabs: General, Notifications, Privacy and Security. It
 * holds what this app can really do; a setting it does not have is left out.
 */

import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@workos-inc/authkit-nextjs/components";
import {
  FileText,
  HelpCircle,
  Info,
  LogOut,
  Monitor,
  Shield,
  Smartphone,
  Tablet,
  User,
} from "@/lib/icons";
import {
  DeviceList,
  ThemeChoice,
  type SignedInDevice as DeviceRow,
} from "@/components/ui/mzizi-profile-parts";
import {
  SettingsChoice,
  SettingsLinkRow,
  SettingsRow,
  SettingsSection,
} from "@/components/ui/settings-layout";
import { useTheme } from "@/components/theme-provider";
import { getMyDevicesAction, signOutDeviceAction } from "@/lib/actions/devices";
import type { ContrastPreference } from "@/lib/appearance";
import { lastActiveLabel } from "@/lib/device-display";
import type { SignedInDevice } from "@/lib/device-sessions";
import { SETTINGS_TABS, settingsHref, signInHref } from "@/lib/identity-links";
import type { IdentityPerson } from "@/lib/identity-page";
import { IdentityPage } from "./IdentityPage";
import { useTabAddress } from "./use-tab-address";

export function SettingsView({ person }: { person: IdentityPerson | null }) {
  const { tab, openTab } = useTabAddress(SETTINGS_TABS);
  const signedIn = person !== null;
  return (
    <IdentityPage
      view="settings"
      person={person}
      tabs={SETTINGS_TABS}
      activeTab={tab}
      onTabChange={openTab}
      columns
    >
      {tab === "notifications" ? (
        <NotificationsTab />
      ) : tab === "privacy" ? (
        <PrivacyTab />
      ) : tab === "security" ? (
        <SecurityTab signedIn={signedIn} />
      ) : (
        <GeneralTab signedIn={signedIn} />
      )}
    </IdentityPage>
  );
}

// ── General ────────────────────────────────────────────────────────────────

const CONTRASTS: { value: ContrastPreference; label: string }[] = [
  { value: "system", label: "Same as your device" },
  { value: "off", label: "Standard" },
  { value: "on", label: "Higher" },
];

function GeneralTab({ signedIn }: { signedIn: boolean }) {
  const { theme, setTheme, contrast, setContrast } = useTheme();
  const { signOut } = useAuth();
  return (
    <>
      <SettingsSection title="Theme" quiet rows>
        <ThemeChoice value={theme} onValueChange={setTheme} />
      </SettingsSection>
      <SettingsSection
        title="Contrast"
        description="Higher contrast draws an edge around cards and makes small text stand out more."
        quiet
        rows
      >
        <SettingsChoice
          label="Contrast"
          options={CONTRASTS}
          value={contrast}
          onValueChange={(next) => setContrast(next as ContrastPreference)}
        />
      </SettingsSection>
      <SettingsSection title="Help and about" quiet rows>
        <SettingsLinkRow
          icon={<HelpCircle />}
          label="Help"
          value="Guides and answers"
          href="/help"
        />
        <SettingsLinkRow
          icon={<Info />}
          label="About"
          value="What Mukoko News is and who builds it"
          href="/about"
        />
      </SettingsSection>
      <SettingsSection title="Account" quiet rows>
        {signedIn ? (
          <SettingsLinkRow
            icon={<LogOut />}
            label="Sign out"
            tone="danger"
            onClick={() => void signOut({ returnTo: "/" })}
          />
        ) : (
          <SettingsLinkRow
            icon={<User />}
            label="Sign in"
            href={signInHref(settingsHref())}
          />
        )}
      </SettingsSection>
    </>
  );
}

// ── Notifications ──────────────────────────────────────────────────────────

/** This app sends none. The tab says so, where the other apps have switches. */
function NotificationsTab() {
  return (
    <SettingsSection title="Notifications" quiet rows>
      <SettingsRow
        label="Mukoko News sends no notifications"
        description="If that changes, you choose here which ones you get."
      />
    </SettingsSection>
  );
}

// ── Privacy ────────────────────────────────────────────────────────────────

function PrivacyTab() {
  return (
    <>
      <SettingsSection title="Where your choices are kept" quiet rows>
        <SettingsRow
          label="On your account"
          description="Your name, interests, activities and saved stories, when you are signed in."
        />
        <SettingsRow
          label="On this device"
          description="Your theme, contrast and countries, and your place for the weather if you shared it."
        />
      </SettingsSection>
      <SettingsSection title="Your data" quiet rows>
        <SettingsLinkRow
          icon={<Shield />}
          label="Privacy"
          value="What we collect, and what we do not"
          href="/privacy"
        />
        <SettingsLinkRow
          icon={<FileText />}
          label="Terms"
          value="Terms of use"
          href="/terms"
        />
      </SettingsSection>
    </>
  );
}

// ── Security ───────────────────────────────────────────────────────────────

const DEVICE_ICONS = {
  phone: <Smartphone />,
  tablet: <Tablet />,
  desktop: <Monitor />,
};

/** A signed-in device in the words Mzizi's list shows. */
export function deviceRow(device: SignedInDevice, now: number): DeviceRow {
  return {
    id: device.id,
    name: device.label,
    current: device.current,
    detail: lastActiveLabel(device.lastActiveAt, now),
    icon: DEVICE_ICONS[device.formFactor],
  };
}

function SecurityTab({ signedIn }: { signedIn: boolean }) {
  if (signedIn) return <Devices />;
  return (
    <SettingsSection title="Your account" quiet rows>
      <SettingsLinkRow
        icon={<User />}
        label="Sign in"
        value="Then you can see where you are signed in"
        href={signInHref(settingsHref("security"))}
      />
    </SettingsSection>
  );
}

function Devices() {
  const [devices, setDevices] = useState<DeviceRow[]>();
  const [failed, setFailed] = useState(false);
  const [asked, setAsked] = useState(0);

  useEffect(() => {
    // Only the newest answer counts, and none after the tab is left.
    let current = true;
    getMyDevicesAction().then(
      (list) => {
        if (!current) return;
        if (!list) {
          setFailed(true);
          return;
        }
        const now = Date.now();
        setDevices(list.map((d) => deviceRow(d, now)));
        setFailed(false);
      },
      () => {
        if (current) setFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [asked]);

  const signOut = useCallback(async (id: string) => {
    const { ok } = await signOutDeviceAction(id);
    if (!ok) throw new Error("The device was not signed out.");
    setDevices((list) => list?.filter((d) => d.id !== id));
  }, []);

  return (
    <SettingsSection title="Where you are signed in" quiet rows>
      <DeviceList
        devices={devices}
        loading={!devices && !failed}
        failed={!devices && failed}
        onRetry={() => {
          setFailed(false);
          setAsked((n) => n + 1);
        }}
        onSignOut={signOut}
      />
    </SettingsSection>
  );
}
