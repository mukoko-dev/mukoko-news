import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/actions/coverage", () => ({
  getLiveCoverageAction: async () => ({ claim: "Covering Africa." }),
}));

import { GET } from "../route";

describe("robots.txt", () => {
  it("keeps crawlers off sign-in, which every page links to", async () => {
    const lines = (await (await GET()).text()).split("\n");
    expect(lines).toContain("Disallow: /sign-in");
    expect(lines).toContain("Disallow: /auth/");
  });

  it("still welcomes them to the news", async () => {
    const lines = (await (await GET()).text()).split("\n");
    expect(lines).toContain("Allow: /");
    expect(lines.filter((line) => /^Disallow: \/(article|topic|author|$)/.test(line))).toEqual([]);
  });
});
