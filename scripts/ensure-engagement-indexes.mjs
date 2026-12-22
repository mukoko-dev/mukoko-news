// Ensures the indexes the like/save Route Handlers and the article feeds depend on.
//
// ⚠️ NOT RUN BY ANY BUILD, HOOK OR CI JOB. Running it with --apply against the
// live cluster needs the owner's sign-off: building an index on a large
// collection is real load on the shared Atlas cluster ingestion writes to.
//
// What depends on these:
//   - PUT /api/articles/[id]/like and /save treat a duplicate-key error
//     (E11000) on insert as "already liked/saved". That is only true when the
//     UNIQUE {articleId, sessionId} index exists. Without it a repeated PUT
//     inserts a second row instead of being a no-op.
//   - The publisher dashboard (news gateway) sums articleViewDaily.views by
//     articleId, so the rollup needs articleId as an index prefix.
//   - Category feeds and topic pages match an exact value, then read newest
//     first (CATEGORY_FEED_INDEX and TAG_FEED_INDEX in
//     src/lib/mongodb/articles.ts). `articles` already has the category index;
//     the tag index is the one large build here (826k articles, about 10 tags
//     each, 2026-12-22). Prefer Atlas's own index build over --apply from a
//     laptop: a dropped connection aborts the build. `articleCards` gets both
//     while it is small, because lists move to it by themselves once its
//     backfill completes. Until an index exists, its read walks the date index.
//   - The saved list pages by (sessionId, createdAt, _id), and the bounded
//     claim of legacy cookie rows reads by sessionId. Both need sessionId as
//     an index prefix, which {articleId, sessionId} is not.
//
// Field names are the ones the routes write: `articleId` and `sessionId` (the
// engagement subject key — `user:<workos-id>` for signed-in readers, the
// legacy anonymous cookie value otherwise; see src/lib/engagement.ts).
//
// DUPLICATES MUST BE REMOVED FIRST. A unique index cannot be built over
// duplicate {articleId, sessionId} rows: the build fails and nothing changes.
// The default (dry) run counts them and stops; it never deletes anything.
// Removing them is a separate, owner-approved step (keep the oldest row of
// each pair, and recount likesCount for the affected articles afterwards).
//
// Usage:
//   MONGODB_URI=... node scripts/ensure-engagement-indexes.mjs          # dry run: report only
//   MONGODB_URI=... node scripts/ensure-engagement-indexes.mjs --apply  # create what is missing
//
// MONGODB_DATABASE defaults to `news`, as in src/lib/mongodb/client.ts.

import { MongoClient } from "mongodb";

const APPLY = process.argv.includes("--apply");

const PLAN = [
  {
    collection: "articleLikes",
    key: { articleId: 1, sessionId: 1 },
    options: { name: "articleId_sessionId_unique", unique: true },
  },
  {
    collection: "articleLikes",
    key: { sessionId: 1 },
    options: { name: "sessionId_1" },
  },
  {
    collection: "articleSaves",
    key: { articleId: 1, sessionId: 1 },
    options: { name: "articleId_sessionId_unique", unique: true },
  },
  {
    collection: "articleSaves",
    key: { sessionId: 1, createdAt: -1, _id: -1 },
    options: { name: "sessionId_createdAt_id" },
  },
  {
    // The daily view rollup the view route writes. The news gateway's
    // publisher dashboard sums it by articleId for an org's articles.
    collection: "articleViewDaily",
    key: { articleId: 1 },
    options: { name: "articleId_1" },
  },
  // Category feeds, and the category half of a topic page.
  ...["articles", "articleCards"].map((collection) => ({
    collection,
    key: { "engagement.interest_categories": 1, status: 1, moderationStatus: 1, datePublished: -1 },
    options: { name: "interestCategories_status_moderation_datePublished" },
  })),
  // The tag half of a topic page.
  ...["articles", "articleCards"].map((collection) => ({
    collection,
    key: { "engagement.tags": 1, datePublished: -1, status: 1, moderationStatus: 1 },
    options: { name: "tags_datePublished" },
  })),
];

const sameKey = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function countDuplicatePairs(col) {
  const [row] = await col
    .aggregate(
      [
        { $group: { _id: { a: "$articleId", s: "$sessionId" }, n: { $sum: 1 } } },
        { $match: { n: { $gt: 1 } } },
        { $count: "pairs" },
      ],
      { allowDiskUse: true },
    )
    .toArray();
  return row?.pairs ?? 0;
}

async function main() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error("MONGODB_URI is not set.");
    process.exit(1);
  }
  const client = new MongoClient(uri);
  await client.connect();
  const db = client.db(process.env.MONGODB_DATABASE || "news");
  let blocked = false;

  try {
    for (const { collection, key, options } of PLAN) {
      const col = db.collection(collection);
      const existing = await col.indexes();
      const match = existing.find((ix) => sameKey(ix.key, key));
      const label = `${collection} ${JSON.stringify(key)}${options.unique ? " unique" : ""}`;

      if (match) {
        if (options.unique && !match.unique) {
          console.warn(`! ${label}: an index on this key exists but is NOT unique (${match.name}). Not touched.`);
          blocked = true;
        } else {
          console.log(`= ${label}: present (${match.name})`);
        }
        continue;
      }

      if (options.unique) {
        const dupes = await countDuplicatePairs(col);
        if (dupes > 0) {
          console.warn(`! ${label}: ${dupes} duplicate {articleId, sessionId} pairs. Remove them first; skipped.`);
          blocked = true;
          continue;
        }
      }

      if (!APPLY) {
        console.log(`+ ${label}: missing (dry run; pass --apply to create)`);
        continue;
      }
      const name = await col.createIndex(key, options);
      console.log(`+ ${label}: created (${name})`);
    }
  } finally {
    await client.close();
  }

  if (blocked) process.exitCode = 2;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
