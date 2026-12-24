import { PageContainer } from "@/components/layout/page-container";
import { Skeleton } from "@/components/ui/skeleton";

/** Profile and Settings while they load: the card, the tab bar, two sections. */
export function IdentitySkeleton({ label }: { label: string }) {
  return (
    <PageContainer>
      <div role="status" aria-label={label} className="flex flex-col gap-3.5">
        <Skeleton className="h-60 w-full rounded-[var(--radius-card)]" />
        <Skeleton className="h-12 w-full rounded-[var(--radius-card)]" />
        <Skeleton className="h-40 w-full rounded-[var(--radius-card)]" />
        <Skeleton className="h-40 w-full rounded-[var(--radius-card)]" />
      </div>
    </PageContainer>
  );
}
