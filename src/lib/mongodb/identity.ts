import type { Db } from 'mongodb'
import { getDomainDb } from './client'
import { picksOf, pickUpdate, type PersonPicks, type PickKind } from '@/lib/person-picks'

/**
 * Reads and writes for the signed-in user's own person record.
 *
 * WHY THIS READS THE DB AND NOT THE SESSION
 * -----------------------------------------
 * `identity.persons` is the canonical person record for the whole platform, and
 * it carries strictly more than the WorkOS session claims do: the profile
 * picture is hosted on `profile-images.mukoko.com` (not a WorkOS URL), plus
 * `preferredUsername` and `interests`, none of which appear in the token. A
 * profile built from `useAuth()` alone shows a different, poorer user than the
 * one every other Mukoko app displays.
 *
 * SCOPE OF THE WRITES
 * -------------------
 * Only the signed-in user's OWN record, and only the fields a person owns:
 * `givenName`, `familyName`, `name`, `picture`, `preferredUsername`,
 * `interests`. Never another person's record, never another domain's
 * collection, and never fields this app does not own (`bundu`, `role`,
 * `workosUserId`, the merge bookkeeping). The article validators are
 * `moderate` and accept unknown fields silently, so that restraint is enforced
 * here by an explicit allowlist rather than by the schema.
 */

const IDENTITY_DB = 'identity'

/**
 * The shared client's pool, pointed at `identity` (one pool per instance;
 * `MongoClient` multiplexes databases, so a second client would be a second pool).
 */
async function getIdentityDb(): Promise<Db> {
  return getDomainDb(IDENTITY_DB)
}

/** The person fields this app reads and lets its owner edit. */
export interface MyProfile {
  personId: string | null
  givenName: string | null
  familyName: string | null
  name: string | null
  preferredUsername: string | null
  picture: string | null
  interests: string[]
}

const EMPTY: MyProfile = {
  personId: null,
  givenName: null,
  familyName: null,
  name: null,
  preferredUsername: null,
  picture: null,
  interests: [],
}

function toStringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null
}

/**
 * The given and family name to show. Every app saves `name`; the two parts can
 * be older, because some apps used to change only the whole name. So where they
 * disagree, the whole name wins: its first word is the given name and the rest
 * the family name, the same split the platform's own API makes.
 */
function nameParts(doc: Record<string, unknown>): Pick<MyProfile, 'givenName' | 'familyName'> {
  const givenName = toStringOrNull(doc.givenName)
  const familyName = toStringOrNull(doc.familyName)
  const words = toStringOrNull(doc.name)?.trim().split(/\s+/) ?? []
  const joined = [givenName, familyName].filter(Boolean).join(' ')
  if (words.length === 0 || words.join(' ') === joined.split(/\s+/).join(' ')) {
    return { givenName, familyName }
  }
  return { givenName: words[0], familyName: words.slice(1).join(' ') || null }
}

/**
 * The signed-in user's person record, matched on `workosUserId` — the same key
 * the gateway's webhook upserts on.
 *
 * Fail-soft like the other read layers in this repo: a degraded cluster yields
 * an empty-but-typed profile so the header and profile page still render from
 * the session rather than throwing.
 */
export async function getPersonByWorkosId(workosUserId: string): Promise<MyProfile> {
  try {
    const db = await getIdentityDb()
    const doc = await db.collection('persons').findOne(
      { workosUserId, isActive: { $ne: false } },
      {
        projection: {
          _id: 1,
          givenName: 1,
          familyName: 1,
          name: 1,
          preferredUsername: 1,
          picture: 1,
          interests: 1,
        },
      }
    )
    if (!doc) return EMPTY
    return {
      personId: typeof doc._id === 'string' ? doc._id : null,
      ...nameParts(doc),
      name: toStringOrNull(doc.name),
      preferredUsername: toStringOrNull(doc.preferredUsername),
      picture: toStringOrNull(doc.picture),
      interests: Array.isArray(doc.interests)
        ? doc.interests.filter((i): i is string => typeof i === 'string')
        : [],
    }
  } catch (error) {
    console.error('[identity] getPersonByWorkosId failed:', error)
    return EMPTY
  }
}

/** The only fields a person may change about themselves from this app. */
export interface PersonPatch {
  givenName?: string
  familyName?: string
  name?: string
  preferredUsername?: string
}

/**
 * Update the signed-in user's own record.
 *
 * Matched on `workosUserId` so the caller can never address another person by
 * id, and `$set` carries only the allowlisted keys the caller supplied — an
 * unknown key cannot ride along into the document.
 */
export async function updatePersonByWorkosId(
  workosUserId: string,
  patch: PersonPatch
): Promise<boolean> {
  const set: Record<string, unknown> = {}
  if (patch.givenName !== undefined) set.givenName = patch.givenName
  if (patch.familyName !== undefined) set.familyName = patch.familyName
  if (patch.name !== undefined) set.name = patch.name
  if (patch.preferredUsername !== undefined) set.preferredUsername = patch.preferredUsername
  if (Object.keys(set).length === 0) return true

  const now = new Date()
  set.updatedAt = now
  // Tells the platform's WorkOS sync that this edit is the newer one.
  if (patch.name !== undefined || patch.givenName !== undefined || patch.familyName !== undefined) {
    set.profileUpdatedAt = now
  }

  try {
    const db = await getIdentityDb()
    const result = await db
      .collection('persons')
      .updateOne({ workosUserId, isActive: { $ne: false } }, { $set: set })
    // No upsert: the person record is created by the gateway's WorkOS webhook.
    // Creating one here would race that upsert and could mint a second record
    // for the same human with a different _id.
    return result.matchedCount > 0
  } catch (error) {
    console.error('[identity] updatePersonByWorkosId failed:', error)
    return false
  }
}

/** The reader's interests and activities, or null when their record could not be read. */
export async function getPicksByWorkosId(workosUserId: string): Promise<PersonPicks | null> {
  try {
    const db = await getIdentityDb()
    const doc = await db
      .collection('persons')
      .findOne(
        { workosUserId, isActive: { $ne: false } },
        { projection: { interests: 1, activities: 1 } }
      )
    return doc ? picksOf({ interests: doc.interests, activities: doc.activities }) : null
  } catch (error) {
    console.error('[identity] getPicksByWorkosId failed:', error)
    return null
  }
}

/** Add or remove one interest or activity on the reader's own record. No upsert, as above. */
export async function updatePickByWorkosId(
  workosUserId: string,
  kind: PickKind,
  id: string,
  on: boolean
): Promise<boolean> {
  try {
    const db = await getIdentityDb()
    const result = await db
      .collection('persons')
      .updateOne(
        { workosUserId, isActive: { $ne: false } },
        pickUpdate(kind, id, on, new Date())
      )
    return result.matchedCount > 0
  } catch (error) {
    console.error('[identity] updatePickByWorkosId failed:', error)
    return false
  }
}
