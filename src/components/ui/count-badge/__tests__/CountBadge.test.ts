import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import { CountBadge } from '@/components/ui/count-badge';

describe('CountBadge', () => {
  it('shows the count in a cap-height trimmed box, so the digits centre optically', () => {
    const badge = mount(CountBadge, { props: { count: 7 } });
    const digits = badge.get('span > span');

    expect(digits.text()).toBe('7');
    expect(digits.classes()).toContain('[text-box:trim-both_cap_alphabetic]');
    expect(badge.classes()).toEqual(expect.arrayContaining(['tabular-nums', 'font-semibold']));
  });

  it('caps large counts at the maximum', () => {
    expect(mount(CountBadge, { props: { count: 120 } }).text()).toBe('99+');
    expect(mount(CountBadge, { props: { count: 12, max: 9 } }).text()).toBe('9+');
  });

  it('leaves a bare dot for a zero count', () => {
    const badge = mount(CountBadge, { props: { count: 0 } });

    expect(badge.text()).toBe('');
    expect(badge.find('span > span').exists()).toBe(false);
  });

  it('lets callers override the size and display', () => {
    const badge = mount(CountBadge, { props: { count: 3, size: 'sm', class: 'hidden' } });

    expect(badge.classes()).toEqual(expect.arrayContaining(['h-[1.125rem]', 'hidden']));
    expect(badge.classes()).not.toContain('inline-flex');
  });
});
