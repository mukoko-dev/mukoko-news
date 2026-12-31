/** Display-only read of the authenticated person's canonical memberships.
 * The Servers API is the membership authority; the profile does not infer
 * authority from a WorkOS org claim, Mongo alias, or generic membership row.
 * No entity authorization decision may consume this presentation model.
 */
import { withAuth } from "@workos-inc/authkit-nextjs";
import { z } from "zod";

const workspace = z.object({
  id: z.string().min(1).max(128),
  name: z.string().nullable(),
  entity_type: z.enum(["family", "organization", "community", "place_owner"]),
  role: z.string().nullable(),
  pending: z.literal(false),
  role_evidence: z.unknown().optional(),
});
const roleEvidence = z.enum([
  "mongo_only",
  "verified_match",
  "verified_mismatch",
  "unavailable",
  "staff_separate",
]);
export type RoleEvidence = z.infer<typeof roleEvidence>;
// Staff is a verified platform affiliation, never an ordinary entity seat.
// Discriminated statuses keep absence separate from failed provider proof.
const staff = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("verified"),
    name: z.string().trim().min(1),
    role_slugs: z.array(z.string().trim().min(1)),
  }),
  z.object({ status: z.literal("none") }),
  z.object({ status: z.literal("unavailable") }),
]);
const response = z.object({
  workspaces: z.array(workspace),
  degraded: z.boolean(),
  staff_affiliation: z.unknown().optional(),
});

export interface ProfileMembership {
  entityId: string;
  entityName: string | null;
  entityType: "family" | "organization" | "community" | "place_owner";
  role: string | null;
  roleEvidence: RoleEvidence;
}

export type StaffAffiliation =
  | {
      status: "verified";
      name: string;
      roleSlugs: string[];
    }
  | { status: "none" }
  | { status: "unavailable" };

export interface ProfileMembershipsResult {
  members: ProfileMembership[];
  degraded: boolean;
  staffAffiliation: StaffAffiliation;
}

/** null means unavailable. An empty successful non-degraded list means none. */
export async function readProfileMemberships(): Promise<ProfileMembershipsResult | null> {
  try {
    const { user, accessToken } = await withAuth();
    if (!user || !accessToken) return null;
    const base =
      process.env.SERVERS_API_URL?.trim() || "https://api.nyuchiservers.com";
    // The endpoint decides the person from their own verified token, never
    // from a caller-supplied ID. It requires no shared application credential.
    const result = await fetch(`${base.replace(/\/+$/, "")}/v1/workspaces`, {
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(5_000),
    });
    if (!result.ok) return null;
    const parsed = response.safeParse(await result.json());
    if (!parsed.success) return null;

    const seen = new Set<string>();
    const rows: ProfileMembership[] = [];
    for (const entry of parsed.data.workspaces) {
      // The contract is one canonical row per entity. If it fails, showing one
      // arbitrary role (or combining them) would misrepresent membership.
      if (seen.has(entry.id)) return null;
      seen.add(entry.id);
      // Missing or unrecognized evidence does not erase an accepted canonical
      // seat; it only means cross-provider role agreement was not established.
      const evidence = roleEvidence.safeParse(entry.role_evidence);
      rows.push({
        entityId: entry.id,
        entityName: entry.name,
        entityType: entry.entity_type,
        role: entry.role,
        roleEvidence: evidence.success ? evidence.data : "unavailable",
      });
    }
    // The ordinary directory can be healthy while staff proof is absent or
    // malformed. Keep those verified rows, but do not invent a staff result.
    const proof = staff.safeParse(parsed.data.staff_affiliation);
    const affiliation = proof.success
      ? proof.data
      : { status: "unavailable" as const };
    const staffAffiliation: StaffAffiliation =
      affiliation.status === "verified"
        ? {
            status: "verified",
            name: affiliation.name,
            roleSlugs: [...new Set(affiliation.role_slugs)],
          }
        : { status: affiliation.status };
    const roleDegraded = rows.some(
      (row) =>
        row.roleEvidence === "verified_mismatch" ||
        row.roleEvidence === "unavailable",
    );
    return {
      members: rows,
      degraded: parsed.data.degraded || roleDegraded,
      staffAffiliation,
    };
  } catch {
    // Do not log the person's token, body, or membership details. Never fall
    // back to the known-inconsistent direct MongoDB membership graph.
    return null;
  }
}
