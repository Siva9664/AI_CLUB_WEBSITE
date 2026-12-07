import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { Modal } from './Modal';

function Host() {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" onClick={() => setOpen(true)}>Create post</button>
    <Modal open={open} title="Start a conversation" onClose={() => setOpen(false)}>
      <label>Title<input autoFocus /></label>
    </Modal>
  </>;
}

describe('focus trap', () => {
  it('returns focus to the opener even when a field inside the dialog uses autoFocus', async () => {
    render(<Host />);
    const opener = screen.getByRole('button', { name: 'Create post' });
    opener.focus();
    fireEvent.click(opener);
    await screen.findByRole('dialog');
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(opener);
  });
});
