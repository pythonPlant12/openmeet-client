import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { createI18n } from 'vue-i18n';

import ConnectionQualityWarning from '@/components/meeting-page/ConnectionQualityWarning.vue';
import en from '@/locales/en.json';

function mountWarning(props: { form: 'full' | 'compact' | 'dot'; reason: string | null; packetLossPercent: number }) {
  return mount(ConnectionQualityWarning, {
    props,
    global: { plugins: [createI18n({ legacy: false, locale: 'en', messages: { en } })] },
  });
}

// The full form shows on the call screen and in its full screen view.
describe('ConnectionQualityWarning, full form', () => {
  it('shows the warning and, on a press, its reason and packet loss', async () => {
    const wrapper = mountWarning({ form: 'full', reason: 'Packet loss is 12%', packetLossPercent: 12 });
    const warning = wrapper.get('[data-connection-warning="full"]');
    expect(warning.text()).toContain('Poor connection');
    expect(warning.attributes('aria-expanded')).toBe('false');

    await warning.trigger('click');
    expect(warning.attributes('aria-expanded')).toBe('true');
    expect(wrapper.get('[data-connection-warning-details]').text()).toBe('Packet loss is 12% Packet loss: 12%.');
  });

  it('explains what a poor connection does when there is no reason', async () => {
    const wrapper = mountWarning({ form: 'full', reason: null, packetLossPercent: 0 });
    await wrapper.get('[data-connection-warning="full"]').trigger('click');
    expect(wrapper.get('[data-connection-warning-details]').text()).toBe('Media may freeze or become choppy.');
  });
});
