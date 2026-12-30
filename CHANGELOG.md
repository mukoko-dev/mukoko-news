# Changelog

All notable changes to Mukoko News will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

**Versioning policy (from 2026-10-04):** every merge to `main` is a release, and a major is only ever made by hand
([nyuchi/.github#80](https://github.com/nyuchi/.github/issues/80)). Versions released before then are not renumbered.

---

## [Unreleased]

### Fixed: opening Security no longer asks you to sign in a second time (2026-12-29)

- **Mukoko News tells the Mukoko account site who is signed in** when a reader opens Security from Settings, with a sealed code that lasts a minute and works in that browser only. A reader who is signed out here signs in there, as before. Refs #391.

### Changed: your signed-in devices are on one page for every Mukoko app (2026-12-29)

- **Settings, Security opens the Mukoko account's own Security page**, which lists every device and signs out a lost one, in place of a copy of that list here. Password and passkeys are on the same page. You can still sign out of Mukoko News on this device from Settings. Refs #389.

### Fixed: three reads no longer go through every article (2026-12-29)

- **The query console's filter lists and its coverage table, and the author filter on Sources, no longer read whole articles.** The filter lists alone read 686,000 of 871,000 articles and timed out. All three now count from an index. Refs #325.
- **Removed articles are no longer counted** in the console's figures (except for text searches) or in the country coverage figures. The filter meant to leave them out matched nothing, so about 62,000 were counted over 90 days.
- **The author filter on Sources matches by newsroom**, so an author shows all of their newsroom's feeds. 42 of 738 newsrooms have more than one feed.

### Fixed: sitemap only submits canonical Discover page (2026-12-28)

- **Country and category filters remain available to readers**, but their query URLs are no longer submitted as separate sitemap entries because they declare `/discover` as canonical. The sitemap retains `/discover`, `/categories`, and recent canonical article URLs. Refs #123.

### Added: the site can read through the news gateway (2026-12-26)

- **`NEWS_GATEWAY_URL` sends the site's reads to the news gateway's Workers**, which hold the key, so none is kept on Vercel. It is off until it is set, and readers see no change. The query console sends the reader's own sign-in for its full answer. Refs mukoko-dev/mukoko-news-gateway#111 and #377.

### Added: publishers can answer our permission email, and claim their own outlet (2026-12-26)

- **A publisher can say whether we may keep their stories**, on `/permission`, from the link in the email. Opening the page saves nothing; pressing an answer does. No account is needed. The gateway keeps the answer and takes the stories down after a no. No email goes out until staff turn them on in the Mukoko console. Refs #380.
- **The claim page can be opened for one outlet** (`/publishers/claim?outlet=…`). The claim then goes to that outlet, not to a new one with the same name.

### Changed: pages are fetched ahead only when a reader reaches for a link (2026-12-26)

- **A link now fetches its page on hover, keyboard focus or touch**, instead of as soon as it is on screen. One page view used to ask for a dozen or more other pages, mostly for crawlers that never open them.
- **Crawlers are asked to stay off the sign-in pages**, which every page links to. Every story, topic and author page is still open to them.

### Changed: author pages read each byline's stored summary (2026-12-25)

- **An author page is now one read of the byline's summary on the Servers API**, instead of counting the byline's whole year of articles on every page. On 2026-12-25 a crawler opened 79 author pages in two and a half hours, and each count fetched about 550 articles from MongoDB.
- **Readers see the same page.** A byline with no summary yet is counted as before, and a failed read shows the page as unavailable rather than counting. The summaries come from nyuchi/nyuchi-servers-api#342 and fill in once it is switched on.

### Changed: news admin is in the Mukoko admin console (2026-12-24)

- **Staff now run Mukoko News at `admin.mukoko.com/news`**: sources and reader suggestions, moderation, publisher claims and the figures. The admin pages here are gone, and their old addresses lead to the console.
- **Nothing changes for readers.** Suggesting a source stays on this site.

### Added: home and work address on Profile (2026-12-25)

- **Signed-in people can keep a home and a work address on their Profile**, once for every Mukoko app. Both are optional and only the person can see them. The rows appear when `SERVERS_API_PERSON_KEY` is set.

### Fixed: text sizes and the picture's colour on Profile and Settings (2026-12-24)

- **Profile and Settings have their own text sizes, spacing and picture colour back.** The last update of Mzizi's stylesheet dropped the line that loaded this app's values for them. The two pages now load them, and a test holds that.

### Fixed: small faults on Profile and Settings (2026-12-24)

- **The pencil beside a long name is no longer cut off, each app in the list shows its own colour, and a name can't be edited again while it is still saving.** Mzizi's identity parts and icons are now 4.61.0.

### Changed: the same small buttons on Interests and Activities (2026-12-24)

- **"Sign in", "Add an interest" and "Try again" are the size and shape of the choices beside them**, as in every Mukoko app. The styles of Profile and Settings are now Mzizi 4.59.0.

### Changed: a shorter sidebar, and Mzizi's icons everywhere (2026-12-24)

- **The sidebar holds what the header and bottom bar don't:** Topics, Sources, Insights, the publishers' pages, then Help and Privacy. Feed, Discover, NewsBytes, Saved, Search, Profile and Settings stay one press away where they were, and are no longer listed twice.
- **"Categories" is called "Topics"** in the sidebar and on its page. Its address is unchanged.
- **Every icon comes from Mzizi**, as in the other Mukoko apps, instead of `lucide-react`.
- **Signed out, Profile says so and offers one Sign in button** on the card, which returns to the same tab. Mzizi's identity parts are now 4.58.0.

### Added: Profile and Settings pages, the same as in every Mukoko app (2026-12-24)

- **Profile has four tabs: You, Interests, Activities and My news.** Interests and activities are picked on the page, in the same list as Mukoko Weather and Mukoko Events, instead of a pop-up box. My news holds saved stories, countries and, for publishers, their dashboard.
- **Settings is a page of its own at `/settings`**, with General, Notifications, Privacy and Security. Theme, contrast, help and sign out moved there from the old profile page. Notifications says plainly that Mukoko News sends none.
- **New: see where you are signed in, and sign out a device.** It is under Settings, Security.
- **Links to the other Mukoko apps** are under Profile, Bundu apps.
- **Profile and Settings are never kept on the device by the offline cache**, because they hold a name and email.
- The parts are from the Mzizi registry, 4.57.0. Saved countries, interests and names are unchanged.

### Changed: one interest is saved at a time, the same as in every Mukoko app (2026-12-24)

- **Two open apps no longer undo each other.** Each press adds or removes one interest. The whole list used to be written back, which could bring back an interest removed in Mukoko Events a moment before.
- **An interest shows as chosen only once it is saved.** When it was not saved, or the account could not be read, the page says so and offers to try again.
- **Interests picked before signing in are added to the account once, at sign-in.** Topics picked on the first visit are saved to the account too.
- **Ready for the Activities tab.** `useSharedInterests` and `useSharedActivities` hold what the profile's two tabs need. The Activities tab itself is not on screen yet.

### Fixed — a name changed in another Mukoko app shows here too (2026-12-24, refs mukoko-events#282)

- **The profile page and the header show the same name as every other Mukoko app.** A name changed in Mukoko Events left the old first and last name here. Where the whole name and its two parts disagree, the whole name now wins, because it is the one every app saves. No saved record is changed.
- **A name saved here is no longer replaced by an older one from the sign-in service.** The save now records when the name was changed, which the platform's sync reads to tell which copy is newer.

### Changed: interests picked in any Mukoko app work here (2026-12-24)

- **All 40 interests can be picked, by their real names.** The picker offered only the 24 with articles in the last month, so an interest picked in Mukoko Events could be saved on a reader's account and missing here. It now shows straight away and no longer says "Interests are unavailable right now".
- **The list opens in full.** The card around it cut the open list to its first row on a phone.
- **Interests saved on the account are used from the first page.** They reached the feed only after the reader opened their profile on that device. The account's list now replaces the device's, so an interest removed on one phone does not come back from another, and nothing is saved over an account that could not be read.
- **Your News comes first.** For a reader who picked interests, matching stories are now above Top Stories. Nothing moves for anyone else.
- **The Categories page is built on the server.** Its list was asked for after the page loaded, which the bot check in front of the site can refuse, leaving "No categories found".

### Added — readers can suggest a news source (#352, 2026-12-24)

- **`/sources/suggest` asks for a name, a website and a country.** Any signed-in reader can send one, from a button on the Sources page. The gateway queues it (`POST /api/user/source-suggestions`), and says so when we already carry the source or have turned it down.
- **Staff decide on `/admin/sources`.** Suggestions are listed most asked-for first. Approving finds the outlet's feed and starts collecting it; rejecting needs a reason. Needs the gateway release that adds these routes.

### Fixed — article counts on the source directory (2026-12-24, refs #240)

- **Sources and Discover show how many articles each source really has.** They showed a stored counter that grows every time a feed is read: 57 million in total for about 840,000 articles, and 90,250 for NewsDay, which has 1,612. The number is now counted from the published articles and kept for 15 minutes. If it cannot be counted, the pages leave it out instead of showing zero.

### Fixed — top stories missing from the front page (2026-12-23, refs #325)

- **A country's top stories open that country's articles, not everyone's.** The rail ranks the newest 200 articles from the chosen countries, and found them by opening every article newest first and testing its publisher. For Zimbabwe, the default, that was 8,345 whole articles to keep 200, and four or five times an hour it passed the 15 s limit and the rail came back empty. The 200 are now picked from an index that lists each publisher's articles by date (`section_feedSource_status_moderation_datePublished`, already on `articles`): 230 keys and no articles for 50 publishers. Only the 200 are opened. The 0.8% of articles whose feed sets a section of its own are no longer candidates for this rail.

### Fixed — related stories missing from article pages (2026-12-22, refs #325)

- **Related stories no longer run a vector search over every article.** `articles_vector_search` has grown to 837,589 vectors, about 3.4 GB, which an M20 cannot keep in memory beside the database, so a search read from disk: 23.5 s for one on the live cluster, against a 15 s limit. About 200 article views an hour waited 15 s and got no related stories. The rail now shows the newest articles sharing the story's tags and category, read from the two indexes topic pages use (`tags_datePublished`, `interestCategories_status_moderation_datePublished`), 12 articles per tag. A tag counts for more the rarer it is, so `news` cannot outrank a person's name. Each read stops at 3 s. This stands in until related stories move to Doris.

### Fixed — topic pages saying "temporarily unavailable" (2026-12-22, refs #325)

- **A topic page reads the articles on its topic, not the last 30 days of everything.** Tags and categories were matched with case-insensitive regexes, which cannot seek an index, so each page walked every recent article until the 15 s limit cut it off. They are now two exact matches, tags and AI category, each streaming newest first from its own index and stopping at the page limit. The tag read needs a new index on `articles`, `tags_datePublished` (`scripts/ensure-engagement-indexes.mjs`, owner sign-off); until it exists, tag reads walk the date index as before.
- **Category feeds use the category index that was already there.** `interestCategories_status_moderation_datePublished` had no reads: the regex could not seek it, and the `$ne` visibility filter broke its date order. With exact slugs and the visible values named, a 100-article category page reads 100 keys and 100 documents in 3 ms on the live cluster.

### Fixed — author pages answering 500 (2026-12-22, refs #325)

- **Opening an author page no longer counts the whole corpus.** To turn a URL back into a byline, the first author page of each hour grouped every article by `author.name`. At 824,297 articles that read did not finish in 60 s against a 15 s limit, and a failed read is never cached, so every page tried it again: about 1,950 author pages a day answered 500, half of all of them. The names now come from a distinct read of the byline index (15,275 keys, under 0.6 s, cached for an hour), and the counts are read for the one byline on the page. All three byline reads run on a secondary, since the page is cached for an hour anyway. A byline nobody has published under is still a 404, and a failed read is still a 5xx rather than a 404.

### Changed — article cards switch on by themselves (2026-12-21)

- **No `ARTICLE_CARDS_READS` setting any more** (refs #330). Lists read `articleCards` once the data says the cards can be trusted: the backfill-complete marker exists in `news.pipelineState` (`article-cards-backfill`) and the card follower's heartbeat (`article-cards-resume.updatedAt`) is under 15 minutes old. If either is missing, or the check fails, lists read `articles` as before. The answer is cached per instance for a minute, so the check is one small `_id` read a minute. Search, vector search and the article page still read `articles`.

### Changed — read path (2026-12-22, refs #345)

- **Functions run in Cape Town (`cpt1`), next to the database.** They ran in `iad1` (Washington), so every MongoDB round trip crossed from the US to Cape Town. When the cluster moves to Frankfurt (nyuchi/data-infra#209), change `vercel.json` to `fra1` in the same window.
- **One MongoDB client per instance, named `mukoko-news`.** The identity and entity reads built their own clients, tripling the connections each instance opened; they now read through `getDomainDb`. The `appName` makes this app's operations visible in Atlas.
- **Related articles use the section/source index.** The fallback wrote visibility as `$ne`, which the planner cannot put before the date sort, so it fetched up to 823 whole articles to return six (1.8 s on the live cluster). As equality lists of the visible values it reads 9 index keys (34 ms).
- **The article page no longer fetches the embedding** (about half of each stored article) and its reads carry `maxTimeMS`.

### Security

- **Floors for the org `audit` gate.** `cross-spawn` 7 is overridden to `>=7.1.2 <8` (7.0.6 -> 7.1.2, through `eslint`; GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f). `ws` 8 is overridden to `>=8.23.0 <9` (8.21.0 -> 8.23.1, through `miniflare`; GHSA-37g9-w4hg-h9qr). The `vite`, `vite-plus` and `mongodb` floors this fix first carried already landed on `main` with the combined Dependabot update (#340).

### Fixed

- **`requestIncomingVersion` no longer throws when `navigator.serviceWorker` is gone.** The PWA update banner asks the waiting worker for its build; if the container is missing the ask now resolves `null` and the banner keeps its fallback line. The service-worker tests unmount before dropping the mock so that ask cannot race teardown (the unhandled rejection that failed `Test` on #318).
- **Topic pages stop timing out in the query planner** (#324, refs #325). `getTopicTimeline` now hints the newest-first feed index like every other feed read, and no longer runs a parallel `countDocuments` over the whole window (which fetched every article in the last 30 days, bodies and embedding included, to print one number). The page shows the count it read, with a `+` when the read stopped at its limit. This read was the largest error group on Vercel ("error while multiplanner was selecting best plan"); on 2026-12-11 a bare `explain` of it did not return in 60 s on the live cluster.
- **The byline directory names its covering index** (`authorName_1_datePublished_-1_covering`, #324), so the planner stops trialling six plans before choosing the one it always chooses. A dropped index falls back to an unhinted read and logs it.

### Changed

- **MongoDB connection pools are capped at 10 per client** (#324), with idle connections closed after a minute. Each Vercel function instance builds three clients, and the driver default of 100 per pool let a spike ask the shared cluster for far more connections than a page needs.
- **Likes and saves are safe to retry.** `PUT /api/articles/[id]/like` and `/save` like and save, `DELETE` removes, and sending either twice is the same as sending it once, so a retried or doubled tap can no longer flip the reader's choice back. `POST` keeps the old toggle for one release, for client bundles cached before this change. The article page, NewsBytes and `api.likeArticle` / `api.saveArticle` send PUT or DELETE.
- **A like no longer recounts the article's likes.** `likesCount` moves by one with `$inc`, only when a row was actually inserted or removed, instead of `countDocuments({articleId})` plus `$set` on every tap. A like no longer bumps the article's `updatedAt`.
- **Saves no longer read before they write.** The unique `{articleId, sessionId}` index decides whether a save is new; an E11000 means "already saved".
- **The saved list is paged.** `getSavedArticles` reads at most 50 saves per page on a `(createdAt, _id)` keyset cursor and returns `nextCursor`; `/saved` has a Load more button. It used to read every save the reader had made and `$in` all of them.
- **Claiming legacy cookie likes/saves is bounded** to 100 rows per collection per interaction, and costs one indexed read when there is nothing to claim. It used to read every row the user owned on every like and save.
- **A failed Nyuchi API call no longer falls back to MongoDB.** `viaGateway` used to run the direct Atlas read whenever `api.nyuchi.com` errored, which moved load onto the cluster exactly when something was already slow. With the API enabled, a failure now logs `[gateway-unavailable]` and either returns the caller's degraded result or rethrows, so Next's caches keep their last good answer: a gateway `fetch` with `next.revalidate` and an `unstable_cache` entry keep serving while revalidation fails, and an ISR page keeps its last good render. With nothing cached: the topic page shows "temporarily unavailable" (`ok: false`), the related rail is empty, the analytics console answers `ok: false` / `answered: false` with empty tables, the coverage claim uses the pinned country list, and `/insights` and its export fail without caching the error. The direct reads still run when the API is not enabled (`NEWS_DATA_SOURCE=mongo` or unconfigured).
- **Search says it is busy instead of scanning the collection.** When Atlas Search fails or times out, `searchArticles` throws `SearchBusyError` instead of retrying as a case-insensitive regex `find`, which no index can serve. The new `searchArticlesWithStatusAction` returns `{ articles, busy }`, and the search page shows "Search is busy right now" with a retry instead of "No results found". `searchArticlesAction` still returns a plain list.
- **Every read on these paths has a time limit.** `$search` runs with `maxTimeMS: 5000` (`SEARCH_MAX_TIME_MS`). The `feedSources` reads in `getArticles` (country filter), the article page, NewsBytes, search and `getArticlesByIds` now carry `QUERY_MAX_TIME_MS`.
- **A view no longer writes the article.** `POST /api/articles/[id]/view` makes one `_id`-only existence read and one upsert of `$inc: {views: 1}` into a daily rollup, `articleViewDaily` (`_id` `<articleId>:<YYYY-MM-DD>`). It used to make four round trips: read the article, insert one `articleViews` document per session per day, `$inc` `viewsCount` on the article document, and read the article again. Nothing in this app reads `articles.viewsCount`, which stops growing. The response keeps its shape (`success`, `views`) and adds `counted`. `views` is now today's count for the article.
- **Bots are not counted.** Requests whose User-Agent is missing or plainly automated (crawlers, link unfurlers, headless browsers, HTTP libraries; `src/lib/bots.ts`) get `counted: false` without a database call. The per-IP rate limit is unchanged.
- **View de-duplication moved to the browser.** The article page sends at most one view per article per tab (`sessionStorage`), in place of the per-session-per-day unique insert. The `mukoko_session` cookie is still set as the privacy page describes.
- The admin "view events" total is the legacy `articleViews` count, read from collection metadata, plus the rollup's summed views.

### Added

- **Article lists can read slim article cards** (refs #330). With `ARTICLE_CARDS_READS=on`, the feed, topic timeline, related (non-vector), NewsBytes and saved-article lists read `articleCards` instead of `articles`. A card is the article without its bodies and embedding, so MongoDB stops fetching them for every list row (`LIST_PROJECTION` only drops them after the fetch). Search, vector search and the article page still read `articles`. Off by default: the cards are written by a change-stream follower outside this app, and the switch waits until that runs and its backfill is checked.
- `scripts/ensure-engagement-indexes.mjs` also ensures `articleViewDaily {articleId: 1}` (`articleId_1`), which the publisher dashboard sums by. The index was built on the live cluster on 2026-12-11, so a run reports it present. Refs #329.
- `scripts/ensure-engagement-indexes.mjs`: reports, and with `--apply` creates, the unique `{articleId, sessionId}` indexes on `articleLikes` and `articleSaves` and the `sessionId`-prefixed indexes the saved list and the claim read by. It is not run by any build or CI job; duplicates must be removed first, and running it on the live cluster needs owner sign-off.

## [4.84.0] - 2026-11-28

What merged to `main` after v4.83.0. This is the next minor above the highest tag, v4.83.5: the staging patch tags v4.83.1 to v4.83.5 pushed the highest tag past `VERSION` (4.83.0), so every push to `main` since 2026-11-07 failed the release policy check ("Version 4.83.0 is not allowed after 4.83.5 on main: the policy allows 4.84.0") and tagged nothing. Staging is retired, so this is the last release to reconcile it.

### Added

- **Installed PWAs pick up a release without a navigation** (#285).

### Changed

- **TypeScript 6.x**, with a Dependabot ignore for TypeScript 7 (#305).
- **CI is trunk-based, `main` only**: the dead staging workflow is removed (#303).
- Staging merges landed on `main` (#298).
- **Dependabot waits seven days before proposing a release** (`cooldown: default-days: 7` in `.github/dependabot.yml`), as the other org repositories do. Semgrep's `dependabot-missing-cooldown` rule flagged its absence.

### Security

- Dependency advisories cleared: next 15.5.29, vitest 4.1.12 (`@vitest/mocker`), `postcss-selector-parser` 6.1.6 and `minimatch` 11 for typescript-estree through scoped overrides; authkit-js 0.20.5, `@workos-inc/node` 10.14.0, wrangler and jsdom 31 refreshed in the lockfile.

## [4.83.0] - 2026-11-01

What merged to `staging` after v4.82.0. `VERSION` is set to 4.83.0 on the release branch, not on `staging`: the org release-version check allows only a patch there.

### Fixed

- **Tests that use Web Storage pass on Node 25 and later.** The org `vite-plus / test` job runs on the runner's current Node (26), whose own `localStorage`/`sessionStorage` globals are not usable without `--localstorage-file` and shadow jsdom's. `src/__tests__/setup.ts` now installs an in-memory Storage when the one in place is unusable. All 2,137 tests pass on Node 22 and Node 26.13.0.

### Removed

- **`favicon-48.png` and `favicon-180.png`** (#264). Nothing referenced them: `favicon.ico` carries 48px, and `favicon-180.png` was a duplicate of `apple-touch-icon.png`. The remaining 9-file icon set is the source of truth that mukoko-weather and mukoko-events copy byte for byte.

### Changed

- **Dependencies are declared as minimums, and vite-plus is 1.3.0.** Owner direction, 2026-10-21: "mark packages with minimum acceptable, latest shouldn't be a blocker on too old of a version." Every dependency and devDependency in `package.json`, and every security override in `pnpm-workspace.yaml`, is now `>=x.y.z` with no upper bound. Each `x.y.z` is the version `pnpm-lock.yaml` already resolved, so the deployed tree does not move.
- The one deliberate move is vite-plus, from `^1.0.0` (resolved 1.0.0) to `>=1.3.0` (resolved 1.3.0). It brings oxfmt 0.73.0 and oxlint 1.88.0. The vitest copy that vite-plus carries moves from 5.0.1 to 5.0.5. The app's own vitest stays on 4.1.11.
- **Major-scoped overrides are capped at the next major.** Owner decision, 2026-10-24 ("caps B"): a third-party selector known to break across majors gets an upper bound, and everything else stays floor-only. Each override in `pnpm-workspace.yaml` keyed to one major (`brace-expansion@1`, `brace-expansion@2`, `minimatch@3`, `minimatch@9`, `picomatch@4`, `js-yaml@4`, `ajv@6`, `undici@7`) now has a replacement of `>=x <N+1`, so a re-resolve cannot lift a consumer that asked for major N onto major N+1. `nanoid@<3.3.18` is `>=3.3.18 <4`, which keeps the CommonJS 3.x line (nanoid 4 and later are ESM-only). The lockfile resolves inside every capped range, and the deployed tree did not move.
- The lockfile was regenerated with pnpm 10.28.0. Apart from vite-plus, no direct dependency's resolved version moved. pnpm collapsed some duplicate transitive copies onto the newer copy already in the tree, such as es-abstract 1.24.1 onto 1.24.2 and tinyglobby 0.2.15 onto 0.2.17.
- Dependabot opens update pull requests against `staging` (#268), and the org reusable workflows are pinned to `nyuchi/.github` v0.2.0 (#269).

### Security

- **Floors for the org `audit` gate.** `next` is `>=15.5.28` (resolved 15.5.25 -> 15.5.28; GHSA-2464-fhr4-w9xw, GHSA-p3m5-59mp-jv5r) and the dev `vite` is `>=7.3.7` (7.3.6 -> 7.3.7; GHSA-587h-7wmj-h5pm). In `pnpm-workspace.yaml` the `sharp` override is now `"sharp@<0.35.5": ">=0.35.5"` (0.35.4 -> 0.35.5, reached through `wrangler` > `miniflare`), and a new override `"source-map-js@<1.2.2": ">=1.2.2"` (1.2.1 -> 1.2.2, through `@tailwindcss/postcss`) closes GHSA-68fv-2mgg-jv7q. All are minimums with no maximum; the lock keeps Next on 15 and vite on 7.
- **zod and undici floors for the same gate (2026-10-24).** `zod` is `>=4.6.6` (resolved 4.6.5 -> 4.6.7; GHSA-mrhx-c7xc-m3w5, high), and the `undici@7` override is `>=7.30.1 <8` (7.30.0 -> 7.30.1, through `wrangler` > `miniflare`; GHSA-xjj6-f33q-929c, high). Nothing else in the lockfile moved.

## [4.82.0] - 2026-10-06

What merged to `main` after v4.81.0. The first minor under the org versioning policy. (The 2026-10-06 merge to `main` deployed, but its tag run failed because `RELEASE_BUMP_TOKEN` was denied push access. Re-running that run on 2026-11-01 cut `v4.82.0` on the commit that deployed, `021c4a4b`.)

### Security

- **Patched transitive dependencies** (tooling and dev server only). The `pnpm-workspace.yaml` overrides now lift `brace-expansion` 1 and 2 to `^1.1.21` / `^2.1.7` and `undici` 7 (pulled in by `miniflare`) to `^7.30.0`, closing the open Dependabot alerts.

### Changed

- **Versioning follows the org policy (nyuchi/.github#80).** Merges into `staging` are tagged as patches (`staging-version.yml`); a release to `main` is the next minor, read from `VERSION` and tagged by the org's `reusable-auto-tag.yml` once CI passes. The release workflow no longer commits to `main`.
- CI (`Test & Deploy Mukoko News`) and Dependency Review now also run for `staging`. Production still deploys only through Vercel's Git integration on `main`.
- **Share dialog: X, not Twitter.** lucide-react 0.468 -> 1.49 (#234); lucide 1.x has no brand icons, so X, Facebook and LinkedIn are drawn from simple-icons glyphs (`src/components/brand-icons.tsx`) and the share link is `x.com/intent/tweet`.
- Dependency updates: React and `@types/react` (#218), Radix UI dialog, dropdown-menu, scroll-area, avatar and toast, `eslint-config-next` 16, `eslint-plugin-react-hooks` 7, `@testing-library/jest-dom` 7, `@types/node` 26.
- References point at `mukoko-dev/mukoko-news` (#235).

### Fixed

- **The WorkOS session survives a transient refresh failure** (#237) instead of signing the reader out.
- **The AuthKit domain is read only from configuration** (#227), never hardcoded.

## [4.81.0] - 2026-10-02

What the `[Unreleased]` section held when v4.81.0 was tagged.

### Added

- **Account-backed saves & likes.** Engagement is now keyed to the signed-in WorkOS user (`user:<id>` subject key) instead of only the anonymous `mukoko_session` cookie, so saved articles and likes follow the account across devices. On the first signed-in interaction (or `/saved` read), anonymous cookie history is claimed for the user — overlaps keep the user's copy (`src/lib/engagement.ts`). `/saved` shows a "sign in to sync" nudge to anonymous readers. The document field stays `sessionId` (an opaque subject key to the gateway/pipeline); counts and aggregation are unchanged.
- **Developing-story timeline (`/topic/[slug]`).** The Mzizi `nyuchi-timeline` date-railed surface: everything published on a topic in the last 30 days, grouped by day (CAT) with time/title/source rows and thumbnails. Backed by `getTopicTimeline` (matches tag slugs/names, AI categories, and AI keywords) via `getTopicTimelineAction`, ISR-cached (`revalidate = 300`). Reached from new **"Follow the story" tag chips** on the article page and the Insights **trending topics** (previously a plain search link).
- **Mzizi density system adopted** (`globals.css`): the prime-scale **touch targets** (`--touch-*`: 47px primary / 43px inputs / 37px dense / 31px chips / 56px hero-only), the **icon scale** (`--icon-*`), and density scopes — `comfortable` is the default; `/admin` and `/dashboard` opt into `compact` via `data-density`, which cascades through `--density-touch` and the card/input radii with no per-component changes. Button sizes now ride the touch tokens.
- **Durable rate limiting.** `checkRateLimit` is now async and enforces a **global** fixed window via the Upstash Redis REST API when `UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN` are set (no SDK dependency, 1.5s timeout, fails OPEN to the in-memory limiter). Without them, behaviour is unchanged (per-instance in-memory window).

- **AuthKit initiate-login endpoint** `GET /auth/login` (`src/app/auth/login/route.ts`) — the WorkOS application's `initiateLoginUri` points here; redirects into a fresh hosted sign-in (used by IdP-initiated flows and hosted-page restarts). Previously 404'd.

### Changed

- **Vite+ tooling** (tooling only, no app change). `vite-plus` ^1.0.0 is a dev dependency and `vite.config.ts` carries the org format settings with type-aware linting and type checking on; `check` / `lint` / `fmt` scripts run `vp`. CI's org-required `vite-plus / check` runs the transitional `ci:check` (`tsc --noEmit`) until the sources are formatted.
- **Sign-in is the WorkOS-HOSTED AuthKit page (owner correction 2026-07-09 — supersedes the 2026-07-02 inline-form doctrine).** Every sign-in entry point (`/sign-in`, `/admin`, `/dashboard`, `/profile`, the publisher claim form) now funnels through `/sign-in` → `/auth/login` → the hosted page. The hosted page owns the whole flow — Magic Auth, passwords, passkeys, and the environment-required **MFA step-up** — and maintains the shared AuthKit session on the auth domain, giving **continuous sign-in across the Mukoko/Nyuchi apps** (all AuthKit applications in one WorkOS environment). See `auth.md`.
- `/sign-in` renders a manual-retry error card when the OAuth callback fails (no auto-redirect loop); already-signed-in users still skip straight to `returnTo`.

### Fixed

- **MFA sign-in failures.** The environment enforces `MFA = Required`, and the inline form's hand-rolled TOTP challenge/enrolment (`workos.multiFactorAuth`) on the critical path is what kept breaking sign-in. The hosted page handles MFA natively.
- **`getSignInUrl()` during page render.** `getSignInUrl()` writes the PKCE/state cookie, and Next.js only allows cookie writes in a Server Action or Route Handler — calling it while rendering `/sign-in` threw (`Cookies can only be modified in a Server Action or Route Handler`), leaving the page on its "Sign-in unavailable" fallback. `/sign-in` now delegates to the `/auth/login` Route Handler, the only `getSignInUrl()` call site. (This same constraint is why the old inline page's hosted fallback link silently never rendered.)

### Removed

- The embedded inline AuthKit sign-in form (`src/components/auth/inline-sign-in.tsx`) and its Magic Auth / MFA Server Actions (`requestEmailCode`, `verifyEmailCode`, `verifyMfaCode`, `MfaState`). `src/lib/auth/actions.ts` keeps `isSignedIn()` and `signOutAction()`.
- The `TODO(on-primary)` markers in the error pages — the buttons now use the `text-on-primary` token instead of hardcoded white.

## [5.5.0] - 2026-07-03

### Added

- **Agent-readiness / AI-agent discovery.** Makes `news.mukoko.com` discoverable and usable by AI agents (tracks the isitagentready.com checklist). Shared values in `src/lib/agent-discovery.ts` mirror the gateway's real MCP/OAuth config. See `docs/agent-readiness.md`.
  - **MCP Server Card** (SEP-1649) at `/.well-known/mcp/server-card.json` — points agents at the MCP server (`news.mukoko.dev/mcp`), tool capability, auth hint.
  - **OAuth discovery** — `/.well-known/oauth-authorization-server` (RFC 8414, mirrors the WorkOS issuer `identity.nyuchi.com` + PKCE) and `/.well-known/oauth-protected-resource` (RFC 9728).
  - **`/auth.md`** — agent authentication guide (served as `text/markdown`); honest about the flow (public MCP client + authorization-code/PKCE, no open DCR).
  - **Markdown for Agents** — `src/middleware.ts` rewrites `GET` requests with `Accept: text/markdown` (and not `text/html`) for `/` and `/article/[id]` to `/api/agent-md`, which returns a clean markdown representation (`Content-Type: text/markdown` + `x-markdown-tokens`, `Vary: Accept`). Browsers keep the HTML page. Implemented in-app because the site runs on Vercel (Cloudflare's auto-markdown doesn't apply).
  - **WebMCP** — `src/components/agent/webmcp-provider.tsx` registers in-browser tools (`search_mukoko_news`, `get_latest_headlines`, `open_article`) via `navigator.modelContext`, backed by the same Server Actions the UI uses (no secrets client-side).
  - **`/llms.txt`** pointing agents at the above.
  - **Infra (documented, not code)** in `docs/agent-readiness.md`: DNS-AID SVCB records + DNSSEC for the `mukoko.com` zone.

## [5.4.0] - 2026-07-03

### Added

- **Verified-publisher dashboard (`/dashboard`).** A self-service home for approved media houses (gated to verified publishers; others are routed to the claim flow or a "claim under review" state). Server-rendered gate (`src/app/dashboard/page.tsx`) + client dashboard (`src/components/publisher/dashboard/publisher-dashboard.tsx`) backed by gateway Server Actions (`src/lib/publisher/dashboard.ts`):
  - **Trust score breakdown** — the headline: average trust across the org's feeds plus the levers a publisher controls (share of articles with a cover image, with full content, and successfully processed), each with a progress bar and an actionable hint when it needs attention.
  - **Your feeds** — per-source health, trust score, article counts, last-fetch errors, and a **"Submit a feed directly"** form (Google-News style): hand us a full-content feed URL and we ingest it automatically (staff-reviewed, marked pending) instead of scraping.
  - **Organization profile** — inline edit of name/website/description (verification/trust fields are never editable).
  - **Analytics** — article volume, last-30-days, and view/like/save totals.
  - Reached from the `/profile` **Publisher dashboard** card (which now points at `/dashboard`).
- **Publisher verification — claimant + admin surfaces (Tier 2).** The frontend half of the two-tier trust model (the gateway owns the engine + trust boost).
  - **Claim your publication** (`/publishers/claim`, `src/components/publisher/publisher-claim-form.tsx`) — a signed-in user asserts they represent a news source. Submission is a Server Action (`src/lib/publisher/actions.ts`) that proxies to the gateway's authenticated `POST /api/user/publisher-claims` (the gateway resolves the claimant's identity and writes the `submitted` claim — the frontend never crosses the identity-domain boundary). Unauthenticated users see the inline sign-in first.
  - **Admin review queue** (`/admin/publishers`, `src/components/admin/publisher-claims-review.tsx`) — reads pending claims from MongoDB (`getPublisherClaims` in `src/lib/mongodb/admin.ts`) and approves/rejects them through the gateway (`approvePublisherClaim`/`rejectPublisherClaim` in `src/lib/admin/gateway.ts`). New "Publishers" entry in the admin nav.
  - **Verified-publisher badge on `/sources`** — `getSources` now `$lookup`s `newsMediaOrganizations` so the directory badges sources whose organization has passed Tier-2 verification.

### Changed

- **`/profile` redesign + de-duplication.** Collapsed the logged-out screen to a single inline sign-in flow (was two redundant buttons), replaced the gradient avatar with a brand-compliant solid `container-tanzanite` fill + initials (the brand forbids gradients on surfaces), and added a **Publisher** card linking to the claim flow.

## [5.3.0] - 2026-07-02

### Added

- **On-site MFA (TOTP) step-up for inline sign-in.** When an account has MFA enabled, WorkOS returns an `mfa_challenge` / `mfa_enrollment` step-up after a correct Magic Auth code. `src/lib/auth/actions.ts` now resolves it (`verifyEmailCode` challenges the enrolled TOTP factor, or enrols a new one and returns its QR; new `verifyMfaCode` completes the second factor via `authenticateWithTotp`), and `inline-sign-in.tsx` renders the authenticator-code step on-site — no hosted redirect. See `auth.md`.
- **Segmented 6-box one-time-code input** shared by the emailed Magic Auth code and the authenticator code (auto-advance, paste, backspace, arrow keys).

### Changed

- `InlineSignIn` reworked into a three-step flow (email → code → MFA); MFA enrolment shows a scannable QR + manual secret fallback.

## [5.2.0] - 2026-06-27

### Changed

- **Brand refresh: Mukoko "Swarm" identity** (doctrine v4.1.0). Replaces the Nyuchi Brand v6 styling.
  - **Palette**: full **7 African Minerals** palette (cobalt, tanzanite, malachite, gold, terracotta, sodalite, copper) — each with light/dark + container/on-container values — added as theme-aware CSS variables in `src/app/globals.css` and exposed as Tailwind utilities. `--primary`=tanzanite, `--secondary`=cobalt, `--accent`=gold, `--success`=malachite, `--warning`=terracotta. Cobalt-dark corrected to `#00B0FF`.
  - **Mark**: new **Seed-of-Life** mark (7 hexes, tanzanite core) drives the header logo (`AppIcon` now renders `mukoko-mark-full-{light,dark}.svg`).
  - **App icons + favicon**: new full-palette app icons on deep tanzanite (`public/mukoko-appicon.png` + `-paper`/`-mono-tanzanite`), mono-tanzanite favicon set (`favicon.svg`, `favicon-dark.svg`, `favicon-{16,32,48,180}.png`), and Seed-of-Life lockups. `manifest.json` / layout metadata / theme-color updated (`#4B0082`).
  - **Typography**: body now **Noto Sans** (was Plus Jakarta Sans); headings stay **Noto Serif**; **JetBrains Mono** added for code/data. Wordmark is lowercase Noto Serif 600.

---

## [5.1.1] - 2026-06-27

### Fixed

- **Feed categories & keywords now read from the `engagement` subdocument**: `toArticle` resolves the display category from `engagement.interest_categories` (falling back to `articleSection`) and maps `engagement.tags` → `keywords` — handling both string- and object-shaped elements. Previously every article showed as **"general"** because the category was read from `articleSection`, which the RSS collector hardcodes.
- **Raw HTML no longer leaks into the article body**: new `stripHtml()` util (block tags → newlines, tags removed, common entities decoded, `script`/`style` dropped) cleans `content` in `toArticle`; the detail view drops empty paragraphs. Hardened against the CodeQL incomplete-multi-character-sanitization finding. +7 `stripHtml` unit tests.

### Added

- **"Read original" button** on the article page linking to the source URL.

### Notes

- Cross-repo (gateway/pipeline) work shipped alongside this release: the gateway migrated off the decommissioned `mukoko-news-api` Worker to **direct MongoDB reads + a fly-worker collection trigger**, consolidated to a single `POST /api/refresh`, and added a platform-team-gated **`trigger_enrichment` MCP tool**; the fly-worker's RSS fetch interval is now tunable via `RSS_COLLECTION_INTERVAL_MINUTES`. See the `mukoko-news-gateway` and `mukoko-news-pipeline` repos.

---

## [5.1.0] - 2026-06-21

### Changed

- **Three-repo split**: This repository (`nyuchi/mukoko-news`) is now the Next.js frontend only.
  - Gateway (Cloudflare Workers API + MCP) → [`nyuchi/mukoko-news-gateway`](https://github.com/nyuchi/mukoko-news-gateway)
  - Pipeline (Fly.io + Cloudflare processing) → [`nyuchi/mukoko-news-pipeline`](https://github.com/nyuchi/mukoko-news-pipeline)
- **Data access**: Pages now use MongoDB Server Actions (`src/lib/actions/feed.ts`) directly — no Cloudflare Worker API calls for reads
- **CI**: `.github/workflows/deploy.yml` reduced to `lint` + `test-frontend` jobs only
- **CLAUDE.md**, **README.md**, **CONTRIBUTING.md**, **SECURITY.md**: Rewritten to reflect frontend-only scope

### Removed

- `backend/`, `database/`, `mcp-package/` — moved to `nyuchi/mukoko-news-gateway`
- `fly-worker/`, `processing/`, `fundi-news-enrichment/`, `image-worker/` — moved to `nyuchi/mukoko-news-pipeline`
- `api-schema.yml`, `tsconfig.cloudflare.json`, `worker-configuration.d.ts` — gateway-specific
- `Dockerfile`, `fly.toml`, `docker-entrypoint.js` — pipeline-specific
- `scripts/dev-local.sh`, `scripts/generate-sitemap.js`, `test-backend-api.sh` — no longer applicable
- `.cloudflare/workers.json`, `.wranglerignore`, `.dockerignore` — not needed in frontend repo
- `plan.md` — stale planning document
- Root-level npm scripts for backend/pipeline (`dev:backend`, `build:backend`, `deploy:api`, etc.)

### Fixed

- Test mocks updated: `sources-page.test.tsx`, `embed-iframe.test.tsx`, `discover-page.test.tsx` now mock `@/lib/actions/feed` (Server Actions) instead of the removed `@/lib/api`
- `tsconfig.json` `exclude` list cleaned of non-existent directories

---

## [5.0.0] - 2026-06-15

### Added

- **newsdata.io ingestion** (pipeline): New collector runs every 6 h, ingesting articles from 16 African countries. Probes 9 RSS paths on new sources — creates active `feedSource` if found, inactive placeholder otherwise.
- **MongoDB Atlas search indexes**: `articles_vector_search` (1024-dim BGE-M3 cosine) and `articles_text_search` (lucene.english fuzzy). Related articles and search now use Atlas search with regex fallback.
- **MCP server v2.0.0**: Task-based tools supporting country codes (ZW, KE), region names, and city names. Tools: `get_briefing`, `track_story`, `get_location_news`, `compare_locations`, `get_source_view`, `find_stories`, `get_my_feed`, `get_trending_analytics`, `detect_surge`, `get_content_analytics`.
- **Sources page** (`/sources`): Full directory of all news sources with stats, filtering, and sorting.
- **New tests**: `src/lib/__tests__/rate-limit.test.ts`, `src/lib/__tests__/refresh.test.ts`.

### Security

- **IDOR fixes**: Four `/api/user/*` handlers replaced query-param userId with identity from verified JWT.
- **Admin gate**: Feed source initialization now requires admin role.
- **Input clamping**: View endpoint clamps `reading_time` (0–3600 s) and `scroll_depth` (0–100%).

### Fixed

- Fly.io app name corrected in configuration.

---

## [4.0.2] - 2026-01-24

### Added

- **Schema.org JSON-LD**: Structured data for SEO (NewsArticle, Organization, BreadcrumbList)
- **Mobile Bottom Navigation**: Quick access to Home, Discover, NewsBytes, Search, Profile
- **Breadcrumb Navigation**: Clear navigation hierarchy on article pages
- **Country Selector Integration**: Country selection filters the news feed
- **Centralized Constants**: Countries and categories in `src/lib/constants.ts`
- **BASE_URL Utilities**: `getArticleUrl()` and `getFullUrl()` for consistent URL generation
- **JSON-LD XSS Prevention**: Unicode escaping for `<`, `>`, `&` in structured data
- **safeCssUrl Utility**: Centralized CSS `url()` builder in `src/lib/utils.ts`
- **Security Test Suite**: Injection and attack vector tests (+38 security tests)

### Fixed

- XSS vulnerabilities in Avatar, NewsBytes, and JSON-LD components
- Memory leak in article page share timeout cleanup
- SSR safety: fixed `window.location` usage in server context
- Stale closure in pull-to-refresh (now uses ref pattern)
- O(n²) keyword cloud rendering — memoized
- Breadcrumb keys use stable `href || label`, not array index
- Bottom nav routing uses anchored regex to match exact article paths

### Changed

- Simplified feed layout: Featured + Latest (from 5 sections)
- Font loading: switched from `next/font` to CSS `@import`

---

## [4.0.1] - 2025-12-31

### Added

- **Tag Cloud**: Trending Topics section on Discover page
- **TikTok Desktop Layout**: NewsBytes centered vertical frame on desktop (9:16 aspect ratio)
- **Pan-African Country Support**: RSS articles inherit `country_id` from their source

### Fixed

- Discover page shows all 54 countries regardless of article count
- Category filtering uses `category_id` correctly

---

## [4.0.0] - 2025-12-31

### Added

- **Next.js 15 Frontend**: Complete migration from React Native Expo
- **Tailwind CSS 4**: CSS variables and design tokens
- **Dark Mode**: next-themes with system detection
- **TikTok-Style NewsBytes**: Vertical scroll feed with CSS scroll-snap
- **Radix UI**: Accessible primitives for dialogs, dropdowns, tabs
- **Error Boundaries**: Graceful error handling throughout

### Changed

- Framework: React Native Expo → Next.js 15 App Router
- Styling: React Native Paper → Tailwind CSS 4
- Build: Expo → Next.js / Vercel
- Environment variables: `EXPO_PUBLIC_*` → `NEXT_PUBLIC_*`

### Removed

- `mobile/` directory and all React Native / Expo dependencies

---

## [0.1.0] - 2025-12-20

### Added

- Initial release: Cloudflare Workers backend (Hono), React Native Expo app, D1 database, Pan-African RSS aggregation, WorkOS authentication, RBAC, real-time analytics

---

## Version History

| Version | Date       | Summary                                     |
| ------- | ---------- | ------------------------------------------- |
| [5.1.0] | 2026-06-21 | Three-repo split — frontend only            |
| [5.0.0] | 2026-06-15 | newsdata.io ingestion, MCP v2, Sources page |
| [4.0.2] | 2026-01-24 | Schema.org SEO, mobile nav, XSS fixes       |
| [4.0.1] | 2025-12-31 | Keywords API, TikTok desktop layout         |
| [4.0.0] | 2025-12-31 | Next.js migration                           |
| [0.1.0] | 2025-12-20 | Initial release (React Native Expo)         |

## Links

- [Repository](https://github.com/nyuchi/mukoko-news)
- [Issues](https://github.com/nyuchi/mukoko-news/issues)
- [Security Policy](SECURITY.md)
- [Contributing Guide](CONTRIBUTING.md)

---

"Ndiri nekuti tiri" — I am because we are
