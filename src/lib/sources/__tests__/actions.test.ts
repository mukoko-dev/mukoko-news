import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { suggestSource } from '../actions';

const { mockWithAuth } = vi.hoisted(() => ({ mockWithAuth: vi.fn() }));
vi.mock('@workos-inc/authkit-nextjs', () => ({ withAuth: mockWithAuth }));

const INPUT = { name: 'Harare Post', url: 'hararepost.co.zw', countryCode: 'ZW' };
const fetchMock = vi.fn();
const answer = (status: number, body: unknown) =>
  fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status }));

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
  mockWithAuth.mockResolvedValue({ accessToken: 'reader-token' });
});
afterEach(() => vi.unstubAllGlobals());

describe('suggestSource', () => {
  it("sends the suggestion as the signed-in reader", async () => {
    answer(201, { ok: true, status: 'submitted' });
    expect(await suggestSource(INPUT)).toEqual({ ok: true, alreadySuggested: false });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/user\/source-suggestions$/);
    expect(init.headers.Authorization).toBe('Bearer reader-token');
    expect(JSON.parse(init.body)).toEqual(INPUT);
  });

  it('reports a source someone already suggested', async () => {
    answer(200, { ok: true, status: 'already_suggested' });
    expect(await suggestSource(INPUT)).toEqual({ ok: true, alreadySuggested: true });
  });

  it('does not call the gateway for a signed-out reader or an incomplete form', async () => {
    expect((await suggestSource({ ...INPUT, name: ' ' })).ok).toBe(false);
    mockWithAuth.mockResolvedValue({ user: null });
    expect((await suggestSource(INPUT)).error).toMatch(/sign in/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('passes on a reason the reader can act on, but not a server error', async () => {
    answer(409, { error: 'We already carry this source.' });
    expect((await suggestSource(INPUT)).error).toBe('We already carry this source.');
    answer(500, { error: 'MongoServerError: boom' });
    expect((await suggestSource(INPUT)).error).toBe('We could not save your suggestion. Please try again.');
  });
});
