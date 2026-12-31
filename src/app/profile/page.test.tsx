/** The live profile entrypoint reads memberships only as the current person. */
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
const mocks = vi.hoisted(() => ({
  readIdentity: vi.fn(),
  withAuth: vi.fn(),
  admin: vi.fn(),
}));
vi.mock("@/lib/identity-page", () => ({ readIdentity: mocks.readIdentity }));
vi.mock("@workos-inc/authkit-nextjs", () => ({ withAuth: mocks.withAuth }));
vi.mock("@/lib/actions/admin-access", () => ({
  getMyAdminAccessAction: mocks.admin,
}));
vi.mock("@/components/layout/page-container", () => ({
  PageContainer: () => null,
}));
vi.mock("@/components/identity/ProfileView", () => ({
  ProfileView: () => null,
}));
// The old authorization reader must not run from the new display route.
vi.mock("@/lib/auth/entity-access", () => {
  throw new Error("profile must not use Mongo memberships");
});
import ProfilePage from "./page";

const fetched = vi.fn();
const person = {
  name: "Synthetic reader",
  email: "reader@example.test",
  pictureUrl: null,
};
const props = async () => {
  const page = await ProfilePage();
  return (page.props as { children: ReactElement }).children.props;
};
beforeEach(() => {
  vi.clearAllMocks();
  fetched.mockReset();
  mocks.readIdentity.mockResolvedValue(person);
  mocks.withAuth.mockResolvedValue({
    user: { id: "reader" },
    accessToken: "reader-token",
  });
  mocks.admin.mockResolvedValue({ canAccessAdmin: false });
  vi.stubGlobal("fetch", fetched);
  vi.stubEnv("SERVERS_API_URL", "https://api.nyuchiservers.com");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("passes the canonical family and organization roles to the view, not capabilities", async () => {
  fetched.mockResolvedValue(
    Response.json({
      workspaces: [
        {
          id: "family-1",
          name: "Family",
          entity_type: "family",
          role: "guardian",
          pending: false,
          role_evidence: "verified_match",
        },
        {
          id: "org-1",
          name: "Organization",
          entity_type: "organization",
          role: "admin",
          pending: false,
          role_evidence: "verified_mismatch",
        },
      ],
      degraded: true,
      staff_affiliation: {
        status: "verified",
        name: "Staff organization",
        role_slugs: ["staff-admin"],
      },
    }),
  );
  expect(await props()).toMatchObject({
    person,
    organizations: [
      {
        entityId: "family-1",
        entityName: "Family",
        entityType: "family",
        role: "guardian",
        roleEvidence: "verified_match",
      },
      {
        entityId: "org-1",
        entityName: "Organization",
        entityType: "organization",
        role: "admin",
        roleEvidence: "verified_mismatch",
      },
    ],
    membershipsDegraded: true,
    staffAffiliation: {
      status: "verified",
      name: "Staff organization",
      roleSlugs: ["staff-admin"],
    },
    adminTier: null,
  });
  expect(fetched).toHaveBeenCalledTimes(1);
});
it("does not display legacy placeholder shapes or hide the directory failure", async () => {
  fetched.mockResolvedValue(
    Response.json({
      workspaces: [
        {
          id: "retired",
          name: "Placeholder",
          entity_type: "organization",
          role: "member",
        },
      ],
    }),
  );
  expect(await props()).toMatchObject({
    organizations: null,
    membershipsDegraded: false,
    staffAffiliation: { status: "unavailable" },
    adminTier: null,
  });
});
it("does not read memberships or admin access for visitors", async () => {
  mocks.readIdentity.mockResolvedValue(null);
  expect(await props()).toMatchObject({
    organizations: [],
    membershipsDegraded: false,
    staffAffiliation: { status: "none" },
    adminTier: null,
  });
  expect(fetched).not.toHaveBeenCalled();
  expect(mocks.withAuth).not.toHaveBeenCalled();
  expect(mocks.admin).not.toHaveBeenCalled();
});
