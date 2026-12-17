// Shrinks the `articles_text_search` Atlas Search index on news.articles.
//
// ⚠️ NOT RUN BY ANY BUILD, HOOK OR CI JOB. Running it with --apply changes a
// live search index and needs the owner's sign-off. Atlas rebuilds the index in
// the background and keeps serving the old one until the new one is ready, so
// searches keep working, but the rebuild is a one-off load on the cluster:
// apply it outside peak hours.
//
// Why: Atlas Search runs on the same M10 nodes as the database. The old
// definition indexed the whole article body (`articleBodyProcessed`) with
// offsets and a stored copy of the text, which made it the largest part of
// the search work on the cluster and grows with every article. Reader search
// and the console's term counts now match on the headline and description
// only (src/lib/mongodb/articles.ts searchArticles, src/lib/mongodb/analytics.ts
// TEXT_PATHS), so the body is no longer indexed.
//
// What changes:
//   - `articleBodyProcessed` is no longer indexed.
//   - `headline` and `description` keep the English analyzer, with
//     `store: false` (nothing reads a stored copy: no highlighting, no
//     storedSource) and `positions` (phrase queries stay possible; offsets were
//     only for highlighting).
//   - `moderationStatus` is mapped as a token, so the console's
//     `mustNot moderationStatus: removed` clause starts working.
//   - Every filter field stays as it was.
//
// Usage:
//   MONGODB_URI=... node scripts/ensure-search-indexes.mjs          # dry run: show the change
//   MONGODB_URI=... node scripts/ensure-search-indexes.mjs --apply  # update the index
//
// Needs MongoDB Node driver 6+ (listSearchIndexes / updateSearchIndex) and a
// user with the Project Search Index Editor role or higher.

import { MongoClient } from 'mongodb'

const DB = 'news'
const COLLECTION = 'articles'
const INDEX = 'articles_text_search'

const text = { type: 'string', analyzer: 'lucene.english', store: false, indexOptions: 'positions' }
const token = { type: 'token' }

export const TEXT_SEARCH_DEFINITION = {
  mappings: {
    dynamic: false,
    fields: {
      headline: text,
      description: text,
      status: token,
      moderationStatus: token,
      countryCode: token,
      inLanguage: token,
      feedSourceId: token,
      tagIds: token,
      categoryIds: token,
      articleSection: token,
      datePublished: { type: 'date' },
    },
  },
}

async function main() {
  const apply = process.argv.includes('--apply')
  const uri = process.env.MONGODB_URI
  if (!uri) {
    console.error('MONGODB_URI is not set')
    process.exit(1)
  }

  const client = new MongoClient(uri)
  try {
    await client.connect()
    const coll = client.db(DB).collection(COLLECTION)
    const [current] = await coll.listSearchIndexes(INDEX).toArray()
    if (!current) {
      console.error(`${DB}.${COLLECTION} has no search index named ${INDEX}; nothing to update`)
      process.exit(1)
    }

    const before = Object.keys(current.latestDefinition?.mappings?.fields ?? {}).sort()
    const after = Object.keys(TEXT_SEARCH_DEFINITION.mappings.fields).sort()
    console.log(`${INDEX} (${current.status})`)
    console.log(`  removed fields: ${before.filter(f => !after.includes(f)).join(', ') || 'none'}`)
    console.log(`  added fields:   ${after.filter(f => !before.includes(f)).join(', ') || 'none'}`)

    if (!apply) {
      console.log('Dry run. Re-run with --apply to update the index.')
      return
    }
    await coll.updateSearchIndex(INDEX, TEXT_SEARCH_DEFINITION)
    console.log('Update sent. Atlas rebuilds in the background; the old index serves until the new one is READY.')
  } finally {
    await client.close()
  }
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
