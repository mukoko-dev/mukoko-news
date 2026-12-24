import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const user = { id: 'user_me', email: 'rudo@example.com', firstName: 'Old', lastName: 'Name' };
vi.mock('@workos-inc/authkit-nextjs/components', () => ({
  useAuth: () => ({ user, loading: false, signOut: vi.fn() }),
}));
vi.mock('@/lib/actions/profile', () => ({
  getMyProfileAction: async () => ({
    personId: 'p1',
    givenName: 'Rudo',
    familyName: null,
    name: 'Rudo',
    preferredUsername: null,
    picture: null,
    interests: [],
  }),
  updateProfileAction: vi.fn(),
}));
vi.mock('@/components/profile/profile-preferences', () => ({ ProfilePreferences: () => null }));
vi.mock('@/components/profile/profile-admin-link', () => ({ ProfileAdminLink: () => null }));
vi.mock('@/components/profile/profile-organizations', () => ({ ProfileOrganizations: () => null }));
vi.mock('@/components/profile/profile-appearance', () => ({ ProfileAppearance: () => null }));
vi.mock('@/components/profile/profile-navigation', () => ({ ProfileNavigation: () => null }));

import ProfilePage from '../page';

describe('ProfilePage', () => {
  it('shows and offers for editing the saved name, not the older one from the session', async () => {
    render(<ProfilePage />);
    expect(await screen.findByRole('heading', { name: 'Rudo' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /edit/i }));
    expect(screen.getByLabelText('First name')).toHaveValue('Rudo');
    expect(screen.getByLabelText('Last name')).toHaveValue('');
  });
});
