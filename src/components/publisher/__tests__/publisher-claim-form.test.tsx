import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const { mockAuth, mockSubmit } = vi.hoisted(() => ({ mockAuth: vi.fn(), mockSubmit: vi.fn() }));
vi.mock('@workos-inc/authkit-nextjs/components', () => ({ useAuth: mockAuth }));
vi.mock('@/lib/publisher/actions', () => ({ submitPublisherClaim: mockSubmit }));
vi.mock('@/components/ui/intent-link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));

import { PublisherClaimForm } from '../publisher-claim-form';

const OUTLET = { id: 'org-1', name: 'Harare Post' };

beforeEach(() => {
  mockAuth.mockReturnValue({ user: { id: 'u' }, loading: false });
  mockSubmit.mockReset().mockResolvedValue({ ok: true });
});

describe('PublisherClaimForm', () => {
  it('claims the outlet in the link, without asking for its name', async () => {
    render(<PublisherClaimForm outlet={OUTLET} />);
    expect(screen.queryByLabelText(/Publication name/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Submit claim' }));
    await waitFor(() => expect(mockSubmit).toHaveBeenCalled());
    expect(mockSubmit.mock.calls[0][0]).toMatchObject({ mediaOrganizationId: 'org-1', proposedOrgName: undefined });
  });

  it('asks for the name when no outlet was given', () => {
    render(<PublisherClaimForm />);
    expect(screen.getByLabelText(/Publication name/)).toBeTruthy();
  });

  it('comes back to the same outlet after signing in', () => {
    mockAuth.mockReturnValue({ user: null, loading: false });
    render(<PublisherClaimForm outlet={OUTLET} />);
    const href = screen.getByRole('link').getAttribute('href')!;
    expect(new URL(href, 'https://x').searchParams.get('returnTo')).toBe('/publishers/claim?outlet=org-1');
  });
});
