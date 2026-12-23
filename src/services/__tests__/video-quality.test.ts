import { describe, expect, it } from 'vitest';

import {
  type AutoQualityState,
  CAMERA_LEVELS,
  type QualitySample,
  SCREEN_LEVELS,
  SenderQualityController,
  captureConstraints,
  maxLevelForAudience,
  nextAutoState,
  simulcastEncodings,
} from '@/services/video-quality';

const good: QualitySample = { limitation: 'none', availableBitrate: null, lossRatio: 0, roundTripTime: 0.05 };
const congested: QualitySample = { ...good, limitation: 'bandwidth' };
const start: AutoQualityState = { index: 2, goodSamples: 0, badSamples: 0, lastDowngradeAt: 0 };
const NOW = 1_000_000;

function run(samples: QualitySample[], state = start, maxIndex = 3, stepMs = 4_000) {
  return samples.reduce(
    (current, sample, step) => nextAutoState(current, sample, CAMERA_LEVELS, maxIndex, NOW + step * stepMs),
    state,
  );
}

describe('auto video quality', () => {
  it('starts at 720p and never captures above 1080p', () => {
    expect(CAMERA_LEVELS[start.index]!.height).toBe(720);
    expect(captureConstraints(CAMERA_LEVELS, 'auto').height).toEqual({ ideal: 1080, max: 1080 });
    expect(captureConstraints(CAMERA_LEVELS, '360p').height).toEqual({ ideal: 360, max: 360 });
  });

  it('steps down after two congested samples in a row, not after one', () => {
    expect(run([congested]).index).toBe(2);
    expect(run([congested, good, congested]).index).toBe(2);
    expect(run([congested, congested]).index).toBe(1);
  });

  it('treats loss or a slow round trip from the SFU as congestion', () => {
    expect(
      run([
        { ...good, lossRatio: 0.08 },
        { ...good, lossRatio: 0.08 },
      ]).index,
    ).toBe(1);
    expect(
      run([
        { ...good, roundTripTime: 0.6 },
        { ...good, roundTripTime: 0.6 },
      ]).index,
    ).toBe(1);
  });

  it('steps up quickly with bandwidth headroom and slowly without it', () => {
    const headroom = { ...good, availableBitrate: 10_000_000 };
    expect(run([headroom, headroom]).index).toBe(3);
    expect(run(Array(5).fill(good)).index).toBe(2);
    expect(run(Array(6).fill(good)).index).toBe(3);
  });

  it('needs headroom for every simulcast layer before stepping up quickly', () => {
    // Rising from 720p to 1080p (3.5 Mbps on the top layer) with 5 Mbps of estimated bandwidth.
    const headroom = { ...good, availableBitrate: 5_000_000 };
    const step = (state: AutoQualityState, at: number, layersShare: number) =>
      nextAutoState(state, headroom, CAMERA_LEVELS, 3, NOW + at, layersShare);
    // One stream fits.
    expect(step(step(start, 0, 1), 4_000, 1).index).toBe(3);
    // Three camera layers send 1.4 times the top layer, so the same estimate is not enough to rise quickly.
    expect(step(step(start, 0, 1.4), 4_000, 1.4).index).toBe(2);
  });

  it('waits out a cooldown after stepping down before rising again', () => {
    const lowered = run([congested, congested]);
    const headroom = { ...good, availableBitrate: 10_000_000 };
    const soon = [headroom, headroom].reduce(
      (state, sample, step) =>
        nextAutoState(state, sample, CAMERA_LEVELS, 3, lowered.lastDowngradeAt + 4_000 * (step + 1)),
      lowered,
    );
    expect(soon.index).toBe(1);
    const later = [headroom, headroom].reduce(
      (state, sample, step) =>
        nextAutoState(state, sample, CAMERA_LEVELS, 3, lowered.lastDowngradeAt + 40_000 + 4_000 * step),
      lowered,
    );
    expect(later.index).toBe(2);
  });

  it('caps auto quality by how many people receive the video', () => {
    expect(maxLevelForAudience(1, 'camera')).toBe(3);
    expect(maxLevelForAudience(3, 'camera')).toBe(2);
    expect(maxLevelForAudience(5, 'camera')).toBe(1);
    expect(maxLevelForAudience(10, 'camera')).toBe(0);
    expect(maxLevelForAudience(3, 'screen')).toBe(3);
    expect(run([{ ...good, availableBitrate: 10_000_000 }], start, 1).index).toBe(1);
  });
});

