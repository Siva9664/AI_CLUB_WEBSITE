import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Pencil, Trash2 } from 'lucide-react';
import { RowActions } from './RowActions';

function setup() {
  const onEdit = vi.fn();
  const onArchive = vi.fn();
  const onDelete = vi.fn();
  render(<RowActions subject="Row one" primary={{ label: 'Edit', icon: Pencil, ariaLabel: 'Edit Row one', onClick: onEdit }}
    items={[{ label: 'Archive', onClick: onArchive }, false, { label: 'Delete', icon: Trash2, danger: true, onClick: onDelete }]} />);
  return { onEdit, onArchive, onDelete, trigger: screen.getByRole('button', { name: 'More actions for Row one' }) };
}

describe('RowActions', () => {
  it('shows the primary action and hides the others until the menu opens', () => {
    const { onEdit, trigger } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Row one' }));
    expect(onEdit).toHaveBeenCalledOnce();
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('opens with focus on the first item, moves with the arrow keys and skips empty entries', () => {
    const { trigger } = setup();
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const items = screen.getAllByRole('menuitem');
    expect(items.map((item) => item.textContent)).toEqual(['Archive', 'Delete']);
    expect(items[0]).toHaveFocus();
    fireEvent.keyDown(items[0], { key: 'ArrowDown' });
    expect(items[1]).toHaveFocus();
    fireEvent.keyDown(items[1], { key: 'ArrowDown' });
    expect(items[0]).toHaveFocus();
    fireEvent.keyDown(items[0], { key: 'End' });
    expect(items[1]).toHaveFocus();
  });

  it('runs the chosen action and closes; Escape closes and returns focus to the button', () => {
    const { onDelete, trigger } = setup();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    expect(onDelete).toHaveBeenCalledOnce();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    fireEvent.click(trigger);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('closes when the pointer goes down outside it', () => {
    const { trigger } = setup();
    fireEvent.click(trigger);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('stays open when an unrelated text field scrolls, and closes when the page scroll moves the button', () => {
    const { trigger } = setup();
    let top = 100;
    trigger.getBoundingClientRect = () => ({ top, bottom: top + 24, left: 500, right: 524, width: 24, height: 24 });
    const field = document.createElement('input');
    document.body.appendChild(field);
    fireEvent.click(trigger);
    fireEvent.scroll(field);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    top = 40; // the page scrolled: the button moved up
    fireEvent.scroll(document);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    field.remove();
  });

  it('stays open for a late scroll event when the button has not moved (a scroll that ended before the click)', () => {
    const { trigger } = setup();
    trigger.getBoundingClientRect = () => ({ top: 100, bottom: 124, left: 500, right: 524, width: 24, height: 24 });
    fireEvent.click(trigger);
    fireEvent.scroll(document);
    expect(screen.getByRole('menu')).toBeInTheDocument();
  });
});
