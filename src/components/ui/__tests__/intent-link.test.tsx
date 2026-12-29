import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const seen = vi.hoisted(() => ({ prefetch: [] as unknown[] }));

vi.mock("next/link", () => ({
  default: ({
    prefetch,
    children,
    ...props
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { prefetch?: unknown }) => {
    seen.prefetch.push(prefetch);
    return <a {...props}>{children}</a>;
  },
}));

import IntentLink from "../intent-link";

const latest = () => seen.prefetch[seen.prefetch.length - 1];

describe("IntentLink", () => {
  beforeEach(() => {
    seen.prefetch.length = 0;
  });

  it("fetches nothing just because it is on screen", () => {
    render(<IntentLink href="/article/1">Story</IntentLink>);
    expect(latest()).toBe(false);
    expect(screen.getByRole("link", { name: "Story" })).toHaveAttribute("href", "/article/1");
  });

  it.each([
    ["hover", fireEvent.mouseEnter],
    ["keyboard focus", fireEvent.focus],
    ["touch", fireEvent.touchStart],
  ])("hands back to Next's own prefetch on %s", (_name, reach) => {
    render(<IntentLink href="/article/1">Story</IntentLink>);
    reach(screen.getByRole("link"));
    expect(latest()).toBeNull();
  });

  it("still calls the caller's own handlers", () => {
    const onMouseEnter = vi.fn();
    const onFocus = vi.fn();
    const onTouchStart = vi.fn();
    render(
      <IntentLink
        href="/article/1"
        onMouseEnter={onMouseEnter}
        onFocus={onFocus}
        onTouchStart={onTouchStart}
      >
        Story
      </IntentLink>,
    );
    const link = screen.getByRole("link");
    fireEvent.mouseEnter(link);
    fireEvent.focus(link);
    fireEvent.touchStart(link);
    expect(onMouseEnter).toHaveBeenCalledOnce();
    expect(onFocus).toHaveBeenCalledOnce();
    expect(onTouchStart).toHaveBeenCalledOnce();
  });

  it("leaves an explicit choice alone", () => {
    render(
      <IntentLink href="/article/1" prefetch={false}>
        Story
      </IntentLink>,
    );
    fireEvent.mouseEnter(screen.getByRole("link"));
    expect(latest()).toBe(false);
  });
});

describe("every link in the app", () => {
  it("goes through IntentLink, not next/link", () => {
    const src = join(process.cwd(), "src");
    const direct = readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file) && !/__tests__|\.test\./.test(file))
      .filter((file) => /from\s+["']next\/link["']/.test(readFileSync(join(src, file), "utf8")))
      .map((file) => relative(src, join(src, file)).replaceAll("\\", "/"));
    expect(direct).toEqual(["components/ui/intent-link.tsx"]);
  });
});
