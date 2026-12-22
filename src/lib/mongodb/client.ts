import { MongoClient, type MongoClientOptions } from 'mongodb'

const dbName = process.env.MONGODB_DATABASE || 'news'

// Fail fast when Atlas is unreachable instead of hanging Server-Action reads
// for the driver-default 30s. 8s absorbs Atlas failover jitter without
// blocking every page render behind a dead cluster.
export const MONGO_CLIENT_OPTIONS: MongoClientOptions = {
  // Names this app's operations in Atlas's slow-query log and profiler. Without
  // it they show an empty appName and cannot be told from anyone else's.
  appName: 'mukoko-news',
  serverSelectionTimeoutMS: 8000,
  connectTimeoutMS: 8000,
  socketTimeoutMS: 20000,
  // Each Vercel function instance opens its own pool. There is ONE client per
  // instance (identity and entity read through `getDomainDb`; they used to build
  // their own clients, which tripled the connections per instance). The driver default of
  // 100 connections per pool lets a traffic spike ask the shared cluster
  // for far more connections than one page needs. A page makes a handful of
  // reads, and an idle connection is let go after a minute instead of pinning a
  // server slot between invocations.
  //
  // 5, not 10 (2026-12-17): the cluster is an M10, and at 10 per warm function
  // instance a burst of instances asks it for hundreds of connections it has to
  // hold open. A page's reads run a few at a time, so 5 still leaves room, and a
  // burst now asks for half as many.
  maxPoolSize: 5,
  maxIdleTimeMS: 60_000,
}

/**
 * Server-side ceiling for a single read, passed as `maxTimeMS`.
 *
 * `socketTimeoutMS` above is the LAST line of defence, not the first, and on its
 * own it is the wrong one: when the driver's socket timer fires it tears down the
 * connection while the server happily keeps executing the query, so a slow read
 * costs a pooled connection AND still burns cluster CPU to produce a result
 * nobody is listening for. Under load that is how one expensive query becomes an
 * outage — which is exactly what happened here (2026-09-10): unbounded feed
 * reads over a 1.47 GB `articles` collection blew past 20s, the driver killed
 * each socket, and every Server Action 500'd.
 *
 * `maxTimeMS` is checked by the server itself, so the operation is abandoned at
 * the source and the connection stays usable. Set below the socket timeout so
 * this is always what fires first.
 */
export const QUERY_MAX_TIME_MS = 15000

// Lazily initialised so next build can collect page data without a live DB.
let clientPromise: Promise<MongoClient> | null = null

function getClientPromise(): Promise<MongoClient> {
  if (clientPromise) return clientPromise

  const uri = process.env.MONGODB_URI
  if (!uri) throw new Error('MONGODB_URI environment variable is not set')

  if (process.env.NODE_ENV === 'development') {
    const g = global as typeof globalThis & { _mongoClientPromise?: Promise<MongoClient> }
    if (!g._mongoClientPromise) {
      g._mongoClientPromise = new MongoClient(uri, MONGO_CLIENT_OPTIONS).connect()
    }
    clientPromise = g._mongoClientPromise
  } else {
    clientPromise = new MongoClient(uri, MONGO_CLIENT_OPTIONS).connect()
  }

  return clientPromise
}

export async function getDb() {
  const client = await getClientPromise()
  return client.db(dbName)
}

/**
 * A database other than `news`, for the rare cross-domain READ.
 *
 * The platform is one cluster of ~29 domain-separated databases, each the SSOT
 * for its own domain, and this app owns none of them but `news`. So this is
 * deliberately a narrow, named union rather than an arbitrary string: reading
 * another domain is legitimate (that is what "resolve it from the owning
 * domain" means), inventing a database name is not.
 *
 * `places` owns geography — the country list every filter in this app is built
 * on. `entity` and `identity` are already read through their own modules; they
 * are named here so those can converge on one accessor rather than each opening
 * its own.
 *
 * READ ONLY by convention: this app writes to `news` and to its own profile
 * record, never to another domain's collections.
 */
export type DomainDbName = 'places' | 'entity' | 'identity' | 'platform'

export async function getDomainDb(name: DomainDbName) {
  const client = await getClientPromise()
  return client.db(name)
}

export default { getDb, getDomainDb }
