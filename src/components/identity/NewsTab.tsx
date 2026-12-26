"use client";

/**
 * The My news tab: saved stories, the countries the feed draws from, and the
 * publisher's page. Countries are kept on this device: the shared person
 * record has no field for them.
 */

import { useEffect, useMemo, useState } from "react";
import { MultiSelect, SelectedBadge } from "@/components/ui/multi-select";
import {
  SettingsLinkRow,
  SettingsSection,
} from "@/components/ui/settings-layout";
import { usePreferences } from "@/contexts/preferences-context";
import { getCountriesAction } from "@/lib/actions/feed";
import { STATIC_COUNTRIES, type CountryOption } from "@/lib/countries";
import { Bookmark, Newspaper, Star } from "@/lib/icons";

export function NewsTab({ signedIn }: { signedIn: boolean }) {
  return (
    <>
      <SettingsSection title="Your stories" quiet rows>
        <SettingsLinkRow
          icon={<Bookmark />}
          label="Saved stories"
          value="Stories you kept for later"
          href="/saved"
        />
      </SettingsSection>
      <Countries />
      {signedIn && (
        <SettingsSection title="For publishers" quiet rows>
          <SettingsLinkRow
            icon={<Newspaper />}
            label="Publisher dashboard"
            value="Your publication, its feeds and its verification"
            href="/dashboard"
          />
        </SettingsSection>
      )}
    </>
  );
}

function Countries() {
  const {
    selectedCountries,
    primaryCountry,
    toggleCountry,
    setPrimaryCountry,
  } = usePreferences();
  // The list that comes with the app stands in until the full one is read, and
  // stays if that fails.
  const [countries, setCountries] = useState<CountryOption[]>(STATIC_COUNTRIES);

  useEffect(() => {
    let current = true;
    getCountriesAction()
      .then((rows) => {
        if (current) setCountries(rows);
      })
      .catch((error) => console.error("Failed to load countries:", error));
    return () => {
      current = false;
    };
  }, []);

  const options = useMemo(
    () =>
      countries.map((c) => ({ value: c.code, label: c.name, icon: c.flag })),
    [countries],
  );

  return (
    <SettingsSection
      title="Countries"
      description="Your feed draws from these. Press one you chose to make it the main one."
      quiet
    >
      <MultiSelect
        options={options}
        selected={selectedCountries}
        onToggle={toggleCountry}
        triggerLabel="Add a country"
        searchPlaceholder="Search countries"
        emptyText="No country matches that."
        renderBadge={(option) => {
          const main = primaryCountry === option.value;
          return (
            <SelectedBadge
              option={option}
              tone={main ? "primary" : "default"}
              onRemove={() => toggleCountry(option.value)}
            >
              <button
                type="button"
                onClick={() => setPrimaryCountry(option.value)}
                aria-pressed={main}
                className="inline-flex items-center gap-1.5"
              >
                <span aria-hidden="true">{option.icon}</span>
                {option.label}
                {main && (
                  <>
                    <Star className="size-3 fill-current" aria-hidden="true" />
                    <span className="sr-only">(main)</span>
                  </>
                )}
              </button>
            </SelectedBadge>
          );
        }}
      />
    </SettingsSection>
  );
}
