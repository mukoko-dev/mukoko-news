import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const withAuth = vi.hoisted(() => vi.fn());
vi.mock("@workos-inc/authkit-nextjs", () => ({ withAuth }));
import { readProfileMemberships } from "@/lib/profile-memberships";

const fetcher = vi.fn();
const family = {
  id: "family-1",
  name: "A family",
  entity_type: "family",
  role: "guardian",
  pending: false,
  role_evidence: "verified_match",
};
const organization = {
  id: "org-1",
  name: "An organization",
  entity_type: "organization",
  role: "admin",
  pending: false,
  role_evidence: "verified_match",
};
const body = (
  workspaces: unknown,
  degraded = false,
  staff_affiliation: unknown = { status: "none" },
) => Response.json({ workspaces, degraded, staff_affiliation });

beforeEach(() => {
  withAuth.mockReset();
  withAuth.mockResolvedValue({
    user: { id: "own-user" },
    accessToken: "own-token",
  });
  fetcher.mockReset();
  vi.stubGlobal("fetch", fetcher);
  vi.stubEnv("SERVERS_API_URL", "https://api.nyuchiservers.com/");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("profile-only workspace read", () => {
  it("uses only the person's token and returns canonical entity IDs and roles", async () => {
    fetcher.mockResolvedValue(body([family, organization]));
    expect(await readProfileMemberships()).toEqual({
      members: [
        {
          entityId: "family-1",
          entityName: "A family",
          entityType: "family",
          role: "guardian",
          roleEvidence: "verified_match",
        },
        {
          entityId: "org-1",
          entityName: "An organization",
          entityType: "organization",
          role: "admin",
          roleEvidence: "verified_match",
        },
      ],
      degraded: false,
      staffAffiliation: { status: "none" },
    });
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(
      "https://api.nyuchiservers.com/v1/workspaces",
      expect.objectContaining({
        headers: {
          Accept: "application/json",
          Authorization: "Bearer own-token",
        },
        cache: "no-store",
        redirect: "error",
        signal: expect.any(AbortSignal),
      }),
    );
  });
  it("does not fetch or substitute a service credential without the person's token", async () => {
    withAuth.mockResolvedValue({ user: { id: "own-user" } });
    expect(await readProfileMemberships()).toBeNull();
    withAuth.mockResolvedValue({ user: null });
    expect(await readProfileMemberships()).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("rejects a contract response that includes an unaccepted invitation", async () => {
    fetcher.mockResolvedValue(
      body([{ ...family, pending: true }, organization]),
    );
    expect(await readProfileMemberships()).toBeNull();
  });
  it("declines duplicate family IDs or conflicting rows rather than assigning a role", async () => {
    fetcher.mockResolvedValue(
      body([
        family,
        { ...family, entity_type: "organization", role: "member" },
      ]),
    );
    expect(await readProfileMemberships()).toBeNull();
  });
  it("does not infer a role for a null role or merge distinct entity IDs by name", async () => {
    fetcher.mockResolvedValue(
      body([
        { ...family, role: null },
        { ...organization, name: family.name },
      ]),
    );
    expect(await readProfileMemberships()).toEqual({
      members: [
        {
          entityId: "family-1",
          entityName: "A family",
          entityType: "family",
          role: null,
          roleEvidence: "verified_match",
        },
        {
          entityId: "org-1",
          entityName: "A family",
          entityType: "organization",
          role: "admin",
          roleEvidence: "verified_match",
        },
      ],
      degraded: false,
      staffAffiliation: { status: "none" },
    });
  });
  it("requires the versioned authoritative projection rather than accepting legacy responses", async () => {
    fetcher
      .mockResolvedValueOnce(Response.json({ workspaces: [family] }))
      .mockResolvedValueOnce(
        body([
          {
            id: "org-1",
            name: "An organization",
            entity_type: "organization",
            role: "admin",
          },
        ]),
      )
      .mockResolvedValueOnce(body([family], true));
    expect(await readProfileMemberships()).toBeNull();
    expect(await readProfileMemberships()).toBeNull();
    expect(await readProfileMemberships()).toEqual({
      members: [
        {
          entityId: "family-1",
          entityName: "A family",
          entityType: "family",
          role: "guardian",
          roleEvidence: "verified_match",
        },
      ],
      degraded: true,
      staffAffiliation: { status: "none" },
    });
  });
  it("preserves canonical roles and marks mismatch/unavailable without granting permissions", async () => {
    fetcher.mockResolvedValue(
      body([
        { ...family, role_evidence: "mongo_only" },
        {
          ...organization,
          id: "org-mismatch",
          role: "member",
          role_evidence: "verified_mismatch",
          provider_role: "admin",
        },
        {
          ...organization,
          id: "org-unavailable",
          role_evidence: "unavailable",
        },
        {
          ...organization,
          id: "org-staff-seat",
          role_evidence: "staff_separate",
        },
        { ...organization, id: "org-missing", role_evidence: undefined },
        { ...organization, id: "org-unknown", role_evidence: "untrusted" },
      ]),
    );
    const result = await readProfileMemberships();
    expect(result?.degraded).toBe(true);
    expect(
      result?.members.map((row) => [row.entityId, row.role, row.roleEvidence]),
    ).toEqual([
      ["family-1", "guardian", "mongo_only"],
      ["org-mismatch", "member", "verified_mismatch"],
      ["org-unavailable", "admin", "unavailable"],
      ["org-staff-seat", "admin", "staff_separate"],
      ["org-missing", "admin", "unavailable"],
      ["org-unknown", "admin", "unavailable"],
    ]);
    expect(result?.members[1]).not.toHaveProperty("provider_role");
    expect(result?.members[1]).not.toHaveProperty("capabilities");
  });
  it("does not degrade intentional Mongo-only or separate staff evidence", async () => {
    fetcher.mockResolvedValue(
      body([
        { ...family, role_evidence: "mongo_only" },
        { ...organization, role_evidence: "staff_separate" },
      ]),
    );
    expect(await readProfileMemberships()).toMatchObject({
      degraded: false,
      members: [
        { roleEvidence: "mongo_only" },
        { roleEvidence: "staff_separate" },
      ],
    });
  });
  it("keeps verified staff affiliation separate from family and organization seats", async () => {
    const verified = {
      status: "verified",
      organization_id: "staff-1",
      name: "Canonical staff organization",
      role_slugs: ["staff-admin", "staff-editor"],
      permissions: ["not-a-profile-grant"],
    };
    fetcher.mockResolvedValue(body([family, organization], false, verified));
    const result = await readProfileMemberships();
    expect(result?.staffAffiliation).toEqual({
      status: "verified",
      name: "Canonical staff organization",
      roleSlugs: ["staff-admin", "staff-editor"],
    });
    expect(result?.members.map((row) => row.entityId)).toEqual([
      "family-1",
      "org-1",
    ]);
    expect(result).not.toHaveProperty("permissions");
  });
  it("never exposes a caller-supplied entity ID or permission as a staff display field", async () => {
    fetcher.mockResolvedValue(
      body([family, organization], false, {
        status: "verified",
        organization_id: "org-1",
        name: "Canonical staff organization",
        role_slugs: ["staff-admin"],
        permissions: ["entity:manage"],
      }),
    );
    const result = await readProfileMemberships();
    expect(result?.staffAffiliation).toEqual({
      status: "verified",
      name: "Canonical staff organization",
      roleSlugs: ["staff-admin"],
    });
    expect(result?.members.map((row) => row.entityId)).toEqual([
      "family-1",
      "org-1",
    ]);
  });
  it("preserves current verified family roles when staff affiliation proof is unavailable", async () => {
    fetcher.mockResolvedValue(body([family], false, { status: "unavailable" }));
    expect(await readProfileMemberships()).toMatchObject({
      staffAffiliation: { status: "unavailable" },
      members: [{ entityId: "family-1", role: "guardian" }],
    });
  });
  it("requires staff verification status and a canonical nonempty name", async () => {
    fetcher
      .mockResolvedValueOnce(
        Response.json({ workspaces: [family], degraded: false }),
      )
      .mockResolvedValueOnce(
        body([family], false, {
          status: "verified",
          organization_id: "staff-1",
          name: " ",
          role_slugs: ["staff"],
        }),
      )
      .mockResolvedValueOnce(body([family], false, { status: "pending" }));
    for (let i = 0; i < 3; i++)
      expect(await readProfileMemberships()).toMatchObject({
        staffAffiliation: { status: "unavailable" },
        members: [{ entityId: "family-1", role: "guardian" }],
      });
  });
  it("distinguishes an authoritative empty list from malformed/unavailable responses", async () => {
    fetcher
      .mockResolvedValueOnce(body([]))
      .mockResolvedValueOnce(body([{ ...family, entity_type: "foreign" }]))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockRejectedValueOnce(new Error("outage"));
    expect(await readProfileMemberships()).toEqual({
      members: [],
      degraded: false,
      staffAffiliation: { status: "none" },
    });
    expect(await readProfileMemberships()).toBeNull();
    expect(await readProfileMemberships()).toBeNull();
    expect(await readProfileMemberships()).toBeNull();
  });
});
