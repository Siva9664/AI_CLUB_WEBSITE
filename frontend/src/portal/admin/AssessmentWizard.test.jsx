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
const pooled = async () => fireEvent.click(await screen.findByRole('radio', { name: /One pool from all banks/ }));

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

  it('calculates the closing time from the opening time and duration until it is set by hand', async () => {
    setup();
    fireEvent.change(await screen.findByLabelText(/^Duration/), { target: { value: '30' } });
    fireEvent.change(screen.getByLabelText(/^Opens at/), { target: { value: '2030-01-01T09:00' } });
    const closes = screen.getByLabelText(/^Closes at/);
    expect(closes).toHaveValue('2030-01-01T09:30');
    expect(screen.getByText(/Calculated automatically: opening time \+ 30 minutes/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Duration/), { target: { value: '45' } });
    expect(closes).toHaveValue('2030-01-01T09:45');
    fireEvent.change(screen.getByLabelText(/^Opens at/), { target: { value: '2030-01-02T14:00' } });
    expect(closes).toHaveValue('2030-01-02T14:45');

    // A later window set by hand is kept, and can be switched back to the calculated time.
    fireEvent.change(closes, { target: { value: '2030-01-02T17:00' } });
    fireEvent.change(screen.getByLabelText(/^Duration/), { target: { value: '60' } });
    expect(closes).toHaveValue('2030-01-02T17:00');
    fireEvent.click(screen.getByRole('button', { name: 'Use opening time + duration' }));
    expect(closes).toHaveValue('2030-01-02T15:00');
  });

  it('requires a bank, shows the available counts and checks every difficulty count against them', async () => {
    setup();
    await completeBasics();
    await pooled();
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

  it('takes per-question marks only from the assessment, never from the question bank', async () => {
    setup({
      '/api/v1/admin/question-banks/b1/questions': {
        items: [{ id: 'q1', prompt: 'What is AI?', difficulty: 'easy', type: 'mcq_single', status: 'approved', default_marks: 5 }],
        total: 1, page: 1, page_size: 25,
      },
    });
    await completeBasics();
    await pooled();
    fireEvent.click(screen.getByRole('checkbox', { name: /Python basics/ }));
    next();
    fireEvent.click(await screen.findByRole('radio', { name: /^Easy only/ }));
    fireEvent.change(screen.getByLabelText(/^Easy questions/), { target: { value: '1' } });
    next();
    fireEvent.click(await screen.findByRole('radio', { name: /Per question/ }));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Choose: What is AI?' }));
    // The bank's old default is not copied in: the mark is entered here, once.
    const mark = screen.getByLabelText('Marks for What is AI?');
    expect(mark).toHaveValue('');
    next();
    expect(await screen.findByText(/Enter marks above 0 for every chosen question/)).toBeInTheDocument();
    fireEvent.change(mark, { target: { value: '4' } });
    expect(screen.getByText(/^Maximum marks:/)).toHaveTextContent('Maximum marks: 4');
  });

  it('offers all eight difficulty modes and switches the count fields', async () => {
    setup();
    await completeBasics();
    await pooled();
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
    await pooled();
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
    await pooled();
    fireEvent.click(await screen.findByRole('checkbox', { name: /Python basics/ })); next();
    fireEvent.change(await screen.findByLabelText(/^Easy questions/), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText(/^Medium questions/), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText(/^Hard questions/), { target: { value: '1' } });
    next(); next(); next(); next();
    expect(await screen.findByText('Not enough approved easy questions: requested 2, available 1.')).toBeInTheDocument();
    next();
    expect(await screen.findByRole('button', { name: 'Schedule' })).toBeDisabled();
  });

  describe('questions per bank', () => {
    const TWO = {
      items: [
        { id: 'py', title: 'Python Programming', approved_by_difficulty: { easy: 15, medium: 10, hard: 10 } },
        { id: 'db', title: 'Database Management', approved_by_difficulty: { easy: 8, medium: 6, hard: 6 } },
        { id: 'ml', title: 'Machine Learning', approved_by_difficulty: { easy: 2, medium: 0, hard: 0 } },
      ],
      total: 3, page: 1, page_size: 100,
    };
    const fill = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

    it('adds banks once each, counts per bank and difficulty, and sends exactly 20 + 10', async () => {
      const { calls } = setup({
        '/api/v1/admin/question-banks': TWO,
        'POST /api/v1/admin/assessments': () => jsonResponse({ id: 'a2', status: 'draft', marks_visible: false }, 201),
        'POST /api/v1/admin/assessments/a2/pool-check': {
          ...CHECK, requested: { easy: 15, medium: 8, hard: 7 }, questions_per_attempt: 30, max_marks: 52, shared_questions: 2,
          banks: [
            { bank_id: 'py', title: 'Python Programming', requested: { easy: 10, medium: 5, hard: 5 }, available: { easy: 15, medium: 10, hard: 10, total: 35 } },
            { bank_id: 'db', title: 'Database Management', requested: { easy: 5, medium: 3, hard: 2 }, available: { easy: 8, medium: 6, hard: 6, total: 20 } },
          ],
        },
        '/api/v1/admin/assessments/a2/preview': { mode: 'sample_draw', questions: [] },
        '/api/v1/admin/assessments/a2/eligible-students': { items: [], total: 4, issues: [] },
      });
      await completeBasics();
      expect(await screen.findByRole('radio', { name: /Set questions per bank/ })).toBeChecked();
      next();
      expect(await screen.findByText('Add at least one question bank.')).toBeInTheDocument();

      fireEvent.change(screen.getByLabelText('Search question banks'), { target: { value: 'python' } });
      const picker = screen.getByLabelText('Question bank');
      expect(within(picker).getAllByRole('option').map((option) => option.textContent)).toEqual(['Python Programming (35 approved)']);
      fireEvent.click(screen.getByRole('button', { name: 'Add question bank' }));
      fireEvent.change(screen.getByLabelText('Question bank'), { target: { value: 'db' } });
      fireEvent.click(screen.getByRole('button', { name: 'Add question bank' }));
      // A bank that is already added is no longer offered.
      expect(within(screen.getByLabelText('Question bank')).getAllByRole('option').map((option) => option.textContent)).toEqual(['Machine Learning (2 approved)']);

      fill(/^Easy from Python Programming/, '16');
      next();
      expect(await screen.findByText('Only 15 approved easy questions.')).toBeInTheDocument();
      fill(/^Easy from Python Programming/, '10'); fill(/^Medium from Python Programming/, '5'); fill(/^Hard from Python Programming/, '5');
      fill(/^Easy from Database Management/, '5'); fill(/^Medium from Database Management/, '3'); fill(/^Hard from Database Management/, '2');
      const summary = screen.getByRole('table', { name: /from each bank/ });
      expect(within(summary).getAllByRole('row').map((row) => row.textContent)).toEqual([
        'Question bankEasyMediumHardTotal', 'Python Programming105520', 'Database Management53210', 'Total158730',
      ]);
      expect(screen.getByText(/Each student receives exactly/)).toHaveTextContent('exactly 30 questions from 2 banks');

      next();
      expect(await screen.findByText(/set for each bank on the Question banks step/)).toBeInTheDocument();
      next();
      fireEvent.click((await screen.findAllByRole('radio', { name: /By difficulty/ }))[0]);
      expect(screen.getByText(/^Maximum marks:/)).toHaveTextContent('Maximum marks: 52');
      next(); next(); next();
      expect(await screen.findByRole('region', { name: 'Requested and available questions per bank' })).toHaveTextContent('Python Programming10 easy, 5 medium, 5 hard');
      expect(screen.getByText(/2 questions appear in more than one selected bank/)).toHaveTextContent('every bank still gets its full count');
      const create = calls.find((call) => call.method === 'POST' && call.path === '/api/v1/admin/assessments');
      expect(create.body).toMatchObject({
        bank_allocation: 'per_bank', bank_ids: ['py', 'db'], total_count: 30,
        banks: [
          { bank_id: 'py', difficulty_mode: 'per_difficulty', counts: { easy: 10, medium: 5, hard: 5 } },
          { bank_id: 'db', difficulty_mode: 'per_difficulty', counts: { easy: 5, medium: 3, hard: 2 } },
        ],
        marks: { scheme: 'per_difficulty', easy: '1', medium: '2', hard: '3' },
      });
    });

    it('switches a bank to any difficulty and removes banks', async () => {
      setup({ '/api/v1/admin/question-banks': TWO });
      await completeBasics();
      fireEvent.click(await screen.findByRole('button', { name: 'Add question bank' }));
      fireEvent.click(screen.getByRole('button', { name: 'Add question bank' }));
      fireEvent.change(screen.getByLabelText('Difficulty for Python Programming'), { target: { value: 'any' } });
      fill(/^Questions from Python Programming/, '4');
      expect(screen.queryByLabelText(/^Easy from Python Programming/)).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Remove Database Management' }));
      expect(screen.queryByRole('listitem', { name: 'Question bank Database Management' })).not.toBeInTheDocument();
      expect(screen.getByText(/Each student receives exactly/)).toHaveTextContent('exactly 4 questions from 1 bank');
    });
  });
});
