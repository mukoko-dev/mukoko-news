import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import {
  POST as likePost,
  PUT as likePut,
  DELETE as likeDelete,
} from '@/app/api/articles/[id]/like/route';
import { POST as viewPost } from '@/app/api/articles/[id]/view/route';
import {
  POST as savePost,
  PUT as savePut,
  DELETE as saveDelete,
} from '@/app/api/articles/[id]/save/route';
import { getDb } from '@/lib/mongodb/client';

// The routes hit MongoDB through getDb() — mock the client module so no
// connection is attempted. Rate limiting is exercised for real (the in-memory
// limiter from src/lib/rate-limit.ts), isolated per test via unique IPs.
vi.mock('@/lib/mongodb/client', () => ({
  getDb: vi.fn(),
  QUERY_MAX_TIME_MS: 15000,
}));

// ⚠️ Likes and saves are ACCOUNT-ONLY as of the reader tier model, so this
// suite has to say who is asking — and it must say so explicitly rather than
// leaning on a default.
//
// Before the gate there was no authkit mock here at all: `withAuth()` threw,
// `resolveEngagementSubject` caught it and returned an anonymous subject, and
// every test ran as a stranger without ever saying so. That is precisely the
// shape of an accidentally-passing suite — the identity under test was a side
// effect of an unmocked module rather than a decision — so it is pinned now,
// and `signedOut()` is what the denial tests use.
const mockWithAuth = vi.fn();
vi.mock('@workos-inc/authkit-nextjs', () => ({
  withAuth: () => mockWithAuth(),
}));

function signedIn(id = 'user_1') {
  mockWithAuth.mockResolvedValue({ user: { id } });
}

function signedOut() {
  mockWithAuth.mockResolvedValue({ user: null });
}

type MockCollection = {
  findOne: ReturnType<typeof vi.fn>;
  insertOne: ReturnType<typeof vi.fn>;
  deleteOne: ReturnType<typeof vi.fn>;
  deleteMany: ReturnType<typeof vi.fn>;
  updateOne: ReturnType<typeof vi.fn>;
  findOneAndUpdate: ReturnType<typeof vi.fn>;
  countDocuments: ReturnType<typeof vi.fn>;
};

function makeCollection(overrides: Partial<MockCollection> = {}): MockCollection {
  return {
    findOne: vi.fn().mockResolvedValue(null),
    insertOne: vi.fn().mockResolvedValue({ acknowledged: true }),
    deleteOne: vi.fn().mockResolvedValue({ deletedCount: 1 }),
    deleteMany: vi.fn().mockResolvedValue({ deletedCount: 1 }),
    updateOne: vi.fn().mockResolvedValue({ modifiedCount: 1 }),
    findOneAndUpdate: vi.fn().mockResolvedValue(null),
    countDocuments: vi.fn().mockResolvedValue(0),
    ...overrides,
  };
}

function makeDb(collections: Record<string, MockCollection>) {
  return {
    collection: vi.fn((name: string) => {
      if (!collections[name]) collections[name] = makeCollection();
      return collections[name];
    }),
  };
}

function useDb(collections: Record<string, MockCollection>) {
  vi.mocked(getDb).mockResolvedValue(makeDb(collections) as unknown as never);
  return collections;
}

// The rate limiter's window map is module-global and shared across tests in
// this file — every test uses a fresh IP so windows never interfere.
let ipCounter = 0;
function nextIp(): string {
  ipCounter += 1;
  return `10.${Math.floor(ipCounter / 65536) % 256}.${Math.floor(ipCounter / 256) % 256}.${ipCounter % 256}`;
}

const BROWSER_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

function makeRequest(
  path: string,
  ip: string,
  cookie?: string,
  method = 'POST',
  userAgent: string | null = BROWSER_UA,
): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers: {
      'x-forwarded-for': ip,
      ...(userAgent ? { 'user-agent': userAgent } : {}),
      ...(cookie ? { cookie } : {}),
    },
  });
}

