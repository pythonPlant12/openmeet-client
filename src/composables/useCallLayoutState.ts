import { computed, ref } from 'vue';

import {
  type MeetingLayoutState,
  type MeetingViewMode,
  layoutAfterTileClick,
  layoutAfterViewModeChoice,
  layoutWithoutPin,
} from '@/lib/meeting-layout';
import { playHaptic } from '@/services/haptics';

/**
 * The person's own layout choice, local pin, and full screen view on the call screen. Their own pin, unpin and
 * layout changes play a `selection` haptic; changes caused by other people, such as a screen share or someone
 * leaving, play none.
 */
export function useCallLayoutState() {
  const initial: MeetingLayoutState = { viewMode: null, pinnedParticipantId: null, viewModeBeforePin: null };
  const state = ref<MeetingLayoutState>(initial);
  const isFullscreen = ref(false);

  function apply(next: MeetingLayoutState, haptic: boolean) {
    const current = state.value;
    const changed = next.viewMode !== current.viewMode || next.pinnedParticipantId !== current.pinnedParticipantId;
    state.value = next;
    if (changed && haptic) playHaptic('selection');
  }

  return {
    viewMode: computed(() => state.value.viewMode),
    pinnedParticipantId: computed(() => state.value.pinnedParticipantId),
    isFullscreen: computed(() => isFullscreen.value),
    toggleFullscreen: () => {
      isFullscreen.value = !isFullscreen.value;
    },
    setFullscreen: (fullscreen: boolean) => {
      isFullscreen.value = fullscreen;
    },
    togglePin: (participantId: string) => apply(layoutAfterTileClick(state.value, participantId), true),
    setViewMode: (viewMode: MeetingViewMode) => apply(layoutAfterViewModeChoice(state.value, viewMode), true),
    /** Someone else's new screen share takes the stage, unless the person pinned someone themselves. */
    followScreenShare: () => {
      if (!state.value.pinnedParticipantId) apply({ ...state.value, viewMode: null }, false);
    },
    /** Drops the pin when that person leaves, returning to the layout from before it. */
    keepPinAmong: (participantIds: readonly string[]) => {
      const pinned = state.value.pinnedParticipantId;
      if (pinned && !participantIds.includes(pinned)) apply(layoutWithoutPin(state.value), false);
    },
    /** Back to the automatic layout, for the next call. */
    reset: () => {
      state.value = initial;
      isFullscreen.value = false;
    },
  };
}

let activeCallLayout: ReturnType<typeof useCallLayoutState> | null = null;

/**
 * The active call's layout, one for the whole app: the call screen, the mini call, the popout, and the
 * always-on-top window show the same layout and pin, so a choice in one carries over to the other, and the call
 * screen comes back from a popout as it was left, full screen view included. The active call's host resets it
 * when the call ends. It lives in memory only, so a reload starts with the automatic layout.
 */
export function useActiveCallLayout() {
  activeCallLayout ??= useCallLayoutState();
  return activeCallLayout;
}
