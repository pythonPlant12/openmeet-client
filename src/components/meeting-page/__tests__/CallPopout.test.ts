import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { computed, ref, shallowRef } from 'vue';
import { createI18n } from 'vue-i18n';

import CallPopout from '@/components/meeting-page/CallPopout.vue';
import en from '@/locales/en.json';
import type { Participant } from '@/xstate/machines/webrtc/types';

const popoutBody = shallowRef<HTMLElement | null>(null);
vi.mock('@/composables/useCallPopout', () => ({
  useCallPopout: () => ({
    kind: 'document',
    canPopOut: true,
    isOpen: computed(() => !!popoutBody.value),
    isVideoActive: computed(() => false),
    body: computed(() => popoutBody.value),
    registerVideo: vi.fn(),
  }),
}));
vi.mock('@/composables/useActiveSpeaker', () => ({
  useActiveSpeaker: () => ({ activeSpeakerId: ref(null), speakingIds: ref(new Set()) }),
}));
vi.mock('@/services/haptics', () => ({ playHaptic: vi.fn() }));

const participants = [
  { id: 'me', name: 'me', isLocal: true, audioEnabled: true, videoEnabled: false, stream: null },
  { id: 'ada', name: 'ada', isLocal: false, audioEnabled: true, videoEnabled: false, stream: null },
] as Participant[];

function mountPopout(props: Record<string, unknown> = {}) {
  return mount(CallPopout, {
    props: { participants, meetingId: 'room-1', inviteMode: 'enabled', ...props },
    global: {
      plugins: [createI18n({ legacy: false, locale: 'en', messages: { en } })],
      stubs: { VideoGrid: true, MeetingMediaControl: true, MeetingActionMenu: true },
    },
  });
}

describe('CallPopout', () => {
  afterEach(() => {
    popoutBody.value?.remove();
    popoutBody.value = null;
  });

  it('shows a compact poor-connection warning in the popout window while the connection is poor', async () => {
    const body = document.createElement('div');
    document.body.append(body);
    popoutBody.value = body;
    const wrapper = mountPopout();
    expect(body.querySelector('[data-call-popout]')).not.toBeNull();
    expect(body.querySelector('[data-connection-warning]')).toBeNull();

    await wrapper.setProps({ poorConnection: { reason: 'High latency: 900ms', packetLossPercent: 0 } });
    const warning = body.querySelector<HTMLElement>('[data-connection-warning]');
    expect(warning?.dataset.connectionWarning).toBe('compact');
    expect(warning?.textContent?.trim()).toBe('Poor connection');
    expect(warning?.title).toBe('Poor connection: High latency: 900ms');

    await wrapper.setProps({ poorConnection: null });
    expect(body.querySelector('[data-connection-warning]')).toBeNull();
    wrapper.unmount();
  });
});