describe('4K screen sharing', () => {
  it('captures a screen in 4K only when chosen, and a camera never above 1080p', () => {
    expect(captureConstraints(SCREEN_LEVELS, '2160p')).toMatchObject({
      width: { ideal: 3840, max: 3840 },
      height: { ideal: 2160, max: 2160 },
    });
    expect(captureConstraints(SCREEN_LEVELS, 'auto').height).toEqual({ ideal: 1080, max: 1080 });
    expect(captureConstraints(CAMERA_LEVELS, '2160p').height).toEqual({ ideal: 1080, max: 1080 });
  });

  it('sends a screen chosen at 4K at full size and its own bitrate, while auto stays at 1080p at most', async () => {
    let encodings: RTCRtpEncodingParameters[] = [{}];
    const sender = {
      getParameters: () => ({ encodings }),
      setParameters: async (parameters: { encodings: RTCRtpEncodingParameters[] }) => {
        encodings = parameters.encodings;
      },
    } as unknown as RTCRtpSender;
    const track = {
      applyConstraints: async () => undefined,
      getSettings: () => ({ height: 2160 }),
    } as unknown as MediaStreamTrack;
    const controller = new SenderQualityController(
      SCREEN_LEVELS,
      () => sender,
      () => track,
    );

    await controller.setQuality('2160p');
    expect(controller.currentHeight()).toBe(2160);
    expect(encodings[0]).toMatchObject({ maxBitrate: 6_000_000, scaleResolutionDownBy: 1 });

    await controller.setQuality('auto');
    await controller.setMaxIndex(10);
    controller.stop();
    expect(controller.currentHeight()).toBe(720);
    expect(encodings[0]).toMatchObject({ scaleResolutionDownBy: 3 });
  });
});

describe('simulcast layers', () => {
  function fakeSender(encodings: RTCRtpEncodingParameters[], captureHeight: number) {
    const state = { encodings };
    const sender = {
      getParameters: () => ({ encodings: state.encodings }),
      setParameters: async (parameters: { encodings: RTCRtpEncodingParameters[] }) => {
        state.encodings = parameters.encodings;
      },
    } as unknown as RTCRtpSender;
    const track = {
      applyConstraints: async () => undefined,
      getSettings: () => ({ height: captureHeight }),
    } as unknown as MediaStreamTrack;
    return { state, sender, track };
  }

  const sentHeights = (encodings: RTCRtpEncodingParameters[], captureHeight: number) =>
    Object.fromEntries(encodings.map((encoding) => [encoding.rid, captureHeight / encoding.scaleResolutionDownBy!]));

  it('publishes a camera as full, half, and quarter height, and a screen as full and half', () => {
    // Highest first, so a browser that sends fewer layers for a small capture keeps the full one.
    expect(simulcastEncodings('camera')).toEqual([
      { rid: 'f', scaleResolutionDownBy: 1 },
      { rid: 'h', scaleResolutionDownBy: 2 },
      { rid: 'q', scaleResolutionDownBy: 4 },
    ]);
    expect(simulcastEncodings('screen')).toEqual([
      { rid: 'f', scaleResolutionDownBy: 1 },
      { rid: 'h', scaleResolutionDownBy: 2 },
    ]);
  });

  it("caps a camera's top layer at the chosen quality and scales the lower layers from it", async () => {
    const { state, sender, track } = fakeSender(simulcastEncodings('camera'), 1080);
    const controller = new SenderQualityController(
      CAMERA_LEVELS,
      () => sender,
      () => track,
    );

    await controller.setQuality('720p');
    expect(sentHeights(state.encodings, 1080)).toEqual({ f: 720, h: 360, q: 180 });
    expect(state.encodings.map((encoding) => encoding.maxBitrate)).toEqual([1_800_000, 540_000, 180_000]);

    await controller.setQuality('1080p');
    controller.stop();
    expect(sentHeights(state.encodings, 1080)).toEqual({ f: 1080, h: 540, q: 270 });
  });

  it('sends a 4K screen share as 4K and half of it', async () => {
    const { state, sender, track } = fakeSender(simulcastEncodings('screen'), 2160);
    const controller = new SenderQualityController(
      SCREEN_LEVELS,
      () => sender,
      () => track,
    );

    await controller.setQuality('2160p');
    expect(sentHeights(state.encodings, 2160)).toEqual({ f: 2160, h: 1080 });
    expect(state.encodings.map((encoding) => encoding.maxBitrate)).toEqual([6_000_000, 1_800_000]);
  });
});
