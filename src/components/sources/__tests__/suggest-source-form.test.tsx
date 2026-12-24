import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { SuggestSourceForm } from '../suggest-source-form';

const { mockSuggest, auth } = vi.hoisted(() => ({
  mockSuggest: vi.fn(),
  auth: { user: { id: 'user-1' } as { id: string } | null, loading: false },
}));

vi.mock('@/lib/sources/actions', () => ({ suggestSource: mockSuggest }));
vi.mock('@workos-inc/authkit-nextjs/components', () => ({ useAuth: () => auth }));

function fillAndSend() {
  fireEvent.change(screen.getByLabelText('Name of the source'), { target: { value: 'Harare Post' } });
  fireEvent.change(screen.getByLabelText('Website'), { target: { value: 'hararepost.co.zw' } });
  fireEvent.change(screen.getByLabelText('Country it is based in'), { target: { value: 'ZW' } });
  fireEvent.submit(screen.getByRole('button', { name: 'Send suggestion' }).closest('form')!);
}

beforeEach(() => {
  vi.clearAllMocks();
  auth.user = { id: 'user-1' };
});

describe('SuggestSourceForm', () => {
  it('asks a signed-out reader to sign in, and brings them back here', () => {
    auth.user = null;
    render(<SuggestSourceForm />);
    expect(screen.getByRole('link', { name: /sign in/i })).toHaveAttribute(
      'href',
      '/sign-in?returnTo=/sources/suggest',
    );
    expect(screen.queryByLabelText('Website')).not.toBeInTheDocument();
  });

  it('sends a website written without https:// and thanks the reader', async () => {
    mockSuggest.mockResolvedValue({ ok: true, alreadySuggested: false });
    render(<SuggestSourceForm />);
    expect(screen.getByLabelText('Website')).not.toHaveAttribute('type', 'url');
    fillAndSend();
    expect(await screen.findByText(/We will review Harare Post/)).toBeInTheDocument();
    expect(mockSuggest).toHaveBeenCalledWith({
      name: 'Harare Post',
      url: 'hararepost.co.zw',
      countryCode: 'ZW',
      feedUrl: undefined,
      note: undefined,
    });
  });

  it('says so when someone else has already suggested it', async () => {
    mockSuggest.mockResolvedValue({ ok: true, alreadySuggested: true });
    render(<SuggestSourceForm />);
    fillAndSend();
    expect(await screen.findByText(/already waiting for review/)).toBeInTheDocument();
  });

  it('shows the reason for a refusal and keeps what was typed', async () => {
    mockSuggest.mockResolvedValue({ ok: false, error: 'We already carry this source.' });
    render(<SuggestSourceForm />);
    fillAndSend();
    expect(await screen.findByRole('alert')).toHaveTextContent('We already carry this source.');
    expect(screen.getByLabelText('Name of the source')).toHaveValue('Harare Post');
  });

  it('does not crash when the connection drops', async () => {
    mockSuggest.mockRejectedValue(new Error('network'));
    render(<SuggestSourceForm />);
    fillAndSend();
    expect(await screen.findByRole('alert')).toHaveTextContent(/offline/);
  });
});
