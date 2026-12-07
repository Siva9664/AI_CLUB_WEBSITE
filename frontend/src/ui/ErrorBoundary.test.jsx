import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ErrorBoundary, PageCrash } from './ErrorBoundary';

function Boom({ when = true }) {
  if (when) throw new Error('broken render');
  return <p>fine</p>;
}

describe('ErrorBoundary', () => {
  it('renders the fallback instead of blanking when a child throws', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const onError = vi.fn();
    render(<ErrorBoundary fallback={<PageCrash reload={() => {}} />} onError={onError}><Boom /></ErrorBoundary>);
    expect(screen.getByRole('alert')).toHaveTextContent('This page could not be displayed');
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'broken render' }), expect.anything());
  });

  it('offers a Reload button that reloads the page', () => {
    const reload = vi.fn();
    render(<PageCrash reload={reload} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(reload).toHaveBeenCalledOnce();
  });

  it('recovers when the reset key changes (navigating to another page)', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { rerender } = render(<ErrorBoundary resetKey="/a" fallback={<p>crashed</p>}><Boom /></ErrorBoundary>);
    expect(screen.getByText('crashed')).toBeInTheDocument();
    rerender(<ErrorBoundary resetKey="/b" fallback={<p>crashed</p>}><Boom when={false} /></ErrorBoundary>);
    expect(screen.getByText('fine')).toBeInTheDocument();
  });

  it('a lazy page chunk that fails to load is caught by the route boundary in App', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { lazy, Suspense } = await import('react');
    const Missing = lazy(() => Promise.reject(new Error('Failed to fetch dynamically imported module')));
    render(<ErrorBoundary fallback={<PageCrash reload={() => {}} />}><Suspense fallback={null}><Missing /></Suspense></ErrorBoundary>);
    expect(await screen.findByRole('button', { name: 'Reload' })).toBeInTheDocument();
  });
});
