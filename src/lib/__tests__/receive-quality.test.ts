import { describe, expect, it } from 'vitest';

import {
  DEFAULT_RECEIVE_QUALITY,
  receiveLayerOf,
  receiveQualityOptions,
  resolveAutoLayer,
} from '@/lib/receive-quality';

describe('receiveQualityOptions', () => {
  it("offers Auto, then a camera's three layers with their real heights, then Video off", () => {
    expect(receiveQualityOptions('camera', 1080, 'high')).toEqual([
      { value: 'auto', height: 1080 },
      { value: 'high', height: 1080 },
      { value: 'medium', height: 540 },
      { value: 'low', height: 270 },
      { value: 'off', height: null },
    ]);
  });

  it('offers no Low for a screen share, which is sent without a quarter-height layer', () => {
    expect(receiveQualityOptions('screen', 720, 'medium')).toEqual([
      { value: 'auto', height: 360 },
      { value: 'high', height: 720 },
      { value: 'medium', height: 360 },
      { value: 'off', height: null },
    ]);
  });

  it('leaves the heights out until the full height is known', () => {
    expect(receiveQualityOptions('camera', null, 'low').map((option) => option.height)).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  it('shows the height Auto receives now', () => {
    expect(receiveQualityOptions('camera', 720, 'medium')[0]).toEqual({ value: 'auto', height: 360 });
  });
});

describe('receiveLayerOf', () => {
  it('is Auto by default, which receives the layer the tile picked', () => {
    expect(DEFAULT_RECEIVE_QUALITY).toBe('auto');
    expect(receiveLayerOf('auto', 'low')).toBe('low');
  });

  it('receives the top layer on Auto until a tile has picked one, like the SFU', () => {
    expect(receiveLayerOf('auto', undefined)).toBe('high');
  });

  it('sends a fixed choice as it is', () => {
    expect(receiveLayerOf('low', 'high')).toBe('low');
    expect(receiveLayerOf('off', 'high')).toBe('off');
  });
});

describe('resolveAutoLayer', () => {
  // A camera sending 720p publishes 720p, 360p, and 180p layers.
  const camera = { source: 'camera' as const, topHeight: 720, connection: 'good' as const, previous: null };

  it('gives a small tile a low layer and the large tile the top one', () => {
    expect(resolveAutoLayer({ ...camera, width: 320, height: 180 }).layer).toBe('low');
    expect(resolveAutoLayer({ ...camera, width: 640, height: 360 }).layer).toBe('medium');
    expect(resolveAutoLayer({ ...camera, width: 1920, height: 1080 }).layer).toBe('high');
  });

  it('counts device pixels, so a sharp screen gets a higher layer for the same tile', () => {
    expect(resolveAutoLayer({ ...camera, width: 640, height: 360 }).layer).toBe('medium');
    expect(resolveAutoLayer({ ...camera, width: 1280, height: 720 }).layer).toBe('high');
  });

  it('gives a wide tile that crops the video a layer that fills its width', () => {
    expect(resolveAutoLayer({ ...camera, width: 1280, height: 200 }).layer).toBe('high');
  });

  it('assumes a 720p sender until the full height is known', () => {
    expect(resolveAutoLayer({ ...camera, topHeight: null, width: 480, height: 270 }).layer).toBe('medium');
    expect(resolveAutoLayer({ ...camera, topHeight: 1080, width: 480, height: 270 }).layer).toBe('low');
  });

  it('drops one layer while the connection is poor and recovers when it improves', () => {
    const large = { ...camera, width: 1920, height: 1080 };
    expect(resolveAutoLayer({ ...large, connection: 'poor' }).layer).toBe('medium');
    expect(resolveAutoLayer({ ...large, connection: 'good' }).layer).toBe('high');
  });

  it('never drops below the lowest layer the sender publishes', () => {
    expect(resolveAutoLayer({ ...camera, width: 320, height: 180, connection: 'poor' }).layer).toBe('low');
    expect(resolveAutoLayer({ ...camera, source: 'screen', width: 320, height: 180 }).layer).toBe('medium');
    expect(resolveAutoLayer({ ...camera, source: 'screen', width: 1920, height: 1080, connection: 'poor' }).layer).toBe(
      'medium',
    );
  });

  it('keeps the layer through a small resize either way', () => {
    // A tile 360 device pixels tall sits on the line between the 360p and 720p layers.
    const medium = resolveAutoLayer({ ...camera, width: 640, height: 360 }).sized;
    expect(medium).toBe('medium');
    expect(resolveAutoLayer({ ...camera, width: 700, height: 394, previous: medium }).layer).toBe('medium');
    expect(resolveAutoLayer({ ...camera, width: 604, height: 340, previous: 'high' }).layer).toBe('high');
    // Without the earlier layer the same sizes pick the other side of the line.
    expect(resolveAutoLayer({ ...camera, width: 700, height: 394, previous: null }).layer).toBe('high');
    expect(resolveAutoLayer({ ...camera, width: 604, height: 340, previous: null }).layer).toBe('medium');
  });

  it('switches once the tile clearly outgrows or undercuts the layer', () => {
    expect(resolveAutoLayer({ ...camera, width: 800, height: 450, previous: 'medium' }).layer).toBe('high');
    expect(resolveAutoLayer({ ...camera, width: 256, height: 144, previous: 'medium' }).layer).toBe('low');
  });

  it('remembers the layer the size picked, not the one a poor connection lowered it to', () => {
    const poor = resolveAutoLayer({ ...camera, width: 1920, height: 1080, connection: 'poor' });
    expect(poor).toEqual({ sized: 'high', layer: 'medium' });
    expect(resolveAutoLayer({ ...camera, width: 1920, height: 1080, previous: poor.sized }).layer).toBe('high');
  });
});
