import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { AuthContext } from '../../../context/auth-context';
import { ThemeProvider } from '../../../context/ThemeContext';
import { authValue, jsonResponse, LocationProbe, mockFetch, STUDENT } from '../../../test/utils';
import { ToastProvider } from '../../../ui';
import ExamPage from './ExamPage';

const VIEW = {
  attempt: { id: 'a1', assessment_id: 's1', attempt_number: 1, status: 'in_progress', started_at: '2026-03-01T10:00:00Z', deadline: '2026-03-01T10:30:00Z', submitted_at: null, last_seq: 0 },
  assessment: { id: 's1', title: 'Foundations quiz', instructions: '' },
  server_now: '2026-03-01T10:00:00Z',
  questions: [
    { id: 'q1', position: 1, type: 'mcq_single', prompt: 'What does AI stand for?', options: [{ id: 'o1', text: 'Artificial Intelligence' }, { id: 'o2', text: 'Automated Input' }] },
    { id: 'q2', position: 2, type: 'short_answer', prompt: 'Name one AI domain.', options: [] },
  ],
  answers: {},
  answered_count: 0,
};

function setup(extra = {}) {
  const fetch = mockFetch({
    '/api/v1/auth/csrf': { csrfToken: 'csrf-abcdefghijklmnopqrstuvwxyz012345' },
    'GET /api/v1/student/attempts/a1': VIEW,
    'PUT /api/v1/student/attempts/a1/answers/q1': { saved: true, stale: false, seq: 1 },
    'PUT /api/v1/student/attempts/a1/answers/q2': { saved: true, stale: false, seq: 2 },
    'POST /api/v1/student/attempts/a1/events': { recorded: 1 },
    'POST /api/v1/student/attempts/a1/submit': { id: 'a1', status: 'submitted', submitted_at: '2026-03-01T10:05:00Z' },
    ...extra,
  });
  render(<ThemeProvider><AuthContext.Provider value={authValue({ session: STUDENT })}><ToastProvider>
    <MemoryRouter initialEntries={['/student/attempts/a1']}>
      <Routes>
        <Route path="/student/attempts/:attemptId" element={<><ExamPage /><LocationProbe /></>} />
        <Route path="/student/attempts/:attemptId/result" element={<LocationProbe />} />
      </Routes>
    </MemoryRouter>
  </ToastProvider></AuthContext.Provider></ThemeProvider>);
  return fetch;
}

const palette = () => within(screen.getByRole('navigation', { name: 'Question palette' }));

