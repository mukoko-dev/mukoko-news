"use client";

import { IdentityError } from "@/components/identity/IdentityError";

export default function SettingsError(props: {
  error: Error;
  reset: () => void;
}) {
  return <IdentityError {...props} what="settings" />;
}
