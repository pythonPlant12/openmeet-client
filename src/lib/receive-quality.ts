import { AUTO_START_INDEX, CAMERA_LEVELS, type VideoSource, simulcastScaleDowns } from '@/services/video-quality';

/** The video a viewer receives of another participant's camera or screen share. The SFU reads the same names. */
export type ReceiveLayer = 'high' | 'medium' | 'low' | 'off';

/**
 * What the viewer chose for a tile: a fixed layer, or Auto, which the client resolves to a layer from the tile's size
 * and the connection (`resolveAutoLayer`). `receiveLayerOf` turns the choice into the layer sent to the SFU.
 */
export type ReceiveQuality = ReceiveLayer | 'auto';

/** Every tile starts on Auto, so small tiles use less bandwidth without the viewer's input. */
export const DEFAULT_RECEIVE_QUALITY: ReceiveQuality = 'auto';

const LAYERS: VideoLayer[] = ['high', 'medium', 'low'];

/** The layer a choice receives. Auto receives the layer its tiles picked, or the SFU's default (top) until then. */
export function receiveLayerOf(quality: ReceiveQuality, autoLayer: ReceiveLayer | undefined): ReceiveLayer {
  return quality === 'auto' ? (autoLayer ?? 'high') : quality;
}

export interface ReceiveQualityOption {
  value: ReceiveQuality;
  /**
   * The layer's real height, from the sender's full height; for Auto, that of the layer it receives now. `null` while
   * the full height is unknown, and for Video off.
   */
  height: number | null;
}

/** The choices for a tile: Auto, one per layer the sender publishes, highest first, then Video off. */
export function receiveQualityOptions(
  source: VideoSource,
  topHeight: number | null,
  autoLayer?: ReceiveLayer,
): ReceiveQualityOption[] {
  const layers = simulcastScaleDowns(source).map((scaleDown, index) => ({
    value: LAYERS[index]!,
    height: topHeight ? Math.round(topHeight / scaleDown) : null,
  }));
  const auto = layers.find((layer) => layer.value === receiveLayerOf('auto', autoLayer));
  return [{ value: 'auto', height: auto?.height ?? null }, ...layers, { value: 'off', height: null }];
}

/** A layer that carries video, which is all Auto ever picks. */
export type VideoLayer = Exclude<ReceiveLayer, 'off'>;

export interface AutoReceiveInput {
  source: VideoSource;
  /** The tile's rendered size in device pixels. */
  width: number;
  height: number;
  /** The sender's full height when it is known. */
  topHeight: number | null;
  /** Your own connection quality. */
  connection: 'good' | 'poor';
  /** The layer the tile's size picked last time (`sized`), so a small resize keeps it. */
  previous: VideoLayer | null;
}

// Until the sender's full height is measured, assume the height a sender's Auto quality starts at.
const ASSUMED_TOP_HEIGHT = CAMERA_LEVELS[AUTO_START_INDEX]!.height;
// A layer stays until the tile needs this much more than it gives, or the layer below covers this much more than the
// tile needs, so a small resize (or a layout animation's last frames) does not switch layers back and forth.
const HYSTERESIS = 0.15;
// Videos are mostly 16:9: a tile that crops one to its own shape needs its long side covered too.
const VIDEO_ASPECT = 16 / 9;

/**
 * Auto: the lowest layer at least as tall as the tile shows it, one lower while your connection is poor, never below
 * the lowest layer the sender publishes. `sized` is the layer the size alone picks; pass it back as `previous`.
 */
export function resolveAutoLayer(input: AutoReceiveInput): { sized: VideoLayer; layer: VideoLayer } {
  const topHeight = input.topHeight ?? ASSUMED_TOP_HEIGHT;
  // Lowest first.
  const layers = simulcastScaleDowns(input.source)
    .map((scaleDown, index) => ({ layer: LAYERS[index]!, height: topHeight / scaleDown }))
    .reverse();
  const needed = Math.max(Math.min(input.width, input.height), Math.max(input.width, input.height) / VIDEO_ASPECT);

  const fitting = layers.findIndex((layer) => layer.height >= needed);
  let index = fitting === -1 ? layers.length - 1 : fitting;
  const previous = input.previous ? layers.findIndex((layer) => layer.layer === input.previous) : -1;
  if (previous !== -1) {
    const outgrown = layers[previous]!.height < needed * (1 - HYSTERESIS);
    const lowerSuffices = previous > 0 && layers[previous - 1]!.height >= needed * (1 + HYSTERESIS);
    if (!outgrown && !lowerSuffices) index = previous;
  }

  const sized = layers[index]!.layer;
  const layer = layers[input.connection === 'poor' ? Math.max(0, index - 1) : index]!.layer;
  return { sized, layer };
}
