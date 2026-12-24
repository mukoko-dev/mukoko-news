import { beforeEach, expect, it, vi } from 'vitest'

const withAuth = vi.hoisted(() => vi.fn())
const updateOne = vi.hoisted(() => vi.fn())
const findOne = vi.hoisted(() => vi.fn())
vi.mock('@workos-inc/authkit-nextjs', () => ({ withAuth }))
vi.mock('@/lib/mongodb/client', () => ({
  getDomainDb: async () => ({ collection: () => ({ updateOne, findOne }) }),
}))

import { getMyPicksAction, setMyPickAction } from '@/lib/actions/picks'

beforeEach(() => {
  vi.clearAllMocks()
  withAuth.mockResolvedValue({ user: { id: 'user_me' } })
  updateOne.mockResolvedValue({ matchedCount: 1 })
})

it("changes only the signed-in reader's own record", async () => {
  expect(await setMyPickAction('interests', 'music', true)).toEqual({ ok: true })
  expect(updateOne.mock.calls[0][0]).toEqual({
    workosUserId: 'user_me',
    isActive: { $ne: false },
  })
})

it('refuses a signed-out caller and what the list does not hold', async () => {
  expect(await setMyPickAction('interests', 'crop-farming', true)).toEqual({ ok: false })
  expect(await setMyPickAction('roles' as 'interests', 'admin', true)).toEqual({ ok: false })
  withAuth.mockResolvedValue({ user: null })
  expect(await setMyPickAction('interests', 'music', true)).toEqual({ ok: false })
  expect(await getMyPicksAction()).toBeNull()
  expect(updateOne).not.toHaveBeenCalled()
})

it('says so when nothing was saved or read', async () => {
  updateOne.mockResolvedValue({ matchedCount: 0 })
  expect(await setMyPickAction('interests', 'music', true)).toEqual({ ok: false })
  updateOne.mockRejectedValue(new Error('down'))
  expect(await setMyPickAction('interests', 'music', false)).toEqual({ ok: false })
  findOne.mockRejectedValue(new Error('down'))
  expect(await getMyPicksAction()).toBeNull()
})
