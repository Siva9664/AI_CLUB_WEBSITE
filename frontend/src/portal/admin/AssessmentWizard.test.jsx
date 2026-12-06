import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ADMIN, authValue, jsonResponse, mockFetch, renderWithProviders } from '../../test/utils';
import AssessmentWizard from './AssessmentWizard';
import { DIFFICULTY_MODES } from './assessment-config';

const auth = authValue({ session: ADMIN });
const CSRF = { '/api/v1/auth/csrf': { csrfToken: 'csrf-abcdefghijklmnopqrstuvwxyz012345' } };
const BANKS = { items: [{ id: 'b1', title: 'Python basics', approved_by_difficulty: { easy: 5, medium: 3, hard: 2 } }], total: 1, page: 1, page_size: 100 };
const CHECK = { ok: true, issues: [], available: { easy: 5, medium: 3, hard: 2, total: 10 }, requested: { easy: 2, medium: 2, hard: 1 }, questions_per_attempt: 5, max_marks: 5, eligible_students: 4 };

function setup(extra = {}) {
  const handle = mockFetch({
    ...CSRF, '/api/v1/admin/question-banks': BANKS, '/api/v1/admin/students/facets': { department: [], academic_year: [], batch: [], section: [], group: [] },
    '/api/v1/admin/student-groups': { items: [], total: 0 }, ...extra,
  });
  renderWithProviders(<AssessmentWizard />, { path: '/admin/assessments/new', routePath: '/admin/assessments/new', auth });
  return handle;
}

const next = () => fireEvent.click(screen.getByRole('button', { name: 'Next' }));

async function completeBasics() {
  fireEvent.change(await screen.findByLabelText(/^Title/), { target: { value: 'Midterm' } });
  fireEvent.change(screen.getByLabelText(/^Opens at/), { target: { value: '2030-01-01T09:00' } });
  fireEvent.change(screen.getByLabelText(/^Closes at/), { target: { value: '2030-01-01T12:00' } });
  next();
}

describe('assessment wizard', () => {
  it('validates the basics before moving on', async () => {
    setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Enter a title.')).toBeInTheDocument();
    expect(screen.getByText('Set the opening time.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'New assessment' })).toBeInTheDocument();
  });

  it('requires a bank, shows the available counts and checks every difficulty count against them', async () => {
    setup();
    await completeBasics();
    next();
    expect(await screen.findByText('Choose at least one question bank.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: /Python basics/ }));
    expect(screen.getByText((_, node) => node?.tagName === 'P' && /Available in the chosen banks: 5 easy, 3 medium, 2 hard \(10 total/.test(node.textContent))).toBeInTheDocument();
    next();
    expect(await screen.findAllByRole('radio')).toHaveLength(DIFFICULTY_MODES.length);
    fireEvent.change(screen.getByLabelText(/^Easy questions/), { target: { value: '9' } });
    fireEvent.change(screen.getByLabelText(/^Medium questions/), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText(/^Hard questions/), { target: { value: '1' } });
    next();
    expect(await screen.findByText('Only 5 approved easy questions are available.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Easy questions/), { target: { value: '2' } });
    expect(screen.getByText(/receives exactly/)).toHaveTextContent('exactly 5 questions (2 easy + 2 medium + 1 hard)');
  });

  it('offers all eight difficulty modes and switches the count fields', async () => {
    setup();
    await completeBasics();
    fireEvent.click(await screen.findByRole('checkbox', { name: /Python basics/ }));
    next();
    const group = await screen.findByRole('group', { name: 'How should difficulty be chosen?' });
    expect(within(group).getAllByRole('radio')).toHaveLength(8);
    fireEvent.click(within(group).getByRole('radio', { name: /Any difficulty/ }));
    expect(screen.getByLabelText(/^Questions per student/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Easy questions/)).not.toBeInTheDocument();
    fireEvent.click(within(group).getByRole('radio', { name: /Medium and hard/ }));
    expect(screen.queryByLabelText(/^Easy questions/)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^Medium questions/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Hard questions/)).toBeInTheDocument();
  });

  it('saves the draft, runs the pool check and shows the preview with the publish confirmation', async () => {
    const { calls } = setup({
      'POST /api/v1/admin/assessments': () => jsonResponse({ id: 'a1', status: 'draft', marks_visible: false }, 201),
      'POST /api/v1/admin/assessments/a1/pool-check': CHECK,
      '/api/v1/admin/assessments/a1/preview': { mode: 'sample_draw', questions: [{ question_id: 'q1', type: 'mcq_single', difficulty: 'easy', prompt: 'What is 1+1?', options: [{ id: 'o1', text: '2' }], correct_option_ids: ['o1'], marks: '1', negative_marks: '0' }], note: 'Each student receives an independent draw like this one.' },
      '/api/v1/admin/assessments/a1/eligible-students': { items: [], total: 4, issues: [] },
      'PATCH /api/v1/admin/assessments/a1': { id: 'a1', status: 'draft', marks_visible: false },
      'POST /api/v1/admin/assessments/a1/publish': { id: 'a1', publication: { eligible_students: 4 } },
    });
    await completeBasics();
    fireEvent.click(await screen.findByRole('checkbox', { name: /Python basics/ })); next();
    fireEvent.change(await screen.findByLabelText(/^Easy questions/), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText(/^Medium questions/), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText(/^Hard questions/), { target: { value: '1' } });
    next(); next(); next(); next();
    expect(await screen.findByText('Ready to publish')).toBeInTheDocument();
    expect(screen.getByText('What is 1+1?')).toBeInTheDocument();
    const create = calls.find((call) => call.method === 'POST' && call.path === '/api/v1/admin/assessments');
    expect(create.body).toMatchObject({ title: 'Midterm', difficulty_mode: 'per_difficulty', counts: { easy: 2, medium: 2, hard: 1 }, total_count: 5, bank_ids: ['b1'], eligibility: { all_students: true } });
    next();
    fireEvent.click(await screen.findByRole('button', { name: 'Schedule' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Schedule' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.path === '/api/v1/admin/assessments/a1/publish')).toBe(true));
  });

  it('blocks publishing while the pool check reports problems', async () => {
    setup({
      'POST /api/v1/admin/assessments': () => jsonResponse({ id: 'a1', status: 'draft' }, 201),
      'POST /api/v1/admin/assessments/a1/pool-check': { ...CHECK, ok: false, issues: ['Not enough approved easy questions: requested 2, available 1.'] },
      '/api/v1/admin/assessments/a1/preview': { mode: 'invalid', questions: [] },
      '/api/v1/admin/assessments/a1/eligible-students': { items: [], total: 0, issues: [] },
    });
    await completeBasics();
    fireEvent.click(await screen.findByRole('checkbox', { name: /Python basics/ })); next();
    fireEvent.change(await screen.findByLabelText(/^Easy questions/), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText(/^Medium questions/), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText(/^Hard questions/), { target: { value: '1' } });
    next(); next(); next(); next();
    expect(await screen.findByText('Not enough approved easy questions: requested 2, available 1.')).toBeInTheDocument();
    next();
    expect(await screen.findByRole('button', { name: 'Schedule' })).toBeDisabled();
  });
});
