"use server";

/**
 * Where the signed-in reader is signed in, and signing another device out.
 * The reader and this device both come from the session, never from the caller;
 * the rules are in `src/lib/device-sessions.ts`.
 */

import { withAuth } from "@workos-inc/authkit-nextjs";
import {
  listSignedInDevices,
  signOutDevice,
  workosSessionsApi,
  type SignedInDevice,
} from "@/lib/device-sessions";

/** Null when the list could not be read: never to be taken as "none". */
export async function getMyDevicesAction(): Promise<SignedInDevice[] | null> {
  try {
    const { user, sessionId } = await withAuth();
    if (!user) return null;
    return await listSignedInDevices(
      await workosSessionsApi(),
      user.id,
      sessionId,
    );
  } catch {
    // No error body in the log: WorkOS errors can echo request material.
    console.error("[devices] the sessions could not be read");
    return null;
  }
}

export async function signOutDeviceAction(
  id: string,
): Promise<{ ok: boolean }> {
  try {
    const { user, sessionId } = await withAuth();
    // This device signs out with the Sign out row, which clears its cookie too.
    if (!user || id === sessionId) return { ok: false };
    // "Not found" is a device that is already signed out, as was asked.
    await signOutDevice(await workosSessionsApi(), user.id, id);
    return { ok: true };
  } catch {
    console.error("[devices] a session could not be ended");
    return { ok: false };
  }
}
