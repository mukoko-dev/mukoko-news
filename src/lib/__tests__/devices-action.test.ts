import { beforeEach, describe, expect, it, vi } from "vitest";

const withAuth = vi.hoisted(() => vi.fn());
const sessions = vi.hoisted(() => ({
  listSessions: vi.fn(),
  revokeSession: vi.fn(),
}));
vi.mock("@workos-inc/authkit-nextjs", () => ({
  withAuth,
  getWorkOS: () => ({ userManagement: sessions }),
}));

import { getMyDevicesAction, signOutDeviceAction } from "@/lib/actions/devices";

const session = (id: string) => ({
  id,
  userId: "user_me",
  userAgent: null,
  ipAddress: "203.0.113.9",
  status: "active",
  expiresAt: "2999-01-01T00:00:00Z",
  createdAt: "2026-12-20T00:00:00Z",
  updatedAt: "2026-12-24T00:00:00Z",
});

beforeEach(() => {
  vi.clearAllMocks();
  withAuth.mockResolvedValue({ user: { id: "user_me" }, sessionId: "s1" });
  sessions.listSessions.mockResolvedValue({
    data: [session("s1"), session("s2")],
  });
});

describe("signed-in devices", () => {
  it("lists the caller's own, marks this one, and gives out no address", async () => {
    const list = await getMyDevicesAction();
    expect(list?.map((d) => [d.id, d.current])).toEqual([
      ["s1", true],
      ["s2", false],
    ]);
    expect(JSON.stringify(list)).not.toContain("203.0.113.9");
    expect(sessions.listSessions.mock.calls[0][0]).toBe("user_me");
  });

  it("is null, not empty, when signed out or when the read fails", async () => {
    sessions.listSessions.mockRejectedValue(new Error("down"));
    expect(await getMyDevicesAction()).toBeNull();
    withAuth.mockResolvedValue({ user: null });
    expect(await getMyDevicesAction()).toBeNull();
  });

  it("ends another of the caller's sessions and no one else's", async () => {
    expect(await signOutDeviceAction("s2")).toEqual({ ok: true });
    expect(sessions.revokeSession).toHaveBeenCalledWith({ sessionId: "s2" });
    sessions.revokeSession.mockClear();
    await signOutDeviceAction("someone_elses");
    expect(await signOutDeviceAction("s1")).toEqual({ ok: false });
    expect(sessions.revokeSession).not.toHaveBeenCalled();
  });
});