function withParams(id: string) {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  vi.mocked(getDb).mockReset();
  mockWithAuth.mockReset();
  // Signed in unless a test says otherwise: these routes now require it, so
  // the interesting default is the one where the work actually happens.
  signedIn();
});

const DUPLICATE = () => Object.assign(new Error('dup'), { code: 11000 });

describe('/api/articles/[id]/like', () => {
  it('PUT likes an article under the signed-in user key and moves the count by one', async () => {
    const cols = useDb({
      articles: makeCollection({
        findOne: vi.fn().mockResolvedValue({ _id: 'a-1', likesCount: 4 }),
        findOneAndUpdate: vi.fn().mockResolvedValue({ _id: 'a-1', likesCount: 5 }),
      }),
      articleLikes: makeCollection(),
    });

    const res = await likePut(makeRequest('/api/articles/a-1/like', nextIp(), undefined, 'PUT'), withParams('a-1'));

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, liked: true, count: 5 });
    // The like is stored against `user:<id>`, which is what makes it follow the
    // account across devices.
    expect(cols.articleLikes.insertOne.mock.calls[0][0]).toMatchObject({
      articleId: 'a-1',
      sessionId: 'user:user_1',
    });
    expect(cols.articles.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: 'a-1' },
      { $inc: { likesCount: 1 } },
      expect.objectContaining({ returnDocument: 'after' })
    );
    // The per-like recount is gone: it was a read that grows with popularity.
    expect(cols.articleLikes.countDocuments).not.toHaveBeenCalled();
    // No anonymous cookie is minted: a caller without a session never reaches
    // this code, so minting one would be dead state on a real user.
    expect(res.cookies.get('mukoko_session')).toBeUndefined();
  });

  it('a retried PUT is a no-op: still liked, nothing deleted, the article untouched', async () => {
    const cols = useDb({
      articles: makeCollection({ findOne: vi.fn().mockResolvedValue({ _id: 'a-1', likesCount: 5 }) }),
      articleLikes: makeCollection({ insertOne: vi.fn().mockRejectedValue(DUPLICATE()) }),
    });

    const res = await likePut(makeRequest('/api/articles/a-1/like', nextIp(), undefined, 'PUT'), withParams('a-1'));

    expect(res.status).toBe(200);
    // The old toggle answered `liked: false` here — a retried tap unliked.
    expect(await res.json()).toMatchObject({ success: true, liked: true, count: 5 });
    expect(cols.articleLikes.deleteMany).not.toHaveBeenCalled();
    expect(cols.articles.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('DELETE unlikes and moves the count down by one, never below zero', async () => {
    const cols = useDb({
      articles: makeCollection({
        findOne: vi.fn().mockResolvedValue({ _id: 'a-1', likesCount: 5 }),
        findOneAndUpdate: vi.fn().mockResolvedValue({ _id: 'a-1', likesCount: 4 }),
      }),
      articleLikes: makeCollection(),
    });

    const res = await likeDelete(
      makeRequest('/api/articles/a-1/like', nextIp(), 'mukoko_session=sess-1', 'DELETE'),
      withParams('a-1')
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, liked: false, count: 4 });
    expect(cols.articleLikes.insertOne).not.toHaveBeenCalled();
    // The cookie is still SENT, but the user key wins.
    expect(cols.articleLikes.deleteMany).toHaveBeenCalledWith({
      articleId: 'a-1',
      sessionId: 'user:user_1',
    });
    expect(cols.articles.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: 'a-1', likesCount: { $gt: 0 } },
      { $inc: { likesCount: -1 } },
      expect.anything()
    );
  });

  it('a retried DELETE changes nothing and does not touch the count', async () => {
    const cols = useDb({
      articles: makeCollection({ findOne: vi.fn().mockResolvedValue({ _id: 'a-1', likesCount: 4 }) }),
      articleLikes: makeCollection({ deleteMany: vi.fn().mockResolvedValue({ deletedCount: 0 }) }),
    });

    const res = await likeDelete(
      makeRequest('/api/articles/a-1/like', nextIp(), undefined, 'DELETE'),
      withParams('a-1')
    );

    expect(await res.json()).toMatchObject({ success: true, liked: false, count: 4 });
    expect(cols.articles.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('POST still toggles off on a duplicate, for clients cached before PUT/DELETE', async () => {
    const cols = useDb({
      articles: makeCollection({
        findOne: vi.fn().mockResolvedValue({ _id: 'a-1', likesCount: 5 }),
        findOneAndUpdate: vi.fn().mockResolvedValue({ _id: 'a-1', likesCount: 4 }),
      }),
      articleLikes: makeCollection({ insertOne: vi.fn().mockRejectedValue(DUPLICATE()) }),
    });

    const res = await likePost(makeRequest('/api/articles/a-1/like', nextIp()), withParams('a-1'));

    expect(await res.json()).toMatchObject({ success: true, liked: false, count: 4 });
    expect(cols.articleLikes.deleteMany).toHaveBeenCalledWith({
      articleId: 'a-1',
      sessionId: 'user:user_1',
    });
  });

  it('returns 404 when the article does not exist', async () => {
    useDb({ articles: makeCollection() }); // findOne resolves null

    const res = await likePost(
      makeRequest('/api/articles/missing/like', nextIp()),
      withParams('missing')
    );

    expect(res.status).toBe(404);
  });

  it('rejects an empty article id with 400 before touching Mongo', async () => {
    const res = await likePost(makeRequest('/api/articles//like', nextIp()), withParams(''));

    expect(res.status).toBe(400);
    expect(getDb).not.toHaveBeenCalled();
  });

  it('rejects an article id longer than 128 chars with 400 before touching Mongo', async () => {
    const res = await likePost(
      makeRequest('/api/articles/x/like', nextIp()),
      withParams('x'.repeat(129))
    );

    expect(res.status).toBe(400);
    expect(getDb).not.toHaveBeenCalled();
  });

  it('rate limits after 10 requests/minute per IP with a Retry-After header', async () => {
    useDb({
      articles: makeCollection({ findOne: vi.fn().mockResolvedValue({ _id: 'a-1' }) }),
    });
    const ip = nextIp();

    for (let i = 0; i < 10; i++) {
      const res = await likePost(makeRequest('/api/articles/a-1/like', ip), withParams('a-1'));
      expect(res.status).toBe(200);
    }

    const blocked = await likePost(makeRequest('/api/articles/a-1/like', ip), withParams('a-1'));
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBe('60');
    expect(await blocked.json()).toEqual({ error: 'Too many requests' });
    expect(getDb).toHaveBeenCalledTimes(10); // the blocked request never reached Mongo
  });

  it('tracks the rate limit per IP', async () => {
    useDb({
      articles: makeCollection({ findOne: vi.fn().mockResolvedValue({ _id: 'a-1' }) }),
    });
    const ipA = nextIp();
    const ipB = nextIp();

    for (let i = 0; i < 10; i++) {
      await likePost(makeRequest('/api/articles/a-1/like', ipA), withParams('a-1'));
    }
    const blockedA = await likePost(makeRequest('/api/articles/a-1/like', ipA), withParams('a-1'));
    expect(blockedA.status).toBe(429);

    const allowedB = await likePost(makeRequest('/api/articles/a-1/like', ipB), withParams('a-1'));
    expect(allowedB.status).toBe(200);
  });
});

describe('POST /api/articles/[id]/view', () => {
  it('records a view as one upsert into the daily rollup and never writes the article', async () => {
    const articles = makeCollection({ findOne: vi.fn().mockResolvedValue({ _id: 'a-2' }) });
    const rollup = makeCollection({ findOneAndUpdate: vi.fn().mockResolvedValue({ views: 8 }) });
    const cols = useDb({ articles, articleViewDaily: rollup, articleViews: makeCollection() });

    const res = await viewPost(makeRequest('/api/articles/a-2/view', nextIp()), withParams('a-2'));

    expect(res.status).toBe(200);
    // Same response shape; `views` is today's count for the article.
    expect(await res.json()).toMatchObject({ success: true, views: 8, counted: true });

    const day = new Date().toISOString().slice(0, 10);
    expect(rollup.findOneAndUpdate).toHaveBeenCalledOnce();
    const [filter, update, options] = rollup.findOneAndUpdate.mock.calls[0];
    expect(filter).toEqual({ _id: `a-2:${day}` });
    expect(update).toMatchObject({ $inc: { views: 1 }, $setOnInsert: { articleId: 'a-2', day } });
    expect(options).toMatchObject({ upsert: true, returnDocument: 'after' });

    // The ~37 KB article document is neither written nor re-read, and there is
    // no longer one document per view.
    expect(articles.updateOne).not.toHaveBeenCalled();
    expect(articles.findOneAndUpdate).not.toHaveBeenCalled();
    expect(articles.findOne).toHaveBeenCalledOnce();
    expect(articles.findOne.mock.calls[0][1]).toMatchObject({ projection: { _id: 1 } });
    expect(cols.articleViews.insertOne).not.toHaveBeenCalled();
  });

  it('retries once when two first-views of the day race to create the rollup row', async () => {
    const rollup = makeCollection({
      findOneAndUpdate: vi
        .fn()
        .mockRejectedValueOnce(Object.assign(new Error('dup'), { code: 11000 }))
        .mockResolvedValueOnce({ views: 2 }),
    });
    useDb({
      articles: makeCollection({ findOne: vi.fn().mockResolvedValue({ _id: 'a-2' }) }),
      articleViewDaily: rollup,
    });

    const res = await viewPost(makeRequest('/api/articles/a-2/view', nextIp()), withParams('a-2'));

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, views: 2 });
    expect(rollup.findOneAndUpdate).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['Googlebot', 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'],
    ['a link unfurler', 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)'],
    ['a script', 'curl/8.5.0'],
    ['a headless browser', 'Mozilla/5.0 HeadlessChrome/120.0.0.0 Safari/537.36'],
    ['no user agent at all', null],
  ])('does not count %s and never touches the database', async (_label, ua) => {
    const res = await viewPost(
      makeRequest('/api/articles/a-2/view', nextIp(), undefined, 'POST', ua),
      withParams('a-2')
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, views: 0, counted: false });
    expect(getDb).not.toHaveBeenCalled();
  });

  it('returns 404 when the article does not exist', async () => {
    useDb({ articles: makeCollection() });

    const res = await viewPost(
      makeRequest('/api/articles/missing/view', nextIp()),
      withParams('missing')
    );

    expect(res.status).toBe(404);
  });

  it('rejects an invalid article id with 400 before touching Mongo', async () => {
    const empty = await viewPost(makeRequest('/api/articles//view', nextIp()), withParams(''));
    expect(empty.status).toBe(400);

    const tooLong = await viewPost(
      makeRequest('/api/articles/x/view', nextIp()),
      withParams('x'.repeat(129))
    );
    expect(tooLong.status).toBe(400);
    expect(getDb).not.toHaveBeenCalled();
  });

  it('rate limits after 60 requests/minute per IP with a Retry-After header', async () => {
    useDb({
      articles: makeCollection({
        findOne: vi.fn().mockResolvedValue({ _id: 'a-2', viewsCount: 1 }),
      }),
      articleViews: makeCollection(),
    });
    const ip = nextIp();

    for (let i = 0; i < 60; i++) {
      const res = await viewPost(makeRequest('/api/articles/a-2/view', ip), withParams('a-2'));
      expect(res.status).toBe(200);
    }

    const blocked = await viewPost(makeRequest('/api/articles/a-2/view', ip), withParams('a-2'));
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBe('60');
    expect(await blocked.json()).toEqual({ error: 'Too many requests' });
  });
});

