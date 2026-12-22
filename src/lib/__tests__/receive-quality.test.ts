import { describe, expect, it } from 'vitest';

import { DEFAULT_RECEIVE_QUALITY, receiveLayerOf, receiveQualityOptions } from '@/lib/receive-quality';

describe('receiveQualityOptions', () => {
  it("labels a camera's three layers with their real heights, then Video off", () => {
    expect(receiveQualityOptions('camera', 1080)).toEqual([
      { value: 'high', height: 1080 },
      { value: 'medium', height: 540 },
      { value: 'low', height: 270 },
      { value: 'off', height: null },
    ]);
  });

  it('offers no Low for a screen share, which is sent without a quarter-height layer', () => {
    expect(receiveQualityOptions('screen', 720)).toEqual([
      { value: 'high', height: 720 },
      { value: 'medium', height: 360 },
      { value: 'off', height: null },
    ]);
  });

  it('leaves the heights out until the full height is known', () => {
    expect(receiveQualityOptions('camera', null).map((option) => option.height)).toEqual([null, null, null, null]);
  });
});

describe('receiveLayerOf', () => {
  it('receives the top layer by default, as before simulcast', () => {
    expect(DEFAULT_RECEIVE_QUALITY).toBe('high');
    expect(receiveLayerOf(DEFAULT_RECEIVE_QUALITY)).toBe('high');
  });

  it('sends a fixed choice as it is', () => {
    expect(receiveLayerOf('low')).toBe('low');
    expect(receiveLayerOf('off')).toBe('off');
  });
});
