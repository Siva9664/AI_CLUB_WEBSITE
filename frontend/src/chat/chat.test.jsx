import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { mockFetch, renderWithProviders } from '../test/utils';
import { buildHistory, chatAllowedOn, chatErrorMessage } from './chat-client';
import ChatWidget from './ChatWidget';

const CSRF = { '/api/v1/auth/csrf': { csrfToken: 'csrf-abcdefghijklmnopqrstuvwxyz012345' } };

async function ask(question) {
  fireEvent.change(screen.getByLabelText('Your question'), { target: { value: question } });
  fireEvent.click(screen.getByRole('button', { name: 'Send question' }));
}

describe('club assistant', () => {
  it('opens from the launcher, answers with sources and sends only message + history', async () => {
    const { calls } = mockFetch({ ...CSRF, 'POST /api/v1/public/chat': { answer: 'The club runs workshops.', fallback: false, sources: [{ title: 'Gallery', url: '/gallery' }, { title: 'Bad', url: 'javascript:alert(1)' }] } });
    renderWithProviders(<ChatWidget />);
    fireEvent.click(screen.getByRole('button', { name: 'Open club assistant' }));
    const dialog = screen.getByRole('dialog', { name: 'Club assistant' });
    await ask('What does the club do?');
    expect(await within(dialog).findByText('The club runs workshops.')).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Gallery' })).toHaveAttribute('href', '/gallery');
    expect(within(dialog).queryByText('Bad')).not.toBeInTheDocument();
    expect(within(dialog).queryByText('FAQ mode')).not.toBeInTheDocument();
    await ask('And events?');
    await within(dialog).findAllByText('The club runs workshops.');
    const posts = calls.filter((call) => call.method === 'POST');
    expect(posts[0].body).toEqual({ message: 'What does the club do?' });
    expect(posts[1].body).toEqual({ message: 'And events?', history: [{ role: 'user', content: 'What does the club do?' }, { role: 'assistant', content: 'The club runs workshops.' }] });
  });

  it('labels FAQ fallback answers', async () => {
    mockFetch({ ...CSRF, 'POST /api/v1/public/chat': { answer: 'See the Contact Us page.', fallback: true, sources: [] } });
    renderWithProviders(<ChatWidget />);
    fireEvent.click(screen.getByRole('button', { name: 'Open club assistant' }));
    await ask('How do I join?');
    expect(await screen.findByText('FAQ mode')).toBeInTheDocument();
    expect(screen.getByText('See the Contact Us page.')).toBeInTheDocument();
  });

  it('shows a helpful message when the service fails', async () => {
    mockFetch({ ...CSRF, 'POST /api/v1/public/chat': [429, { error: 'Slow down.' }] });
    renderWithProviders(<ChatWidget />);
    fireEvent.click(screen.getByRole('button', { name: 'Open club assistant' }));
    await ask('Hello?');
    expect(await screen.findByText('You are sending messages quickly. Please wait a moment and try again.')).toBeInTheDocument();
  });

  it('history excludes failed turns and is capped', () => {
    const turns = Array.from({ length: 14 }, (_, index) => ({ role: index % 2 ? 'assistant' : 'user', content: `m${index}` }));
    expect(buildHistory([...turns, { role: 'assistant', content: 'oops', error: true }])).toHaveLength(10);
    expect(buildHistory([{ role: 'assistant', content: 'oops', error: true }])).toEqual([]);
    expect(chatErrorMessage({ status: 404 })).toMatch(/Contact Us/);
  });

  it('is hidden on administration pages and the exam screen, shown elsewhere', () => {
    for (const path of ['/admin', '/admin/dashboard', '/admin/students', '/student/attempts/abc', '/student/attempts/abc/']) {
      expect(chatAllowedOn(path)).toBe(false);
    }
    for (const path of ['/', '/news', '/student/dashboard', '/student/attempts/abc/result', '/administrators']) {
      expect(chatAllowedOn(path)).toBe(true);
    }
    renderWithProviders(<ChatWidget />, { path: '/admin/students' });
    expect(screen.queryByRole('button', { name: 'Open club assistant' })).not.toBeInTheDocument();
  });
});