describe('/api/articles/[id]/save', () => {
  it('PUT saves with a single insert and no read first', async () => {
    const cols = useDb({ articleSaves: makeCollection() });

    const res = await savePut(makeRequest('/api/articles/a-3/save', nextIp(), undefined, 'PUT'), withParams('a-3'));

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, saved: true });
    expect(cols.articleSaves.insertOne).toHaveBeenCalledOnce();
    // The check-then-act read is gone: the unique index decides.
    expect(cols.articleSaves.findOne).not.toHaveBeenCalled();
  });

  it('a retried PUT answers saved, not unsaved', async () => {
    const cols = useDb({
      articleSaves: makeCollection({ insertOne: vi.fn().mockRejectedValue(DUPLICATE()) }),
    });

    const res = await savePut(makeRequest('/api/articles/a-3/save', nextIp(), undefined, 'PUT'), withParams('a-3'));

    expect(await res.json()).toMatchObject({ success: true, saved: true });
    expect(cols.articleSaves.deleteMany).not.toHaveBeenCalled();
  });

  it('DELETE unsaves under the signed-in user key', async () => {
    const cols = useDb({ articleSaves: makeCollection() });

    const res = await saveDelete(
      makeRequest('/api/articles/a-3/save', nextIp(), 'mukoko_session=sess-3', 'DELETE'),
      withParams('a-3')
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, saved: false });
    expect(cols.articleSaves.insertOne).not.toHaveBeenCalled();
    expect(cols.articleSaves.deleteMany).toHaveBeenCalledWith({
      articleId: 'a-3',
      sessionId: 'user:user_1',
    });
  });

  it('POST still toggles, for clients cached before PUT/DELETE', async () => {
    const cols = useDb({
      articleSaves: makeCollection({ insertOne: vi.fn().mockRejectedValue(DUPLICATE()) }),
    });

    const res = await savePost(makeRequest('/api/articles/a-3/save', nextIp()), withParams('a-3'));

    expect(await res.json()).toMatchObject({ success: true, saved: false });
    expect(cols.articleSaves.deleteMany).toHaveBeenCalledOnce();
  });

  it('rejects an unexpected database error with 500', async () => {
    useDb({
      articleSaves: makeCollection({ insertOne: vi.fn().mockRejectedValue(new Error('boom')) }),
    });

    const res = await savePut(makeRequest('/api/articles/a-3/save', nextIp(), undefined, 'PUT'), withParams('a-3'));

    expect(res.status).toBe(500);
  });

  it('rejects an invalid article id with 400 before touching Mongo', async () => {
    const empty = await savePost(makeRequest('/api/articles//save', nextIp()), withParams(''));
    expect(empty.status).toBe(400);

    const tooLong = await savePost(
      makeRequest('/api/articles/x/save', nextIp()),
      withParams('x'.repeat(129))
    );
    expect(tooLong.status).toBe(400);
    expect(getDb).not.toHaveBeenCalled();
  });

  it('rate limits after 10 requests/minute per IP with a Retry-After header', async () => {
    useDb({ articleSaves: makeCollection() });
    const ip = nextIp();

    for (let i = 0; i < 10; i++) {
      const res = await savePost(makeRequest('/api/articles/a-3/save', ip), withParams('a-3'));
      expect(res.status).toBe(200);
    }

    const blocked = await savePost(makeRequest('/api/articles/a-3/save', ip), withParams('a-3'));
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBe('60');
    expect(await blocked.json()).toEqual({ error: 'Too many requests' });
  });

  it('keeps rate-limit buckets separate per endpoint for the same IP', async () => {
    useDb({
      articles: makeCollection({ findOne: vi.fn().mockResolvedValue({ _id: 'a-4' }) }),
      articleSaves: makeCollection(),
      articleLikes: makeCollection({ countDocuments: vi.fn().mockResolvedValue(1) }),
    });
    const ip = nextIp();

    // Exhaust the save bucket for this IP…
    for (let i = 0; i < 10; i++) {
      await savePost(makeRequest('/api/articles/a-4/save', ip), withParams('a-4'));
    }
    expect(
      (await savePost(makeRequest('/api/articles/a-4/save', ip), withParams('a-4'))).status
    ).toBe(429);

    // …like from the same IP is still allowed (its own bucket).
    expect(
      (await likePost(makeRequest('/api/articles/a-4/like', ip), withParams('a-4'))).status
    ).toBe(200);
  });
});

