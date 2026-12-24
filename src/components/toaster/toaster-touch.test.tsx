import { fireEvent, render, screen, waitFor, within } from '@solidjs/testing-library';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GlobalToaster, toaster } from '.';

// The touch interface (Android).
vi.mock('@cpt/touch-ui', () => ({ isTouchUi: () => true }));

afterEach(() => {
  toaster.remove();
});

describe('GlobalToaster in the touch interface', () => {
  it('spans the width between the margins, above the + button', async () => {
    render(() => <GlobalToaster />);

    toaster.create({ title: 'Details copied' });

    const toast = await screen.findByRole('status');
    expect(toast.classList).toContain('w-full');
    const region = toast.closest<HTMLElement>('[data-part="group"]');
    expect(region?.dataset.placement).toBe('bottom');
    const style = region?.getAttribute('style') ?? '';
    expect(style).toContain('--viewport-offset-left: 1rem');
    expect(style).toContain('--viewport-offset-right: 1rem');
    // The + button: 1.5rem from the bottom, 3.5rem high; and a margin of 1rem.
    expect(style).toContain('--viewport-offset-bottom: 6rem');
  });

  it('announces an error as any toast, with its description, but no icon or close button', async () => {
    render(() => <GlobalToaster />);

    toaster.create({ type: 'error', title: 'Import failed', description: 'The file is damaged.' });

    const toast = await screen.findByRole('status', { name: 'Import failed' });
    expect(within(toast).getByText('The file is damaged.')).toBeTruthy();
    expect(toast.querySelector('i')).toBeNull();
    expect(within(toast).queryByRole('button')).toBeNull();
  });

  it('has its action beside the text, runs it once, and closes', async () => {
    render(() => <GlobalToaster />);
    const onClick = vi.fn();

    toaster.create({
      title: 'GitHub',
      description: 'alice left Work',
      action: { label: 'Undo', onClick },
    });
    const undo = await screen.findByRole('button', { name: 'Undo' });
    expect(undo.parentElement).toBe(screen.getByRole('status'));
    expect(undo.classList).toContain('min-h-12');
    fireEvent.click(undo);

    expect(onClick).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.getByRole('status').dataset.state).toBe('closed'));
  });
});
