import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADMIN, authValue, mockFetch, renderWithProviders } from '../../test/utils';
import ResultsDownload from './ResultsDownload';

const auth = authValue({ session: ADMIN });
const PATH = '/api/v1/admin/assessments/a1/results/export';

describe('results download', () => {
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:results');
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => vi.restoreAllMocks());

  it('downloads the summary workbook with no extra columns by default, and adds only the chosen ones', async () => {
    const { calls } = mockFetch({ [PATH]: () => new Response('xlsx', { headers: { 'Content-Disposition': 'attachment; filename="Quiz_Results_2026-12-10.xlsx"' } }) });
    renderWithProviders(<ResultsDownload assessmentId="a1" />, { auth });
    fireEvent.click(screen.getByRole('button', { name: 'Excel' }));
    await waitFor(() => expect(calls.some((call) => call.path === PATH)).toBe(true));
    expect(calls.find((call) => call.path === PATH).url).toBe(`${PATH}?format=xlsx`);

    expect(screen.getAllByRole('checkbox').every((box) => !box.checked)).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Unanswered questions' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Department' }));
    expect(screen.getByText(/Optional columns \(2 added\)/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'CSV' }));
    await waitFor(() => expect(calls.filter((call) => call.path === PATH)).toHaveLength(2));
    expect(calls.filter((call) => call.path === PATH)[1].url).toBe(`${PATH}?format=csv&columns=department%2Cunanswered`);
  });
});
