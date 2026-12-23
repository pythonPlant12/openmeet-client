import { useDebounceFn } from '@vueuse/core';
import { type Ref, inject, onScopeDispose, reactive, watch } from 'vue';

import { useElementSize } from '@/composables/useOwnWindowObservers';
import {
  DEFAULT_RECEIVE_QUALITY,
  type ReceiveLayer,
  type ReceiveQuality,
  type VideoLayer,
  receiveLayerOf,
  resolveAutoLayer,
} from '@/lib/receive-quality';
import type { Participant } from '@/xstate/machines/webrtc/types';

type WebrtcActor = {
  snapshot: {
    value: {
      context: {
        receiveQualities?: Map<string, ReceiveQuality>;
        autoReceiveLayers?: Map<string, VideoLayer>;
        connectionQuality?: 'good' | 'poor';
      };
    };
  };
  send: (
    event:
      | { type: 'SET_RECEIVE_QUALITY'; participantId: string; quality: ReceiveQuality }
      | { type: 'AUTO_RECEIVE_LAYER'; participantId: string; layer: VideoLayer },
  ) => void;
};

// The full height of each other participant's video, measured while their top layer plays, for the layer labels.
// Participant IDs are new on every join, so the heights last for the current call.
const topHeights = reactive(new Map<string, number>());

// Each mounted tile's Auto pick, by participant. A person can show in two tiles at once (such as while the layout
// changes), and then receives what the larger one needs.
const tilePicks = new Map<string, Map<symbol, VideoLayer>>();
const LAYER_ORDER: VideoLayer[] = ['low', 'medium', 'high'];

// Layout changes animate the tiles' size for about 0.3 s; Auto picks once the size has settled.
const SETTLE_MS = 400;

/**
 * What you receive of each other participant's video, chosen per tile. The call (webrtc machine) keeps the choice
 * and tells the SFU. Without a call, such as a tile shown on its own, nothing can be chosen.
 */
export function useReceiveQuality() {
  const webrtcActor = inject<WebrtcActor | null>('webrtcActor', null);

  const qualityOf = (participantId: string): ReceiveQuality =>
    webrtcActor?.snapshot.value.context.receiveQualities?.get(participantId) ?? DEFAULT_RECEIVE_QUALITY;
  const autoLayerOf = (participantId: string): VideoLayer | undefined =>
    webrtcActor?.snapshot.value.context.autoReceiveLayers?.get(participantId);
  const layerOf = (participantId: string): ReceiveLayer =>
    receiveLayerOf(qualityOf(participantId), autoLayerOf(participantId));

  return {
    canChoose: !!webrtcActor,
    qualityOf,
    layerOf,
    autoLayerOf,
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

/**
 * Auto for one tile of another participant: picks a layer from the tile's rendered size and your connection, and
 * tells the call when the participant's pick changes. It picks again when the layout resizes the tile (grid, speaker,
 * full screen view, window resize, popout, mini call) and when the connection quality changes.
 */
export function useAutoReceiveLayer(participant: () => Participant, tile: Ref<HTMLElement | null>) {
  const webrtcActor = inject<WebrtcActor | null>('webrtcActor', null);
  if (!webrtcActor) return;

  const key = Symbol('tile');
  const { width, height } = useElementSize(tile, { box: 'border-box' });
  let previous: VideoLayer | null = null;
  let pickedFor: string | null = null;
  let disposed = false;

  function report(participantId: string) {
    const picks = tilePicks.get(participantId);
    // With no tile left the last pick stays, so a tile that remounts (a layout change) does not start over.
    if (!picks?.size) return;
    const layer = LAYER_ORDER[Math.max(...[...picks.values()].map((pick) => LAYER_ORDER.indexOf(pick)))]!;
    if (webrtcActor!.snapshot.value.context.autoReceiveLayers?.get(participantId) === layer) return;
    webrtcActor!.send({ type: 'AUTO_RECEIVE_LAYER', participantId, layer });
  }

  function forget() {
    if (!pickedFor) return;
    const picks = tilePicks.get(pickedFor);
    picks?.delete(key);
    if (picks && !picks.size) tilePicks.delete(pickedFor);
    else report(pickedFor);
    pickedFor = null;
  }

  function pick() {
    const current = participant();
    if (disposed || current.isLocal || width.value <= 0 || height.value <= 0) return;
    if (pickedFor !== current.id) {
      forget();
      previous = null;
    }
    const scale = tile.value?.ownerDocument.defaultView?.devicePixelRatio || 1;
    const resolved = resolveAutoLayer({
      source: current.screenShareOf ? 'screen' : 'camera',
      width: width.value * scale,
      height: height.value * scale,
      topHeight: topHeights.get(current.id) ?? null,
      connection: webrtcActor!.snapshot.value.context.connectionQuality ?? 'good',
      previous,
    });
    previous = resolved.sized;
    pickedFor = current.id;
    const picks = tilePicks.get(current.id) ?? new Map<symbol, VideoLayer>();
    tilePicks.set(current.id, picks.set(key, resolved.layer));
    report(current.id);
  }

  const settle = useDebounceFn(pick, SETTLE_MS);
  watch(
    () => [
      width.value,
      height.value,
      participant().id,
      topHeights.get(participant().id),
      webrtcActor.snapshot.value.context.connectionQuality,
    ],
    () => void settle(),
  );
  onScopeDispose(() => {
    disposed = true;
    forget();
  });
}
