import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { SourceSuggestionsReview } from '../source-suggestions-review';

const { mockApprove, mockReject } = vi.hoisted(() => ({ mockApprove: vi.fn(), mockReject: vi.fn() }));

vi.mock('@/lib/admin/gateway', () => ({
  approveSourceSuggestion: mockApprove,
  rejectSourceSuggestion: mockReject,
}));

const SUGGESTIONS = [
  {
    id: 'reader-hararepost.co.zw',
    name: 'Harare Post',
    url: 'https://hararepost.co.zw/',
    countryCode: 'ZW',
    feedUrl: null,
    note: 'Covers the high-density suburbs.',
    readers: 3,
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  mockApprove.mockResolvedValue({ ok: true, status: 200 });
  mockReject.mockResolvedValue({ ok: true, status: 200 });
});

describe('SourceSuggestionsReview', () => {
  it('shows what staff need to decide', () => {
    render(<SourceSuggestionsReview initialSuggestions={SUGGESTIONS} />);
    expect(screen.getByText('Zimbabwe · 3 readers')).toBeInTheDocument();
    expect(screen.getByText('Covers the high-density suburbs.')).toBeInTheDocument();
  });

  it('never links to a URL that is not http(s)', () => {
    render(
      <SourceSuggestionsReview initialSuggestions={[{ ...SUGGESTIONS[0], url: 'javascript:alert(1)' }]} />,
    );
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('approves without a feed link and clears the row', async () => {
    render(<SourceSuggestionsReview initialSuggestions={SUGGESTIONS} />);
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Harare Post is added');
    expect(mockApprove).toHaveBeenCalledWith('reader-hararepost.co.zw', undefined);
    expect(screen.queryByRole('heading', { name: 'Harare Post' })).not.toBeInTheDocument();
  });

  it('keeps the row when no feed was found, so staff can paste one', async () => {
    mockApprove.mockResolvedValueOnce({ ok: false, status: 422, error: 'No working feed was found.' });
    render(<SourceSuggestionsReview initialSuggestions={SUGGESTIONS} />);
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No working feed was found.');
    fireEvent.change(screen.getByLabelText('Feed link for Harare Post'), {
      target: { value: 'https://hararepost.co.zw/rss' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() =>
      expect(mockApprove).toHaveBeenLastCalledWith('reader-hararepost.co.zw', 'https://hararepost.co.zw/rss'),
    );
  });

  it('needs a reason before rejecting', async () => {
    render(<SourceSuggestionsReview initialSuggestions={SUGGESTIONS} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    expect(screen.getByRole('button', { name: 'Confirm rejection' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Reason for rejecting Harare Post'), {
      target: { value: 'Not a newsroom.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm rejection' }));
    expect(await screen.findByRole('status')).toHaveTextContent('was not added');
    expect(mockReject).toHaveBeenCalledWith('reader-hararepost.co.zw', 'Not a newsroom.');
  });
});
