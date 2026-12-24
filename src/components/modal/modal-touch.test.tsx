import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';
import { describe, expect, it, vi } from 'vitest';

import { dialogSettled } from '@cpt/testing/dialog';
import { dims } from '@cpt/testing/layers';

import { Modal } from '.';

// The touch interface (Android).
vi.mock('@cpt/touch-ui', () => ({ isTouchUi: () => true }));

describe('Modal in the touch interface', () => {
  it('is a bottom sheet', async () => {
    render(() => (
      <Modal open title={'Delete GitHub?'} onClose={vi.fn()}>
        {'Body'}
      </Modal>
    ));

    const dialog = await screen.findByRole('dialog', { name: 'Delete GitHub?' });
    expect(dialog.classList.contains('sheet-content')).toBe(true);
  });

  it('is a full-screen page with `page`', async () => {
    render(() => (
      <Modal open page title={'About Arsu'} onClose={vi.fn()}>
        {'Body'}
      </Modal>
    ));

    const dialog = await screen.findByRole('dialog', { name: 'About Arsu' });
    expect(dialog.classList.contains('modal-page')).toBe(true);
  });

  it('dims the page it opens over, and a tap outside closes only the sheet', async () => {
    const [pageOpen, setPageOpen] = createSignal(false);
    const [sheetOpen, setSheetOpen] = createSignal(false);
    const closePage = vi.fn(() => setPageOpen(false));
    // The sheet comes first here: what counts is which opened last.
    render(() => (
      <>
        <Modal open={sheetOpen()} title={'Delete Work?'} onClose={() => setSheetOpen(false)}>
          {'Body'}
        </Modal>
        <Modal open={pageOpen()} page title={'Groups'} onClose={closePage}>
          {'Body'}
        </Modal>
      </>
    ));
    setPageOpen(true);
    const page = await screen.findByRole('dialog', { name: 'Groups' });
    await dialogSettled();
    setSheetOpen(true);
    const sheet = await screen.findByRole('dialog', { name: 'Delete Work?' });
    await dialogSettled();

    expect(dims(sheet, page)).toBe(true);
    // The sheet listens for taps outside from a task after it has settled.
    await new Promise((resolve) => setTimeout(resolve, 50));

    const outside = sheet.parentElement;
    if (outside === null) throw new Error('the sheet has no positioner');
    fireEvent.pointerDown(outside);
    fireEvent.click(outside);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Delete Work?' })).toBeNull());
    expect(closePage).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Groups' })).toBe(page);
  });
});
