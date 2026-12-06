import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ADMIN, authValue, renderWithProviders, STUDENT } from '../test/utils';
import Navbar from './Navbar';

function desktopItems() {
  const nav = screen.getAllByRole('navigation', { name: 'Primary' })[0];
  return within(nav).getAllByRole('link').map((link) => link.textContent);
}

describe('public navbar', () => {
  it('has exactly Home | Gallery | News | Contact Us | Dark/Light | Login', () => {
    renderWithProviders(<Navbar />);
    expect(desktopItems()).toEqual(['Home', 'Gallery', 'News', 'Contact Us']);
    const header = screen.getByRole('banner');
    expect(within(header).getByRole('switch', { name: 'Dark theme' })).toBeInTheDocument();
    expect(within(header).getByRole('link', { name: 'Login' })).toHaveAttribute('href', '/login');
    // The six visible controls: 4 links, the theme switch and Login (plus brand and the mobile menu button).
    const controls = within(header).getAllByRole('link').filter((link) => !link.getAttribute('aria-label') && !/home$/.test(link.textContent)).map((link) => link.textContent);
    expect(controls).toEqual(['Home', 'Gallery', 'News', 'Contact Us', 'Login']);
    expect(within(header).getAllByRole('switch')).toHaveLength(1);
  });

  it('marks the current page', () => {
    renderWithProviders(<Navbar />, { path: '/news' });
    expect(screen.getAllByRole('link', { name: 'News' })[0]).toHaveAttribute('aria-current', 'page');
    expect(screen.getAllByRole('link', { name: 'Home' })[0]).not.toHaveAttribute('aria-current');
  });

  it('shows the workspace menu instead of Login when signed in', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Navbar />, { auth: authValue({ session: STUDENT }) });
    expect(screen.queryByRole('link', { name: 'Login' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /account menu/i }));
    expect(screen.getByRole('link', { name: 'Open workspace' })).toHaveAttribute('href', '/student/dashboard');
    expect(screen.getByRole('link', { name: 'My profile' })).toHaveAttribute('href', '/student/profile');
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
  });

  it('admins get their administration workspace link', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Navbar />, { auth: authValue({ session: ADMIN }) });
    await user.click(screen.getByRole('button', { name: /account menu/i }));
    expect(screen.getByRole('link', { name: 'Open workspace' })).toHaveAttribute('href', '/admin/dashboard');
  });

  it('mobile menu opens an accessible drawer with the same items and closes on Escape', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Navbar />);
    const trigger = screen.getByRole('button', { name: 'Open menu' });
    await user.click(trigger);
    const drawer = screen.getByRole('dialog', { name: 'Menu' });
    expect(within(drawer).getAllByRole('link').map((link) => link.textContent)).toEqual(['Home', 'Gallery', 'News', 'Contact Us', 'Login']);
    expect(within(drawer).getByRole('switch', { name: 'Dark theme' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Menu' })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});
