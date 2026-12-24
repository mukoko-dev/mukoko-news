import "@/app/mzizi-profile-tokens.css";
import "@/app/mzizi-profile.css";
import type { Metadata } from "next";
import { PageContainer } from "@/components/layout/page-container";
import { SettingsView } from "@/components/identity/SettingsView";
import { getFullUrl } from "@/lib/constants";
import { readIdentity } from "@/lib/identity-page";

export const metadata: Metadata = {
  title: "Settings",
  description: "Theme, contrast, privacy and security in Mukoko News.",
  alternates: { canonical: getFullUrl("/settings") },
  robots: { index: false, follow: false },
};

// Who is signed in is read for each request, so this is never prerendered.
export const dynamic = "force-dynamic";

/** Opens without an account too: the theme and contrast are for everyone. */
export default async function SettingsPage() {
  return (
    <PageContainer>
      <SettingsView person={await readIdentity()} />
    </PageContainer>
  );
}
