import { countLabel } from '@cpt/format';

/**
 * What the list holds: "10 entries, 3 groups", or during a search, with
 * `matches`, "2 of 10 entries". Too wide for its place, it may break after the
 * comma only.
 */
export function listSummary(entries: number, groups: number, matches: number | null): string {
  const total = countLabel(entries, 'entry', 'entries');
  if (matches !== null) return `${matches} of ${total}`;
  if (groups === 0) return total;
  return [total, countLabel(groups, 'group', 'groups')]
    .map((count) => count.replace(' ', '\u00a0'))
    .join(', ');
}
