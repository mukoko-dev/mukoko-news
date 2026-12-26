import { beforeEach, describe, expect, it, vi } from 'vitest';

const findOne = vi.fn();
const updateOne = vi.fn();
vi.mock('@/lib/mongodb/client', () => ({
  getDomainDb: async () => ({ collection: () => ({ findOne, updateOne }) }),
}));

import { getPersonByWorkosId, updatePersonByWorkosId, updatePickByWorkosId } from '@/lib/mongodb/identity';

beforeEach(() => {
  vi.clearAllMocks();
  updateOne.mockResolvedValue({ matchedCount: 1 });
});

describe('getPersonByWorkosId', () => {
  it.each([
    ['changed in another app', 'Mai Moyo', 'Mai', 'Moyo'],
    ['with a longer family name', 'Mai van der Berg', 'Mai', 'van der Berg'],
    ['changed to a single name', 'Mai', 'Mai', null],
    ['unchanged', 'Rudo Jere', 'Rudo', 'Jere'],
    ['never saved', null, 'Rudo', 'Jere'],
  ])('shows the right parts of a whole name %s', async (_what, name, givenName, familyName) => {
    findOne.mockResolvedValue({ _id: 'p1', name, givenName: 'Rudo', familyName: 'Jere' });
    await expect(getPersonByWorkosId('user_me')).resolves.toMatchObject({ givenName, familyName });
  });

  it('keeps a two-word given name together', async () => {
    findOne.mockResolvedValue({ name: 'Mary Anne Moyo', givenName: 'Mary Anne', familyName: 'Moyo' });
    await expect(getPersonByWorkosId('user_me')).resolves.toMatchObject({
      givenName: 'Mary Anne',
      familyName: 'Moyo',
    });
  });
});

describe('updatePersonByWorkosId', () => {
  it('marks a changed name as the newer edit for the WorkOS sync', async () => {
    await updatePersonByWorkosId('user_me', { name: 'Rudo Jere' });
    const { $set } = updateOne.mock.calls[0][1];
    expect($set.profileUpdatedAt).toBeInstanceOf(Date);
    expect($set.profileUpdatedAt).toEqual($set.updatedAt);
  });

  it('does not mark it for interests, which WorkOS never holds', async () => {
    await updatePickByWorkosId('user_me', 'interests', 'technology', true);
    const [{ $set }] = updateOne.mock.calls[0][1];
    expect($set).toHaveProperty('interests');
    expect($set).not.toHaveProperty('profileUpdatedAt');
  });
});
