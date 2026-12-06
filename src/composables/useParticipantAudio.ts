import { reactive } from 'vue';

export interface ParticipantAudio {
  /** 0 to 1. */
  volume: number;
  muted: boolean;
}

const DEFAULT_AUDIO: Readonly<ParticipantAudio> = { volume: 1, muted: false };

// How you hear each other person: on this device only, never sent to the room. Participant IDs are new on every
// join, so the settings last for the current call.
const settings = reactive(new Map<string, ParticipantAudio>());

let volumeAdjustable: boolean | undefined;
// iOS plays media at the system volume: an element's volume stays 1 whatever is set, so there is no slider.
function canAdjustVolume() {
  if (volumeAdjustable === undefined) {
    const probe = document.createElement('audio');
    probe.volume = 0.5;
    volumeAdjustable = probe.volume === 0.5;
  }
  return volumeAdjustable;
}

export function useParticipantAudio() {
  const audioOf = (participantId: string): Readonly<ParticipantAudio> => settings.get(participantId) ?? DEFAULT_AUDIO;
  const update = (participantId: string, change: Partial<ParticipantAudio>) =>
    settings.set(participantId, { ...audioOf(participantId), ...change });

  return {
    audioOf,
    canAdjustVolume,
    setVolume: (participantId: string, volume: number) => update(participantId, { volume }),
    toggleMuted: (participantId: string) => update(participantId, { muted: !audioOf(participantId).muted }),
  };
}
