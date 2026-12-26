"use client";

import { IdentityError } from "@/components/identity/IdentityError";

export default function ProfileError(props: {
  error: Error;
  reset: () => void;
}) {
  return <IdentityError {...props} what="profile" />;
}
