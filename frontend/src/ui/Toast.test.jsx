import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider, useToast } from '.';

function Trigger({ tone }) {
  const toast = useToast();
  return <button type="button" onClick={() => toast({ title: `A ${tone} message`, tone })}>show {tone}</button>;
}

function show(tone) {
  render(<ToastProvider><Trigger tone={tone} /></ToastProvider>);
  fireEvent.click(screen.getByRole('button', { name: `show ${tone}` }));
}

describe('toasts', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it.each(['success', 'info'])('a %s toast hides itself after a few seconds', (tone) => {
    show(tone);
    expect(screen.getByText(`A ${tone} message`)).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(5100); });
    expect(screen.queryByText(`A ${tone} message`)).not.toBeInTheDocument();
  });

  it.each(['error', 'warning'])('an %s toast stays until it is dismissed', (tone) => {
    show(tone);
    act(() => { vi.advanceTimersByTime(60_000); });
    const message = screen.getByText(`A ${tone} message`);
    expect(message.closest('[role="alert"]')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }));
    expect(screen.queryByText(`A ${tone} message`)).not.toBeInTheDocument();
  });
});
