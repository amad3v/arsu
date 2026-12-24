import { createGenerator } from 'unocss';
import { beforeAll, describe, expect, it } from 'vitest';

import config from '../../uno.config';

// Android's WebView keeps `:hover` on what was tapped last, so hover styles
// must apply only where the pointer can hover.
describe('hover styles', () => {
  let sheet: CSSStyleSheet;

  beforeAll(async () => {
    const uno = await createGenerator(config);
    const { css } = await uno.generate(
      'btn btn-primary btn-danger btn-ghost hover:text-text active:bg-bg-pressed hover:bg-bg-hover group-hover:text-text hover:after:bg-bg-hover active:after:bg-bg-pressed',
      { preflights: false },
    );
    const style = document.createElement('style');
    style.textContent = css;
    document.head.append(style);
    if (style.sheet === null) throw new Error('no style sheet');
    sheet = style.sheet;
    style.remove();
  });

  it('are all behind (hover: hover), and count for less than a pressed state', () => {
    const rules = [...sheet.cssRules];
    const media = rules.filter((rule) => rule instanceof CSSMediaRule);
    expect(media.length).toBeGreaterThan(0);
    for (const rule of media) expect(rule.media.mediaText).toBe('(hover: hover)');

    const hovers = media.flatMap((rule) => [...rule.cssRules].map((inner) => inner.cssText));
    expect(hovers).toHaveLength(8);
    // `:where()` adds nothing to a selector's weight: with a plain `:hover`,
    // the media rules, which come last, would hide the pressed colour.
    for (const css of hovers) expect(css).toContain(':where(:hover)');

    const others = rules.filter((rule) => !(rule instanceof CSSMediaRule));
    const selectors = others.map((rule) => rule.cssText.split('{')[0]);
    expect(selectors.filter((selector) => /(?<!\\):hover|:where\(:hover/.test(selector))).toEqual(
      [],
    );
    expect(selectors.some((selector) => selector.includes(':active'))).toBe(true);
  });
});
