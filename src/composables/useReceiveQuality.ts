import { inject, reactive } from 'vue';

import { DEFAULT_RECEIVE_QUALITY, type ReceiveLayer, type ReceiveQuality, receiveLayerOf } from '@/lib/receive-quality';

type WebrtcActor = {
  snapshot: { value: { context: { receiveQualities?: Map<string, ReceiveQuality> } } };
  send: (event: { type: 'SET_RECEIVE_QUALITY'; participantId: string; quality: ReceiveQuality }) => void;
};

// The full height of each other participant's video, measured while their top layer plays, for the layer labels.
// Participant IDs are new on every join, so the heights last for the current call.
const topHeights = reactive(new Map<string, number>());

/**
 * What you receive of each other participant's video, chosen per tile. The call (webrtc machine) keeps the choice
 * and tells the SFU. Without a call, such as a tile shown on its own, nothing can be chosen.
 */
export function useReceiveQuality() {
  const webrtcActor = inject<WebrtcActor | null>('webrtcActor', null);

  const qualityOf = (participantId: string): ReceiveQuality =>
    webrtcActor?.snapshot.value.context.receiveQualities?.get(participantId) ?? DEFAULT_RECEIVE_QUALITY;
  const layerOf = (participantId: string): ReceiveLayer => receiveLayerOf(qualityOf(participantId));

  return {
    canChoose: !!webrtcActor,
    qualityOf,
    layerOf,
    setQuality: (participantId: string, quality: ReceiveQuality) =>
      webrtcActor?.send({ type: 'SET_RECEIVE_QUALITY', participantId, quality }),
    topHeightOf: (participantId: string) => topHeights.get(participantId) ?? null,
    /** A tile reports the size it receives; on the top layer that is the sender's full size. */
    reportSize: (participantId: string, width: number, height: number) => {
      if (layerOf(participantId) === 'high' && width > 0 && height > 0) {
        // Like 720p, a height names the short side, so a portrait camera is labeled the same way.
        topHeights.set(participantId, Math.min(width, height));
      }
    },
  };
}