describe('interactions are account-only', () => {
  it('denies an anonymous like with 401 and writes nothing', async () => {
    signedOut();
    const cols = useDb({
      articles: makeCollection({ findOne: vi.fn().mockResolvedValue({ _id: 'a-9' }) }),
      articleLikes: makeCollection(),
    });

    const res = await likePost(makeRequest('/api/articles/a-9/like', nextIp()), withParams('a-9'));

    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ success: false, requiresAuth: true });
    // The gate is in FRONT of the database, not behind it. A 401 that still
    // read the article would hand an anonymous caller a free existence oracle
    // and spend a round trip on a request we were always going to refuse.
    expect(getDb).not.toHaveBeenCalled();
    expect(cols.articleLikes.insertOne).not.toHaveBeenCalled();
  });

  it('denies an anonymous save with 401 and writes nothing', async () => {
    signedOut();
    const cols = useDb({ articleSaves: makeCollection() });

    const res = await savePost(makeRequest('/api/articles/a-9/save', nextIp()), withParams('a-9'));

    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ success: false, requiresAuth: true });
    expect(cols.articleSaves.insertOne).not.toHaveBeenCalled();
  });

  it('answers requiresAuth so the client can send the reader to sign in', async () => {
    signedOut();
    useDb({});
    const res = await likePost(makeRequest('/api/articles/a-9/like', nextIp()), withParams('a-9'));

    // Not a bare 403. The difference is what the UI does with it: `requiresAuth`
    // means "offer the account", while an unexplained refusal means "something
    // went wrong" — and nothing went wrong.
    const body = await res.json();
    expect(body.requiresAuth).toBe(true);
    expect(typeof body.message).toBe('string');
  });

  it('gates BEFORE validating the article id — which is what proves it is the gate', async () => {
    // ⚠️ This test exists because the four around it could not tell the guard
    // apart from the orphan-subject check further down the route. Both answer
    // 401 for an anonymous caller, so disabling the guard entirely left the
    // whole suite green — a set of tests that certified a gate they were not
    // touching.
    //
    // Ordering is the discriminator. The guard runs above the id validation, so
    // an anonymous caller with a plainly invalid id gets 401 and not 400: only
    // the guard can produce that answer, because the orphan check sits below
    // the validation that would have returned 400 first.
    signedOut();

    const res = await likePost(makeRequest('/api/articles//like', nextIp()), withParams(''));

    expect(res.status).toBe(401);
    expect(getDb).not.toHaveBeenCalled();
  });

  it('FAILS CLOSED when the session cannot be read at all', async () => {
    // An auth outage denying a like is small, visible and self-correcting. An
    // auth outage silently opening an account-only capability is none of those,
    // and nothing in the logs would ever show it.
    mockWithAuth.mockRejectedValue(new Error('workos unreachable'));
    useDb({});

    // An invalid id for the same reason as the test above: 401 here can only
    // have come from the guard, since the id check would otherwise answer 400.
    const res = await likePost(makeRequest('/api/articles//like', nextIp()), withParams(''));

    expect(res.status).toBe(401);
  });

  it('does NOT gate views — a read is not an interaction', async () => {
    // The distinction the whole tier model rests on. Views fire on every article
    // load including a crawler's, and gating them would both break the counter
    // and wall the traffic this product runs on.
    signedOut();
    useDb({
      articles: makeCollection({
        findOne: vi.fn().mockResolvedValue({ _id: 'a-10', viewsCount: 3 }),
      }),
      articleViews: makeCollection(),
    });

    const res = await viewPost(makeRequest('/api/articles/a-10/view', nextIp()), withParams('a-10'));

    expect(res.status).toBe(200);
  });
});
