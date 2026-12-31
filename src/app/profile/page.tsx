import "@/app/mzizi-profile-tokens.css";
import "@/app/mzizi-profile.css";
import type { Metadata } from "next";
import { PageContainer } from "@/components/layout/page-container";
import { ProfileView } from "@/components/identity/ProfileView";
import { getMyAdminAccessAction } from "@/lib/actions/admin-access";
import { readProfileMemberships } from "@/lib/profile-memberships";
import { getFullUrl } from "@/lib/constants";
import { readIdentity } from "@/lib/identity-page";

export const metadata: Metadata = {
  title: "Profile",
  description:
    "Your name, interests, activities and news preferences in Mukoko News.",
  alternates: { canonical: getFullUrl("/profile") },
  robots: { index: false, follow: false },
};

// Who is signed in is read for each request, so this is never prerendered.
export const dynamic = "force-dynamic";

/** Opens without an account too: everything but the name works there. */
export default async function ProfilePage() {
  const person = await readIdentity();
  const [memberships, admin] = person
    ? await Promise.all([readProfileMemberships(), getMyAdminAccessAction()])
    : [null, null];
  return (
    <PageContainer>
      <ProfileView
        person={person}
        organizations={person ? (memberships?.members ?? null) : []}
        membershipsDegraded={memberships?.degraded ?? false}
        staffAffiliation={
          memberships?.staffAffiliation ?? {
            status: person ? "unavailable" : "none",
          }
        }
        adminTier={admin?.canAccessAdmin ? admin.tierLabel : null}
      />
    </PageContainer>
  );
}
