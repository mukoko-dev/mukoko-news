import { act, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RelatedArticles } from '../related-articles'

const action = vi.hoisted(() => vi.fn())
vi.mock('@/lib/actions/feed', () => ({ getRelatedArticlesAction: action }))
vi.mock('@/components/compact-card', () => ({
  CompactCard: ({ article }: {article: {id: string}}) => <span>{article.id}</span>,
}))
vi.mock('@/components/ui/intent-link', () => ({ default: 'a' }))

let callbacks: IntersectionObserverCallback[]
let disconnects: ReturnType<typeof vi.fn>[]
function visibility(index: number, isIntersecting: boolean) {
  act(() => callbacks[index]([{ isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver))
}

beforeEach(() => {
  callbacks = []
  disconnects = []
  action.mockReset()
  vi.stubGlobal('IntersectionObserver', class {
    observe = vi.fn()
    disconnect = vi.fn()
    constructor(callback: IntersectionObserverCallback) {
      callbacks.push(callback)
      disconnects.push(this.disconnect)
    }
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('related stories visibility', () => {
  it('skips offscreen readers and requests only once as they approach', async () => {
    action.mockResolvedValue([{ id: 'related' }])
    render(<RelatedArticles articleId="seed" category="News" />)
    expect(action).not.toHaveBeenCalled()
    visibility(0, false)
    expect(action).not.toHaveBeenCalled()
    visibility(0, true)
    visibility(0, true)
    expect(action).toHaveBeenCalledExactlyOnceWith('seed', 3)
    expect(disconnects[0]).toHaveBeenCalled()
    expect(await screen.findByText('related')).toBeTruthy()
  })

  it('navigation cancels an old pending response and requires a fresh visibility event', async () => {
    let resolveOld!: (value: unknown) => void
    action.mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve }))
    action.mockResolvedValueOnce([{id: 'new related'}])
    const { rerender } = render(<RelatedArticles articleId="old" />)
    visibility(0, true)
    rerender(<RelatedArticles articleId="new" />)
    await act(async () => resolveOld([{id: 'stale related'}]))
    expect(screen.queryByText('stale related')).toBeNull()
    expect(action).toHaveBeenCalledTimes(1)
    visibility(0, true)
    expect(action).toHaveBeenCalledTimes(1)
    visibility(1, true)
    expect(await screen.findByText('new related')).toBeTruthy()
    expect(action).toHaveBeenNthCalledWith(1, 'old', 3)
    expect(action).toHaveBeenNthCalledWith(2, 'new', 3)
  })

  it('failed or empty responses render no heading, and a new visit can retry', async () => {
    action.mockRejectedValueOnce(new Error('backend unavailable')).mockResolvedValueOnce([]).mockResolvedValueOnce([{id:'recovered'}])
    const first = render(<RelatedArticles articleId="seed" />)
    visibility(0, true)
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('heading')).toBeNull()
    first.unmount()
    const second = render(<RelatedArticles articleId="seed" />)
    visibility(1, true)
    await waitFor(() => expect(action).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole('heading')).toBeNull()
    second.unmount()
    render(<RelatedArticles articleId="seed" />)
    visibility(2, true)
    expect(await screen.findByText('recovered')).toBeTruthy()
  })

  it('keeps recommendations in browsers without IntersectionObserver', async () => {
    vi.stubGlobal('IntersectionObserver', undefined)
    action.mockResolvedValue([{id: 'fallback'}])
    render(<RelatedArticles articleId="seed" />)
    expect(await screen.findByText('fallback')).toBeTruthy()
  })
})
