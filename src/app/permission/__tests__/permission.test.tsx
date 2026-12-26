import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'x-forwarded-for': '10.0.0.1' }) }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));

import PermissionPage, { metadata } from '../page';
import { answerPermission } from '../actions';

const LINK = 'a-link-secret-0123456789';
const fetchMock = vi.fn();
const answers = (body: unknown, status = 200) =>
  fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status }));
const open = async (params: Record<string, string>) =>
  render(await PermissionPage({ searchParams: Promise.resolve(params) }));
const buttons = () => screen.queryAllByRole('button').map((b) => b.textContent);
const press = (fields: Record<string, string>) => {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return answerPermission(form);
};

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  fetchMock.mockReset();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('/permission', () => {
  it('only looks the link up, even when the email already says no', async () => {
    answers({ permission: 'waiting', answer: null, outlets: ['Harare Post'] });
    await open({ t: LINK, answer: 'no' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/publisher-permission\/link$/);
    expect(screen.getByText(/Nothing is saved until you press/)).toBeTruthy();
    expect(screen.getByText(/stories from Harare Post/)).toBeTruthy();
    expect(buttons()).toEqual([
      'Yes, keep our stories',
      'No, take them down',
      "Keep our stories, but don't email us",
    ]);
  });

  it('still offers a no after a yes, and nothing after a no', async () => {
    answers({ permission: 'yes', answer: 'yes', outlets: ['Harare Post'] });
    const { unmount } = await open({ t: LINK });
    expect(buttons()).toEqual(['No, take them down', "Keep our stories, but don't email us"]);
    unmount();
    answers({ permission: 'no', answer: 'no', outlets: ['Harare Post'] });
    await open({ t: LINK });
    expect(buttons()).toEqual([]);
    expect(screen.getByText(/coming down/)).toBeTruthy();
  });

  it('says how else to answer when the link cannot be opened', async () => {
    answers({}, 404);
    await open({ t: LINK });
    expect(screen.getByText(/reply to that email/)).toBeTruthy();
    expect(buttons()).toEqual([]);
  });

  it('stays out of search results and keeps its address to itself', () => {
    expect(metadata).toMatchObject({ robots: { index: false }, referrer: 'no-referrer' });
  });
});

describe('pressing an answer', () => {
  it('saves it and shows what it did', async () => {
    answers({ permission: 'no' });
    await expect(press({ t: LINK, answer: 'no' })).rejects.toThrow(`redirect:/permission?t=${LINK}`);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/publisher-permission\/answer$/);
    expect(JSON.parse(init.body)).toEqual({ t: LINK, answer: 'no' });
  });

  it('says so when it was not saved', async () => {
    answers({}, 503);
    await expect(press({ t: LINK, answer: 'yes' })).rejects.toThrow('failed=1');
  });

  it('saves nothing that is not one of the answers', async () => {
    await expect(press({ t: LINK, answer: 'toString' })).rejects.toThrow('redirect:/permission');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
