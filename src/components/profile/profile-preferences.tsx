'use client';

import { useEffect, useMemo, useState } from 'react';
import { Globe2, Star, Tag } from 'lucide-react';
import { MultiSelect, SelectedBadge, type MultiSelectOption } from '@/components/ui/multi-select';
import { usePreferences } from '@/contexts/preferences-context';
import { getCategoryEmoji } from '@/lib/constants';
import { STATIC_COUNTRIES, type CountryOption } from '@/lib/countries';
import { getCountriesAction } from '@/lib/actions/feed';
import { useSharedInterests } from '@/lib/use-shared-interests';

/**
 * Feed preferences on /profile.
 *
 * These settings already existed in `PreferencesContext` and were already
 * persisted — but the ONLY places to change them were the first-run onboarding
 * modal and the home feed's inline picker. Once onboarding was dismissed there
 * was no way back to them, which is why the profile page read as empty: the
 * data was there, the surface was not.
 *
 * Interests persist to `identity.persons.interests` for a signed-in user, so
 * they follow the account across devices and across the other Mukoko apps. For a
 * signed-out reader they stay on the device and join the account at sign-in
 * (`useSharedInterests`).
 *
 * Countries remain local-only: the person record has no country field, and
 * inventing one in another domain's schema is the exact failure mode this
 * platform's SSOT rules exist to prevent (the validators are `moderate` and
 * would accept it silently). Where a feed-country preference should live is a
 * schema decision, not one to make from a settings form.
 */
export function ProfilePreferences({ signedIn = false }: { signedIn?: boolean }) {
  const {
    selectedCountries,
    primaryCountry,
    toggleCountry,
    setPrimaryCountry,
  } = usePreferences();
  const { interests, selected, onToggle, loading, failed, onRetry } = useSharedInterests();

  // The country list comes from `places`, the domain that owns geography — not
  // from this app's hand-maintained constant, which nothing kept in sync with
  // it. The static list stands in until the read answers and permanently if it
  // fails: a picker with no countries is worse than a slightly stale one.
  const [countries, setCountries] = useState<CountryOption[]>(STATIC_COUNTRIES);

  useEffect(() => {
    let active = true;
    getCountriesAction()
      .then((rows) => {
        if (active) setCountries(rows);
      })
      .catch((error) => console.error('Failed to load countries:', error));
    return () => {
      active = false;
    };
  }, []);

  // The option lists the two pickers choose from. Memoised so the dropdown does
  // not rebuild every option on each keystroke in its own search field.
  const countryOptions = useMemo<MultiSelectOption[]>(
    () => countries.map((c) => ({ value: c.code, label: c.name, icon: c.flag })),
    [countries]
  );
  const interestOptions = useMemo<MultiSelectOption[]>(
    () =>
      interests.map((i) => ({
        value: i.id,
        label: i.label,
        icon: getCategoryEmoji(i.id),
      })),
    [interests]
  );
  const [savingInterests, setSavingInterests] = useState(false);
  const [interestError, setInterestError] = useState<string | null>(null);

  async function onToggleInterest(id: string) {
    setSavingInterests(true);
    setInterestError(null);
    try {
      await onToggle(id, !selected.includes(id));
    } catch {
      setInterestError('That change was not saved. Try again.');
    } finally {
      setSavingInterests(false);
    }
  }

  return (
    // Not `overflow-hidden`: the open lists hang below the card, and were cut to one row.
    <div className="bg-surface border border-outline rounded-2xl mb-6">
      <h2 className="px-4 py-3 text-xs font-bold uppercase tracking-wider text-text-tertiary border-b border-elevated">
        Your feed
      </h2>

      {/* Countries */}
      <div className="px-4 py-4 border-b border-elevated">
        <div className="flex items-center gap-2 mb-1">
          <Globe2 className="w-4 h-4 text-secondary" aria-hidden="true" />
          <span className="font-medium">Countries</span>
        </div>
        <p id="countries-hint" className="text-xs text-text-secondary mb-3">
          Which countries your feed draws from. Select a country below; tap one of your chosen
          countries to make it your primary.
        </p>
        <MultiSelect
          options={countryOptions}
          selected={selectedCountries}
          onToggle={toggleCountry}
          triggerLabel="Add a country"
          searchPlaceholder="Search countries"
          emptyText="No country matches that."
          aria-describedby="countries-hint"
          renderBadge={(option) => {
            const isPrimary = primaryCountry === option.value;
            return (
              <SelectedBadge
                option={option}
                tone={isPrimary ? 'primary' : 'default'}
                onRemove={() => toggleCountry(option.value)}
              >
                <button
                  type="button"
                  onClick={() => setPrimaryCountry(option.value)}
                  aria-pressed={isPrimary}
                  title={isPrimary ? `${option.label} is your primary country` : `Make ${option.label} your primary country`}
                  className="inline-flex items-center gap-1.5"
                >
                  <span aria-hidden="true">{option.icon}</span>
                  {option.label}
                  {isPrimary ? (
                    <>
                      <Star className="w-3 h-3 fill-current" aria-hidden="true" />
                      <span className="sr-only">(primary)</span>
                    </>
                  ) : null}
                </button>
              </SelectedBadge>
            );
          }}
        />
      </div>

      {/* Interest categories */}
      <div className="px-4 py-4">
        <div className="flex items-center gap-2 mb-1">
          <Tag className="w-4 h-4 text-secondary" aria-hidden="true" />
          <span className="font-medium">Interests</span>
        </div>
        <p className="text-xs text-text-secondary mb-3">
          Topics to surface first. Choosing none shows you everything.
          {signedIn && ' Saved to your Mukoko account, so they follow you across devices.'}
        </p>
        {interestError && (
          <p role="alert" className="text-xs text-warning mb-3">
            {interestError}
          </p>
        )}
        {failed && (
          <p role="alert" className="text-xs text-warning mb-3">
            Your interests did not load.{' '}
            <button type="button" className="underline" onClick={onRetry}>
              Try again
            </button>
          </p>
        )}
        {savingInterests && (
          <p role="status" className="text-xs text-text-tertiary mb-3">
            Saving…
          </p>
        )}
        <MultiSelect
          options={interestOptions}
          selected={selected}
          onToggle={onToggleInterest}
          triggerLabel="Add an interest"
          searchPlaceholder="Search interests"
          emptyText="No interest matches that."
          disabled={savingInterests || loading || failed}
        />
      </div>
    </div>
  );
}
