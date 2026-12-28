import { render, screen } from '@solidjs/testing-library';
import { expect, it, vi } from 'vitest';

import { AddAccounts } from '.';

import type { EntrySummary } from '@app-types/api';

// The touch interface (Android).
vi.mock('@cpt/touch-ui', () => ({ isTouchUi: () => true }));

const alice: EntrySummary = {
  id: 'alice',
  issuer: null,
  accountLabel: 'alice',
  otpType: 'totp',
  digits: 6,
  period: 30,
  groupId: null,
};

it('is a sheet in the touch interface, with finger-sized rows', async () => {
  render(() => (
    <AddAccounts
      group={{ id: 'work', name: 'Work', folded: false }}
      entries={[alice]}
      onClose={vi.fn()}
      onMoved={vi.fn()}
    />
  ));

  const sheet = await screen.findByRole('dialog', { name: 'Add accounts to Work' });
  expect(sheet.classList).toContain('sheet-content');
  const row = screen.getByRole('checkbox', { name: 'alice' }).closest('label');
  expect(row?.classList).toContain('min-h-12');
});
