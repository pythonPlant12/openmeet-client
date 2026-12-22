import { type VideoSource, simulcastScaleDowns } from '@/services/video-quality';

/** The video a viewer receives of another participant's camera or screen share. The SFU reads the same names. */
export type ReceiveLayer = 'high' | 'medium' | 'low' | 'off';

/**
 * What the viewer chose for a tile. For now each choice is a layer; a choice that the client resolves to a layer
 * (Auto) goes here, and `receiveLayerOf` turns it into the layer sent to the SFU.
 */
export type ReceiveQuality = ReceiveLayer;

/** Without a choice a tile receives the top layer, as before simulcast. */
export const DEFAULT_RECEIVE_QUALITY: ReceiveQuality = 'high';

const LAYERS: Exclude<ReceiveLayer, 'off'>[] = ['high', 'medium', 'low'];

export function receiveLayerOf(quality: ReceiveQuality): ReceiveLayer {
  return quality;
}

export interface ReceiveQualityOption {
  value: ReceiveQuality;
  /** The layer's real height, from the sender's full height; `null` while that is unknown, and for Video off. */
  height: number | null;
}

/** The choices for a tile: one per layer the sender publishes, highest first, then Video off. */
export function receiveQualityOptions(source: VideoSource, topHeight: number | null): ReceiveQualityOption[] {
  const layers = simulcastScaleDowns(source).map((scaleDown, index) => ({
    value: LAYERS[index]!,
    height: topHeight ? Math.round(topHeight / scaleDown) : null,
  }));
  return [...layers, { value: 'off', height: null }];
}
