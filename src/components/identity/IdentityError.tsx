"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { PageContainer } from "@/components/layout/page-container";

/** Profile or Settings could not be drawn. */
export function IdentityError({
  what,
  error,
  reset,
}: {
  what: "profile" | "settings";
  error: Error;
  reset: () => void;
}) {
  useEffect(() => {
    console.error(`[${what}]`, error);
  }, [error, what]);
  return (
    <PageContainer className="flex flex-col items-center gap-4 text-center">
      <h1 className="text-xl font-semibold">Your {what} did not load</h1>
      <Button type="button" onClick={reset}>
        Try again
      </Button>
    </PageContainer>
  );
}
