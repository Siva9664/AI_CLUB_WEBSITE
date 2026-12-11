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

    const chooseBank = async (row, search, name) => {
      const box = screen.getByRole('combobox', { name: `Question bank ${row}` });
      fireEvent.focus(box);
      fireEvent.change(box, { target: { value: search } });
      fireEvent.mouseDown(await screen.findByRole('option', { name: new RegExp(name) }));
    };
    const summaryValue = (label) => within(screen.getByRole('status', { name: 'Assessment summary' })).getByText(label).nextSibling.textContent;

    it('builds 20 + 10 questions from two banks with searchable dropdowns, marks and a live summary, and saves it', async () => {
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
      // The per-bank table, the marks and the summary are on step 2; there is no separate difficulty step.
      expect(await screen.findByRole('radio', { name: /Set questions per bank/ })).toBeChecked();
      expect(screen.getByText(/Step 2 of 7: Question banks and marks/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Difficulty and counts/ })).not.toBeInTheDocument();
      next();
      expect(await screen.findByText('Add at least one question bank.')).toBeInTheDocument();

      // Searchable dropdown: typing filters the real bank records.
      const first = screen.getByRole('combobox', { name: 'Question bank 1' });
      fireEvent.focus(first);
      fireEvent.change(first, { target: { value: 'data' } });
      expect(within(screen.getByRole('listbox')).getAllByRole('option').map((option) => option.textContent)).toEqual(['Database Management20 approved · Easy 8 · Medium 6 · Hard 6']);
      fireEvent.change(first, { target: { value: 'python' } });
      fireEvent.mouseDown(screen.getByRole('option', { name: /Python Programming/ }));
      expect(first).toHaveValue('Python Programming');
      expect(screen.getByLabelText(/^Easy from Python Programming/)).toHaveAccessibleDescription('of 15');

      fireEvent.click(screen.getByRole('button', { name: 'Add question bank' }));
      // A bank already in the list is not offered again.
      const second = screen.getByRole('combobox', { name: 'Question bank 2' });
      fireEvent.focus(second);
      expect(within(screen.getByRole('listbox')).getAllByRole('option').map((option) => option.textContent.split(/\d/)[0])).toEqual(['Database Management', 'Machine Learning']);
      fireEvent.mouseDown(screen.getByRole('option', { name: /Database Management/ }));
      expect(screen.getByRole('button', { name: 'Add question bank' })).toBeEnabled();

      fill(/^Easy from Python Programming/, '16');
      next();
      expect(await screen.findByText('Only 15 approved easy questions.')).toBeInTheDocument();
      fill(/^Easy from Python Programming/, '10'); fill(/^Medium from Python Programming/, '5'); fill(/^Hard from Python Programming/, '5');
      fill(/^Easy from Database Management/, '5'); fill(/^Medium from Database Management/, '3');
      expect(summaryValue('Total questions')).toBe('28');
      fill(/^Hard from Database Management/, '2');

      // Totals per bank and overall, updated as the counts change.
      const table = screen.getByRole('table', { name: /from each bank/ });
      const rows = within(table).getAllByRole('row');
      expect(within(rows[1]).getByText('20')).toBeInTheDocument();
      expect(within(rows[2]).getByText('10')).toBeInTheDocument();
      expect(rows[3].textContent.replace(/[A-Za-z]+/g, ' ').trim().split(/\s+/)).toEqual(['15', '8', '7', '30']);
      // Marks by difficulty and the live summary: 2 banks, 30 questions, 52 marks, 15/8/7.
      expect(screen.getByLabelText('Marking')).toHaveValue('per_difficulty');
      expect([screen.getByLabelText('Marks for easy'), screen.getByLabelText('Marks for medium'), screen.getByLabelText('Marks for hard')].map((input) => input.value)).toEqual(['1', '2', '3']);
      expect(['Question banks', 'Total questions', 'Total marks', 'Easy', 'Medium', 'Hard'].map(summaryValue)).toEqual(['2', '30', '52', '15', '8', '7']);
      fill('Marks for hard', '4');
      expect(summaryValue('Total marks')).toBe('59');
      fill('Marks for hard', '3');
      expect(summaryValue('Total marks')).toBe('52');

      next();
      expect(await screen.findByText(/set on the Question banks and marks step/)).toHaveTextContent('Easy 1, medium 2, hard 3 marks per question');
      expect(screen.getByText(/^Maximum marks:/)).toHaveTextContent('Maximum marks: 52');
      next(); next(); next();
      expect(await screen.findByRole('region', { name: 'Requested and available questions per bank' })).toHaveTextContent('Python Programming10 easy, 5 medium, 5 hard');
      expect(screen.getByText(/2 questions appear in more than one selected bank/)).toHaveTextContent('every bank still gets its full count');
      const create = calls.find((call) => call.method === 'POST' && call.path === '/api/v1/admin/assessments');
      expect(create.body).toMatchObject({
        bank_allocation: 'per_bank', bank_ids: ['py', 'db'], total_count: 30, counts: { easy: 15, medium: 8, hard: 7 },
        banks: [
          { bank_id: 'py', difficulty_mode: 'per_difficulty', counts: { easy: 10, medium: 5, hard: 5 } },
          { bank_id: 'db', difficulty_mode: 'per_difficulty', counts: { easy: 5, medium: 3, hard: 2 } },
        ],
        marks: { scheme: 'per_difficulty', easy: '1', medium: '2', hard: '3' },
      });
    });

    it('supports three banks, any difficulty for a bank, and removing banks', async () => {
      setup({ '/api/v1/admin/question-banks': TWO });
      await completeBasics();
      await chooseBank(1, 'py', 'Python Programming');
      fireEvent.click(screen.getByRole('button', { name: 'Add question bank' }));
      // A second empty row cannot be added before the first one has a bank.
      expect(screen.getByRole('button', { name: 'Add question bank' })).toBeDisabled();
      await chooseBank(2, 'data', 'Database Management');
      fireEvent.click(screen.getByRole('button', { name: 'Add question bank' }));
      await chooseBank(3, 'machine', 'Machine Learning');
      expect(screen.getByRole('button', { name: 'Add question bank' })).toBeDisabled();
      expect(screen.getByText('Every question bank is already in the list.')).toBeInTheDocument();
      fill(/^Easy from Python Programming/, '2');
      fill(/^Easy from Machine Learning/, '1');
      fireEvent.change(screen.getByLabelText('Difficulty for Database Management'), { target: { value: 'any' } });
      fill(/^Questions from Database Management/, '4');
      expect(screen.queryByLabelText(/^Easy from Database Management/)).not.toBeInTheDocument();
      expect(summaryValue('Question banks')).toBe('3');
      expect(summaryValue('Total questions')).toBe('7');
      // Unequal marks with an any-difficulty bank: the maximum depends on the draw.
      expect(summaryValue('Total marks')).toBe('—');
      fireEvent.change(screen.getByLabelText('Marking'), { target: { value: 'equal' } });
      fill('Marks per question', '2');
      expect(summaryValue('Total marks')).toBe('14');
      fireEvent.click(screen.getByRole('button', { name: 'Remove question bank 2 (Database Management)' }));
      expect(screen.queryByRole('row', { name: /Database Management/ })).not.toBeInTheDocument();
      expect(summaryValue('Question banks')).toBe('2');
      expect(summaryValue('Total questions')).toBe('3');
    });

    it('restores a saved per-bank assessment for editing', async () => {
      mockFetch({
        ...CSRF, '/api/v1/admin/question-banks': TWO, '/api/v1/admin/students/facets': { department: [], academic_year: [], batch: [], section: [], group: [] },
        '/api/v1/admin/student-groups': { items: [], total: 0 },
        '/api/v1/admin/assessments/a9': {
          id: 'a9', status: 'draft', engine: 'v2', marks_visible: false,
          config: {
            title: 'Saved', opens_at: '2030-01-01T03:30:00Z', closes_at: '2030-01-01T04:15:00Z', duration_minutes: 45, bank_allocation: 'per_bank', bank_ids: ['py', 'db'],
            banks: [
              { bank_id: 'py', difficulty_mode: 'per_difficulty', counts: { easy: 10, medium: 5, hard: 5 }, total_count: 20 },
              { bank_id: 'db', difficulty_mode: 'per_difficulty', counts: { easy: 5, medium: 3, hard: 2 }, total_count: 10 },
            ],
            counts: { easy: 15, medium: 8, hard: 7 }, difficulty_mode: 'per_difficulty', marks: { scheme: 'per_difficulty', easy: 1, medium: 2, hard: 3 },
            eligibility: { all_students: true },
          },
        },
      });
      renderWithProviders(<AssessmentWizard />, { path: '/admin/assessments/a9/edit', routePath: '/admin/assessments/:assessmentId/edit', auth });
      fireEvent.click(await screen.findByRole('button', { name: /Question banks and marks/ }));
      expect(await screen.findByRole('combobox', { name: 'Question bank 1' })).toHaveValue('Python Programming');
      expect(screen.getByRole('combobox', { name: 'Question bank 2' })).toHaveValue('Database Management');
      expect(screen.getByLabelText(/^Hard from Database Management/)).toHaveValue('2');
      expect(['Question banks', 'Total questions', 'Total marks', 'Easy', 'Medium', 'Hard'].map(summaryValue)).toEqual(['2', '30', '52', '15', '8', '7']);
    });
  });
});
