"use client";

// TODO(mzizi): https://github.com/mzizi-dev/mzizi-registry/pull/909
// Map the surface edge to the reader’s outline preference. Upstream SHA-256
// f40d2ce6a2d17107ba6ffd726673dc993e272fc3618ba6bf765a6b2d556b655c

import * as React from "react";
import { cn } from "@/lib/utils";
import { useMziziHarness } from "@/lib/harness";

/**
 * MZIZI UPDATE PROMPT — tells people a new version is ready and lets them choose when to
 * take it. `size="compact"` is the small badge: one row, for an update that can wait.
 *
 * Accessibility. An optional update is a status message (WCAG 4.1.3): it is announced
 * politely and never takes focus, so nobody loses their place or what they are typing.
 * The live region stays mounted while the prompt is hidden, because a region that arrives
 * together with its text is often not announced. A critical update asks for a decision, so
 * it alone is an `alertdialog`, named and described by its text, with focus on "Update".
 *
 * The host decides what `onUpdate` does. It should reload only the window the person
 * pressed it in, and keep `visible` false while they are filling something in.
 */
interface MziziUpdatePromptProps {
  visible?: boolean;
  version?: string;
  /** The release running in this window. Only shown beside a known offer. */
  currentVersion?: string;
  isCritical?: boolean;
  /** `compact` is the one-row badge. A critical update always draws the full card. */
  size?: "default" | "compact";
  onUpdate?: () => void;
  onDismiss?: () => void;
  className?: string;
}

const ENTRANCE =
  "motion-safe:animate-[nyuchi-fade-slide-up_200ms_ease-out_both]";
const POSITION =
  "fixed right-4 bottom-20 max-md:bottom-[calc(6.125rem+env(safe-area-inset-bottom,0px))] left-4 z-50 mx-auto border border-outline bg-card shadow-2xl";
const SURFACE = {
  default: "max-w-sm rounded-[var(--radius-xl,17px)] p-4",
  compact:
    "flex w-fit items-center gap-3 rounded-[var(--radius-xl,17px)] py-1.5 pr-1.5 pl-4",
};
const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";
const UPDATE = `rounded-full bg-primary text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 ${FOCUS}`;
const DISMISS = `rounded-full text-sm font-medium text-foreground transition-colors ${FOCUS}`;

export function MziziUpdatePrompt({
  visible = false,
  version,
  currentVersion,
  isCritical = false,
  size = "default",
  onUpdate,
  onDismiss,
  className,
}: MziziUpdatePromptProps) {
  const { log } = useMziziHarness("update-prompt");
  const id = React.useId();
  const updateRef = React.useRef<HTMLButtonElement>(null);
  const compact = size === "compact" && !isCritical;

  React.useEffect(() => {
    if (visible) log.info(`update_prompt: v${version} critical=${isCritical}`);
  }, [visible, version, isCritical, log]);

  React.useEffect(() => {
    if (visible && isCritical) updateRef.current?.focus();
  }, [visible, isCritical]);

  const ready = version
    ? `Version ${version} is ready.`
    : "A new version is ready.";
  const next = isCritical
    ? "This update is required to continue."
    : "Refresh to get the latest improvements.";

  const body =
    version && currentVersion
      ? `${ready} You have ${currentVersion}.${isCritical ? ` ${next}` : ""}`
      : compact
        ? `Version ${version}`
        : `${ready} ${next}`;

  return (
    <div
      data-slot="mzizi-update-prompt"
      data-portal="https://mzizi.dev/components/mzizi-update-prompt"
      data-state={visible ? "open" : "closed"}
      data-size={compact ? "compact" : "default"}
      role={visible ? (isCritical ? "alertdialog" : "group") : undefined}
      aria-labelledby={visible ? `${id}-title` : undefined}
      aria-describedby={visible && isCritical ? `${id}-body` : undefined}
      className={
        visible
          ? cn(
              POSITION,
              SURFACE[compact ? "compact" : "default"],
              ENTRANCE,
              className,
            )
          : "sr-only"
      }
    >
      <div role={isCritical ? undefined : "status"} className="min-w-0">
        {visible && (
          <>
            <p id={`${id}-title`} className="text-sm font-semibold">
              {isCritical ? "Critical update required" : "Update available"}
            </p>
            {(version || !compact) && (
              <p
                id={`${id}-body`}
                className={cn(
                  "text-sm text-foreground [overflow-wrap:anywhere]",
                  !compact && "mt-1",
                )}
              >
                {body}
              </p>
            )}
          </>
        )}
      </div>
      {visible && (
        <div
          className={
            compact ? "flex shrink-0 items-center gap-2" : "mt-3 flex gap-2"
          }
        >
          <button
            ref={updateRef}
            type="button"
            onClick={onUpdate}
            className={cn(
              UPDATE,
              compact ? "min-h-[45px] px-3" : "min-h-[48px] flex-1",
            )}
          >
            Update
          </button>
          {!isCritical && onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              className={cn(
                DISMISS,
                compact
                  ? "min-h-[45px] px-3 hover:bg-muted"
                  : "min-h-[48px] bg-muted px-4 hover:bg-muted/80",
              )}
            >
              Later
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// Contract runners resolve the component by its cross-format title.
export { MziziUpdatePrompt as UpdatePrompt };
export type { MziziUpdatePromptProps };

/**
 * Whether the person has typed or chosen something since they came to this
 * page, which a reload would lose. It clears when they move to another page,
 * not on submit, because a submit can fail and leave their words where they
 * are. Search boxes don't count.
 */
export function useUpdateFormGuard(pageKey: string | null): boolean {
  const [touched, setTouched] = React.useState(false);

  React.useEffect(() => {
    const onInput = (event: Event) => {
      const el = event.target;
      if (!(el instanceof Element)) return;
      if (el.closest('[role="search"], [type="search"]')) return;
      setTouched(true);
    };
    // Radix's Select fires only `change`. A text field fires `change` too, on
    // blur, for words typed on the page before. That must not count here, or
    // pressing "Update" would hide the card under the person's finger.
    const onChange = (event: Event) => {
      if (event.target instanceof HTMLSelectElement) onInput(event);
    };
    document.addEventListener("input", onInput, true);
    document.addEventListener("change", onChange, true);
    return () => {
      document.removeEventListener("input", onInput, true);
      document.removeEventListener("change", onChange, true);
      setTouched(false);
    };
  }, [pageKey]);

  return touched;
}
