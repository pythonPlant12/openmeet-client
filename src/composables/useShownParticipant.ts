import { type Ref, computed, ref, watch } from 'vue';

import { useActiveSpeaker } from '@/composables/useActiveSpeaker';
import type { Participant } from '@/xstate/machines/webrtc/types';

/**
 * The one person a small call view shows (the mini call and the call popout): a screen share, else the person
 * speaking among the others, else the last speaker, else the first other person, else your own view when alone.
 */
export function useShownParticipant(participants: Ref<Participant[]>) {
  const { activeSpeakerId, speakingIds } = useActiveSpeaker(participants);
  const others = computed(() => participants.value.filter((participant) => !participant.isLocal));
  const lastSpeakerId = ref<string | null>(null);
  watch(activeSpeakerId, (id) => {
    if (id && others.value.some((participant) => participant.id === id)) lastSpeakerId.value = id;
  });
  const shown = computed<Participant | null>(() => {
    const share = participants.value.find((participant) => participant.screenShareOf);
    if (share) return share;
    const other = (id: string | null) => others.value.find((participant) => participant.id === id);
    return (
      other(activeSpeakerId.value) ??
      other(lastSpeakerId.value) ??
      others.value[0] ??
      participants.value.find((participant) => participant.isLocal) ??
      null
    );
  });
  return { shown, speakingIds };
}