describe('exam screen', () => {
  it('counts down from the server clock even when the device clock is wrong', async () => {
    setup();
    // The device clock (today) is months away from server_now; the timer still shows ~30 minutes.
    const timer = await screen.findByRole('timer', { name: 'Time remaining' });
    expect(timer.textContent).toMatch(/^(30:00|29:5\d)$/);
  });

  it('autosaves answers, tracks the palette, marks for review and clears responses', async () => {
    const { calls } = setup();
    await screen.findByText('What does AI stand for?');
    expect(palette().getByRole('button', { name: 'Question 1, not answered' })).toHaveAttribute('aria-current', 'step');

    fireEvent.click(screen.getByLabelText('Artificial Intelligence'));
    await waitFor(() => expect(calls.some((call) => call.method === 'PUT')).toBe(true));
    const put = calls.find((call) => call.method === 'PUT');
    expect(put.path).toBe('/api/v1/student/attempts/a1/answers/q1');
    expect(put.body).toMatchObject({ response: { option_id: 'o1' }, flagged: false });
    expect(put.body.client_seq).toBeGreaterThan(0);
    expect(palette().getByRole('button', { name: 'Question 1, answered' })).toBeInTheDocument();
    await screen.findByText('All answers saved');

    fireEvent.click(screen.getByRole('button', { name: 'Mark for review' }));
    expect(palette().getByRole('button', { name: 'Question 1, answered, marked for review' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Marked for review' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Clear response' }));
    expect(palette().getByRole('button', { name: 'Question 1, not answered, marked for review' })).toBeInTheDocument();
    await waitFor(() => expect(calls.filter((call) => call.method === 'PUT').at(-1).body).toMatchObject({ response: null, flagged: true }));

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('heading', { name: 'Question 2 of 2' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    fireEvent.click(palette().getByRole('button', { name: /^Question 1,/ }));
    expect(screen.getByRole('heading', { name: 'Question 1 of 2' })).toBeInTheDocument();
  });

  it('warns about leaving the tab, logs it, and never submits automatically', async () => {
    const { calls } = setup();
    await screen.findByText('What does AI stand for?');
    // The listeners are attached in an effect after the question renders; let pending effects run first, or a
    // slow (loaded) machine dispatches the event before anyone listens.
    await act(async () => {});
    const hidden = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    if (hidden) Object.defineProperty(document, 'hidden', hidden); else delete document.hidden;
    expect(await screen.findByText(/You left the assessment tab\. This has been recorded/)).toBeInTheDocument();
    await waitFor(() => expect(calls.some((call) => call.path.endsWith('/events'))).toBe(true));
    const events = calls.find((call) => call.path.endsWith('/events')).body.events.map((event) => event.type);
    expect(events).toEqual(['tab_switch', 'visibility_hidden', 'visibility_visible']);
    expect(calls.some((call) => call.path.endsWith('/submit'))).toBe(false);
  });

  it('confirms before submitting and sends an idempotency key', async () => {
    const { calls } = setup();
    await screen.findByText('What does AI stand for?');
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    const dialog = screen.getByRole('dialog', { name: 'Submit this attempt?' });
    expect(within(dialog).getByText('Not answered').nextSibling).toHaveTextContent('2');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep working' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Submit now' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/student/attempts/a1/result'));
    const submit = calls.find((call) => call.path.endsWith('/submit'));
    expect(submit.headers['Idempotency-Key']).toMatch(/.{8,}/);
  });

  it('retries a submit that met a busy server (503), with the same idempotency key', async () => {
    let tries = 0;
    const { calls } = setup({
      'POST /api/v1/student/attempts/a1/submit': () => (++tries === 1
        ? jsonResponse({ error: 'The server is busy.', code: 'SERVER_BUSY' }, 503, { 'Retry-After': '1' })
        : jsonResponse({ id: 'a1', status: 'submitted', submitted_at: '2026-03-01T10:05:00Z' })),
    });
    await screen.findByText('What does AI stand for?');
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Submit now' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/student/attempts/a1/result'), { timeout: 4000 });
    const submits = calls.filter((call) => call.path.endsWith('/submit'));
    expect(submits).toHaveLength(2);
    expect(submits[1].headers['Idempotency-Key']).toBe(submits[0].headers['Idempotency-Key']);
  });

  it('resumes after a refresh, restoring a newer unsaved local answer', async () => {
    localStorage.setItem('aiclub-exam-draft:a1', JSON.stringify({ q2: { response: { text: 'Computer vision' }, flagged: false, at: Date.now() } }));
    const { calls } = setup();
    await screen.findByText('What does AI stand for?');
    expect(palette().getByRole('button', { name: 'Question 2, answered' })).toBeInTheDocument();
    await waitFor(() => expect(calls.find((call) => call.path.endsWith('/answers/q2'))?.body.response).toEqual({ text: 'Computer vision' }));
  });

  it('shows the submitted state for a finished attempt', async () => {
    setup({ 'GET /api/v1/student/attempts/a1': () => jsonResponse({ ...VIEW, attempt: { ...VIEW.attempt, status: 'submitted', submission_reason: 'expired', submitted_at: '2026-03-01T10:30:00Z' } }) });
    expect(await screen.findByRole('heading', { name: 'Your attempt has been submitted' })).toBeInTheDocument();
    expect(screen.getByText('Submitted automatically when the time ran out')).toBeInTheDocument();
  });
});
