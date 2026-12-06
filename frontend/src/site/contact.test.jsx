import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { mockFetch, renderWithProviders } from '../test/utils';
import { contactPayload, issuesToErrors, validateContact } from './contact-validation';
import ContactPage from './pages/ContactPage';

const VALID = { name: 'Asha', email: 'asha@example.com', phone: '', subject: 'Workshop', message: 'Is the next workshop open to first years?', website: '' };

describe('contact validation', () => {
  it('accepts a valid enquiry', () => expect(validateContact(VALID)).toEqual({}));

  it('reports every invalid field with a specific message', () => {
    const errors = validateContact({ name: 'A', email: 'not-an-email', phone: 'abc', subject: '', message: 'short' });
    expect(errors).toEqual({
      name: 'Name must be at least 2 characters.',
      email: 'Enter a valid email address, like name@example.com.',
      phone: 'Enter a valid phone number (digits, spaces, dashes and an optional leading +).',
      subject: 'Enter a subject.',
      message: 'Message must be at least 10 characters.',
    });
  });

  it('omits a blank phone and keeps the honeypot in the payload', () => {
    expect(contactPayload({ ...VALID, name: '  Asha ' })).toEqual({ name: 'Asha', email: 'asha@example.com', subject: 'Workshop', message: VALID.message, website: '' });
    expect(contactPayload({ ...VALID, phone: '+91 98765 43210' }).phone).toBe('+91 98765 43210');
  });

  it('maps server validation issues onto fields', () => {
    expect(issuesToErrors([{ location: ['body', 'email'], message: 'Invalid email.' }, { loc: ['body', 'other'], message: 'x' }])).toEqual({ email: 'Invalid email.' });
  });
});

describe('contact form', () => {
  const fill = (values) => {
    for (const [name, value] of Object.entries(values)) {
      const field = document.querySelector(`[name="${name}"]`);
      if (field && name !== 'website') fireEvent.change(field, { target: { value } });
    }
  };

  it('blocks submission and shows field errors when invalid', async () => {
    const { calls } = mockFetch({});
    renderWithProviders(<ContactPage />, { path: '/contact' });
    fireEvent.click(screen.getByRole('button', { name: 'Send enquiry' }));
    expect(await screen.findByText('Please correct the highlighted fields.')).toBeInTheDocument();
    expect(screen.getByText('Enter your name.')).toBeInTheDocument();
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(0);
  });

  it('posts a valid enquiry with CSRF and confirms', async () => {
    const { calls } = mockFetch({ '/api/v1/auth/csrf': { csrfToken: 'csrf-abcdefghijklmnopqrstuvwxyz012345' }, 'POST /api/v1/public/contact': [201, { ok: true }] });
    renderWithProviders(<ContactPage />, { path: '/contact' });
    fill(VALID);
    fireEvent.click(screen.getByRole('button', { name: 'Send enquiry' }));
    expect(await screen.findByText('Thank you — your enquiry has been sent.')).toBeInTheDocument();
    const post = calls.find((call) => call.method === 'POST');
    expect(post.body).toEqual(contactPayload(VALID));
    expect(post.headers['X-CSRF-Token']).toBe('csrf-abcdefghijklmnopqrstuvwxyz012345');
  });

  it('explains rate limiting', async () => {
    mockFetch({ '/api/v1/auth/csrf': { csrfToken: 'csrf-abcdefghijklmnopqrstuvwxyz012345' }, 'POST /api/v1/public/contact': () => new Response(JSON.stringify({ error: 'Too many.' }), { status: 429, headers: { 'Retry-After': '600' } }) });
    renderWithProviders(<ContactPage />, { path: '/contact' });
    fill(VALID);
    fireEvent.click(screen.getByRole('button', { name: 'Send enquiry' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many enquiries have been sent from this connection. Please try again in about 10 minutes.');
  });
});
