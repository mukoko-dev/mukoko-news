'use server'

/**
 * The signed-in reader's interests and activities, read and changed one at a
 * time on their `identity.persons` record. Shared with Mukoko Events and
 * Weather (see `src/lib/person-picks.ts`).
 */

import { withAuth } from '@workos-inc/authkit-nextjs'
import { getPicksByWorkosId, updatePickByWorkosId } from '@/lib/mongodb/identity'
import { canPick, isPickKind, type PersonPicks, type PickKind } from '@/lib/person-picks'

/** Null when they could not be read: never to be taken as "none chosen". */
export async function getMyPicksAction(): Promise<PersonPicks | null> {
  const { user } = await withAuth()
  return user ? getPicksByWorkosId(user.id) : null
}

export async function setMyPickAction(
  kind: PickKind,
  id: string,
  on: boolean
): Promise<{ ok: boolean }> {
  if (!isPickKind(kind) || typeof id !== 'string' || typeof on !== 'boolean') return { ok: false }
  // Anything can be removed, so a pick the list no longer has is not stuck.
  if (on && !canPick(kind, id)) return { ok: false }
  const { user } = await withAuth()
  if (!user) return { ok: false }
  return { ok: await updatePickByWorkosId(user.id, kind, id, on) }
}
