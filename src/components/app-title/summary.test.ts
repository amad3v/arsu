import { describe, expect, it } from 'vitest';

import { listSummary } from './summary';

/** With the spaces that keep a number and its noun together as plain ones. */
const summary = (...args: Parameters<typeof listSummary>) =>
  listSummary(...args).replace(/\u00a0/g, ' ');

describe('listSummary', () => {
  it('counts the entries and the groups', () => {
    expect(summary(10, 3, null)).toBe('10 entries, 3 groups');
    expect(summary(1, 1, null)).toBe('1 entry, 1 group');
  });

  it('says nothing about groups when there are none', () => {
    expect(summary(10, 0, null)).toBe('10 entries');
  });

  it('counts only the matches during a search', () => {
    expect(summary(10, 3, 2)).toBe('2 of 10 entries');
  });

  it('breaks between the counts only', () => {
    expect(listSummary(128, 12, null).split(' ')).toEqual(['128\u00a0entries,', '12\u00a0groups']);
  });
});
