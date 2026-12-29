import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/actions/coverage", () => ({
  getLiveCoverageAction: async () => ({ claim: "Covering Africa." }),
}));

import { GET } from "../route";

describe("robots.txt", () => {
  it.each(["*", "Googlebot-News"])("applies the public crawl rules to %s", async (agent) => {
    const body = await (await GET()).text();
    const groups = body.split(/^User-agent: /m).slice(1);
    const group = groups.find((entry) => entry.startsWith(`${agent}\n`));
    const lines = group?.split("\n") ?? [];

    expect(lines).toContain("Disallow: /sign-in");
    expect(lines).toContain("Disallow: /auth/");
    expect(lines).toContain("Allow: /");
    expect(lines.filter((line) => /^Disallow: \/(article|topic|author|$)/.test(line))).toEqual([]);
  });
});
