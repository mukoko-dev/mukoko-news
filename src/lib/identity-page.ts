/**
 * What the Profile and Settings pages read on the server: who is signed in,
 * from `identity.persons` first (the record every Mukoko app shows) and the
 * session where that has nothing. Null when nobody is.
 */

import { withAuth } from "@workos-inc/authkit-nextjs";
import { getMyProfileAction } from "@/lib/actions/profile";

export interface IdentityPerson {
  name: string;
  email: string | null;
  pictureUrl: string | null;
}

export async function readIdentity(): Promise<IdentityPerson | null> {
  const { user } = await withAuth();
  if (!user) return null;
  const profile = await getMyProfileAction();
  return {
    name:
      profile?.name ||
      [profile?.givenName, profile?.familyName].filter(Boolean).join(" ") ||
      user.email ||
      "Signed in",
    email: user.email ?? null,
    pictureUrl: profile?.picture ?? null,
  };
}
