import { unstable_cache } from 'next/cache'

import { getBylineDirectory, type BylineIdentity } from '@/lib/mongodb/authors'

/**
 * The byline directory every author page shares, and what happens when reading it fails.
 *
 * This lives outside `lib/actions/authors.ts` because that file is `'use server'`:
 * every export there becomes a Server Action, which must be async and is callable
 * from the browser. The test reset below must be neither.
 */

/** How long the directory is reused; see `DIRECTORY_TTL_SECONDS` in the author actions. */
const DIRECTORY_TTL_SECONDS = 3600

/**
 * Thrown past `unstable_cache` when the directory read failed.
 *
 * This is the whole reason the cached function is a wrapper rather than
 * `getBylineDirectory` itself. `unstable_cache` memoises a RESOLVED value for
 * the full hour and stores nothing for a rejection — so returning the failed
 * read's empty list here would pin "this platform has no bylines" in front of
 * every author page until the TTL expired, turning one 15-second timeout into a
 * one-hour outage. Rejecting keeps the failure to the request that hit it.
 */
class DirectoryUnavailableError extends Error {
  constructor() {
    super('byline directory read failed')
    this.name = 'DirectoryUnavailableError'
  }
}

const loadDirectoryCached = unstable_cache(
  async (): Promise<BylineIdentity[]> => {
    const { ok, bylines } = await getBylineDirectory()
    if (!ok) throw new DirectoryUnavailableError()
    return bylines
  },
  ['byline-directory'],
  { revalidate: DIRECTORY_TTL_SECONDS, tags: ['authors'] }
)

/**
 * After a failed directory read, how long this instance waits before reading again.
 *
 * The directory is one aggregation over every article in the last year (665k
 * index keys, 7 to 9 seconds on the live cluster on 2026-12-17). When it times
 * out, `unstable_cache` keeps nothing, so the next author page runs it again,
 * and the one after that: the slow log showed it twice inside 28 seconds while
 * MongoDB was warning that the cluster was overwhelmed. Each retry made the next
 * one slower. Waiting a minute between tries, and answering from the last good
 * directory meanwhile, turns a storm of identical scans into one per minute per
 * instance at most.
 */
const DIRECTORY_RETRY_AFTER_MS = 60_000

let lastGoodDirectory: BylineIdentity[] | null = null
let directoryFailedAt = 0

/** For tests: forget the last good directory and the last failure. */
export function resetDirectoryStateForTests(): void {
  lastGoodDirectory = null
  directoryFailedAt = 0
}

export async function loadDirectory(): Promise<BylineIdentity[]> {
  if (directoryFailedAt && Date.now() - directoryFailedAt < DIRECTORY_RETRY_AFTER_MS) {
    if (lastGoodDirectory) return lastGoodDirectory
    throw new DirectoryUnavailableError()
  }
  try {
    const bylines = await loadDirectoryCached()
    lastGoodDirectory = bylines
    directoryFailedAt = 0
    return bylines
  } catch (error) {
    directoryFailedAt = Date.now()
    if (lastGoodDirectory) return lastGoodDirectory
    throw error
  }
}

