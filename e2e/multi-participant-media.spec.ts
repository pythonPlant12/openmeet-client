import { type Browser, type BrowserContext, type Page, expect, test } from '@playwright/test';
import process from 'node:process';

declare global {
  interface Window {
    __openmeetPeerConnections?: RTCPeerConnection[];
    __openmeetReleaseAnswer?: () => void;
    __openmeetSockets?: WebSocket[];
  }
}

interface RtpSummary {
  audio: number;
  video: number;
  audioPackets: number;
  videoPackets: number;
  audioBytes: number;
  videoBytes: number;
}

// Browser-side network environments. Each one filters the app's own ICE servers, so the matrix exercises
// the real STUN/TURN configuration instead of test-only credentials.
type NetworkMode = 'host' | 'stun' | 'turn' | 'stun+turn';

interface CandidatePath {
  local: string | null;
  remote: string | null;
}

interface MediaSnapshot {
  candidatePath: CandidatePath;
  connectionState: RTCPeerConnectionState | null;
  iceConnectionState: RTCIceConnectionState | null;
  signalingState: RTCSignalingState | null;
  inbound: RtpSummary;
  outbound: RtpSummary;
  videos: VideoSnapshot[];
}

interface VideoSnapshot {
  isLocal: boolean;
  readyState: number;
  videoWidth: number;
  videoHeight: number;
  currentTime: number;
  totalVideoFrames: number | null;
  hasStream: boolean;
  liveAudioTracks: number;
  liveVideoTracks: number;
}

interface BrowserDiagnostic {
  participant: number;
  type: string;
  text: string;
}

interface ParticipantSession {
  contexts: BrowserContext[];
  pages: Page[];
  roomUrl: string;
  diagnostics: BrowserDiagnostic[];
}

const participantCount = 4;
const twoParticipantCount = 2;
const haveCurrentData = 2;
const diagnosticTags = ['[SignalingService]', '[WebRTCServiceSFU]', '[webrtcMachine]'];
const unsafeDiagnosticPattern = /sdp|candidate|token|cookie|credential|password|turn:|turns:|bearer|vite_/i;

// Two fake cameras, so the camera switch test has a second device to pick. The first stays the default.
test.use({
  launchOptions: {
    args: [
      '--use-fake-device-for-media-stream=device-count=2',
      '--use-fake-ui-for-media-stream',
      '--autoplay-policy=no-user-gesture-required',
    ],
  },
});

test.describe('multi-participant media', () => {
  test('navigates away from the name step without transition warnings or stale viewport locks', async ({
    page,
    baseURL,
  }) => {
    const transitionWarnings: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'warning' && message.text().includes('Component inside <Transition>')) {
        transitionWarnings.push(message.text());
      }
    });

    await page.goto(`${baseURL}/room/navigation-cleanup-${Date.now()}`);
    await expect(page.getByRole('heading', { name: 'Join Meeting' })).toBeVisible();
    await page.getByRole('link', { name: 'OpenMeet' }).click();

    await expect(page).toHaveURL(new URL('/', baseURL!).toString());
    await expect(page.getByRole('heading', { name: 'Meet freely. Stay connected.' })).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() => ({
          bodyOverflow: document.body.style.overflow,
          bodyPointerEvents: document.body.style.pointerEvents,
          htmlOverflow: document.documentElement.style.overflow,
        })),
      )
      .toEqual({ bodyOverflow: '', bodyPointerEvents: '', htmlOverflow: '' });
    expect(transitionWarnings).toEqual([]);
  });

  test('enters without a join dialog with mic and camera off, and turning each on reaches the other', async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(180_000);

    const session = await joinParticipants(browser, baseURL!, twoParticipantCount, 'direct-entry-e2e', 'stun+turn', {
      knownName: true,
      turnOnMedia: false,
    });

    try {
      await waitForParticipantCount(session.pages, twoParticipantCount);
      await waitForAllConnections(session.pages);
      for (const page of session.pages) {
        await expect(page.getByRole('heading', { name: 'Join Meeting' })).toHaveCount(0);
        await expect(page.locator('[data-media-control="audio"] [data-media-toggle]')).toHaveAttribute(
          'data-media-off',
          'true',
        );
        await expect(page.locator('[data-media-control="video"] [data-media-toggle]')).toHaveAttribute(
          'data-media-off',
          'true',
        );
        await expect.poll(() => liveLocalVideoTracks(page)).toBe(0);
        await expect(page.locator(remoteVideoSelector)).toBeHidden();
      }

      // The first camera turn-on on a device shows the camera preview; turning the camera on there sends it.
      await session.pages[0].locator('[data-media-control="video"] [data-media-toggle]').click();
      await expect(session.pages[0].locator('[data-camera-preview]')).toBeVisible();
      await session.pages[0].locator('[data-camera-preview-confirm]').click();
      await expect(session.pages[0].locator('[data-camera-preview]')).toHaveCount(0);

      for (const page of session.pages) await turnOnMicAndCamera(page);

      await waitForHtmlVideoPlayback(session.pages, twoParticipantCount);
      await expectMediaStillFlowing(session.pages, twoParticipantCount - 1);
      await expectNoConnectionErrorDialog(session.pages);
    } finally {
      test.info().annotations.push({ type: 'diagnostics', description: summarizeDiagnostics(session.diagnostics) });
      await closeContexts(session.contexts);
    }
  });

  test('a participant who refuses mic and camera still hears and sees the other person', async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(180_000);

    const session = await joinParticipants(browser, baseURL!, twoParticipantCount, 'listen-only-e2e', 'stun+turn', {
      listenOnly: [1],
    });
    const [speaker, listener] = session.pages;

    try {
      await expect(speaker.getByTestId('participant-tile')).toHaveCount(twoParticipantCount, { timeout: 60_000 });
      await expect(listener.getByTestId('participant-tile')).toHaveCount(twoParticipantCount, { timeout: 60_000 });
      await waitForAllConnections(session.pages);
      // The listener receives the other person's audio and video.
      await waitForHtmlVideoPlayback([listener], twoParticipantCount);

      // Both buttons warn; tapping one asks again and explains how to allow a permission that stays refused.
      await expect(listener.locator('[data-media-warning]')).toHaveCount(2);
      await listener.locator('[data-media-control="audio"] [data-media-toggle]').click();
      await expect(listener.locator('[data-permission-sheet]')).toBeVisible();
      await expectNoConnectionErrorDialog(session.pages);
    } finally {
      test.info().annotations.push({ type: 'diagnostics', description: summarizeDiagnostics(session.diagnostics) });
      await closeContexts(session.contexts);
    }
  });

  test('a mic click while the call is still connecting stays on and reaches the other person', async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(180_000);

    const session = await joinParticipants(browser, baseURL!, twoParticipantCount, 'early-mic-e2e', 'stun+turn', {
      turnOnMedia: false,
      // Holds the SFU's first answer until the test releases it: the call is admitted, its media still connecting.
      initScript: () => {
        const setRemoteDescription = RTCPeerConnection.prototype.setRemoteDescription;
        const released = new Promise<void>((resolve) => {
          window.__openmeetReleaseAnswer = resolve;
        });
        let heldAnswer = false;
        RTCPeerConnection.prototype.setRemoteDescription = async function (
          this: RTCPeerConnection,
          description?: RTCSessionDescriptionInit,
        ) {
          if (description?.type === 'answer' && !heldAnswer) {
            heldAnswer = true;
            await released;
          }
          return setRemoteDescription.call(this, description as RTCSessionDescriptionInit);
        };
      },
    });
    const [speaker, listener] = session.pages;
    const mic = speaker.locator('[data-media-control="audio"] [data-media-toggle]');

    try {
      await expect(mic).toHaveAttribute('data-media-off', 'true');
      await expect
        .poll(() => speaker.evaluate(() => window.__openmeetPeerConnections?.at(-1)?.signalingState ?? 'none'))
        .toBe('have-local-offer');
      await mic.click();
      await expect(mic).toHaveAttribute('data-media-off', 'false');
      expect(await speaker.evaluate(() => window.__openmeetPeerConnections?.at(-1)?.connectionState)).not.toBe(
        'connected',
      );

      for (const page of session.pages) await page.evaluate(() => window.__openmeetReleaseAnswer?.());
      await waitForAllConnections(session.pages);
      await speaker.waitForTimeout(2_000);
      await expect(mic).toHaveAttribute('data-media-off', 'false');
      const speakerTile = listener.getByTestId('participant-tile').filter({ hasText: 'User 1' });
      await expect(speakerTile).toHaveCount(1);
      await expect(speakerTile.locator('[data-participant-muted]')).toHaveCount(0);
      await expectNoConnectionErrorDialog(session.pages);
    } finally {
      test.info().annotations.push({ type: 'diagnostics', description: summarizeDiagnostics(session.diagnostics) });
      await closeContexts(session.contexts);
    }
  });

  test('two participants exchange remote audio and video', async ({ browser, baseURL }) => {
    test.setTimeout(180_000);

    const session = await joinParticipants(browser, baseURL!, twoParticipantCount, 'two-participant-media-e2e');

    try {
      expect(session.pages).toHaveLength(twoParticipantCount);
      await waitForParticipantCount(session.pages, twoParticipantCount);
      await waitForAllConnections(session.pages);
      await waitForHtmlVideoPlayback(session.pages, twoParticipantCount);
      await expectMediaStillFlowing(session.pages, twoParticipantCount - 1);
      await session.pages[0].waitForTimeout(8_000);
      await expectMediaStillFlowing(session.pages, twoParticipantCount - 1);
      await expectNoConnectionErrorDialog(session.pages);

      test.info().annotations.push({
        type: 'room-url',
        description: session.roomUrl,
      });
      test.info().annotations.push({
        type: 'diagnostics',
        description: summarizeDiagnostics(session.diagnostics),
      });
    } finally {
      await closeContexts(session.contexts);
    }
  });

  test('publishes the camera as simulcast layers and forwards the top layer', async ({ browser, baseURL }) => {
    test.setTimeout(180_000);

    // A 720p camera: Chrome's fake camera captures at most 640x480, for which Chrome sends only two layers.
    const session = await joinParticipants(
      browser,
      baseURL!,
      twoParticipantCount,
      'simulcast-camera-e2e',
      'stun+turn',
      {
        initScript: useHdCanvasCamera,
      },
    );

    try {
      await waitForParticipantCount(session.pages, twoParticipantCount);
      await waitForAllConnections(session.pages);
      await waitForHtmlVideoPlayback(session.pages, twoParticipantCount);

      // The sender publishes full, half, and quarter height; the other person receives the full one.
      await expect
        .poll(async () => (await session.pages[0].evaluate(sentVideoLayers, 'first')).map((layer) => layer.rid), {
          timeout: 30_000,
        })
        .toEqual(['f', 'h', 'q']);
      // On Auto a grid tile this small gets a lower layer; High asks for the full one.
      await chooseReceiveQuality(session.pages[1]!, 'high');
      await expectTopLayerReceived(session.pages[0], 'first', session.pages[1]);
      await expectMediaStillFlowing(session.pages, twoParticipantCount - 1);
    } finally {
      test.info().annotations.push({ type: 'diagnostics', description: summarizeDiagnostics(session.diagnostics) });
      await closeContexts(session.contexts);
    }
  });

  test('publishes a screen share as simulcast layers and forwards the top layer', async ({ browser, baseURL }) => {
    test.setTimeout(180_000);

    const session = await joinParticipants(browser, baseURL!, twoParticipantCount, 'simulcast-screen-e2e');

    try {
      await waitForParticipantCount(session.pages, twoParticipantCount);
      await waitForAllConnections(session.pages);
      await waitForHtmlVideoPlayback(session.pages, twoParticipantCount);

      await session.pages[0].locator('[data-screen-share-button]').click();
      await session.pages[0].locator('[data-start-presenting]').click();
      await expect(session.pages[0].locator('[data-screen-share-button]')).toHaveAttribute('data-sharing', 'true', {
        timeout: 30_000,
      });

      await expect
        .poll(async () => (await session.pages[0].evaluate(sentVideoLayers, 'last')).map((layer) => layer.rid), {
          timeout: 30_000,
        })
        .toEqual(['f', 'h']);
      // The camera and the screen both reach the other person.
      await expect
        .poll(async () => (await session.pages[1].evaluate(receivedVideoHeights)).length, { timeout: 30_000 })
        .toBe(2);
      await chooseReceiveQuality(session.pages[1]!, 'high', { screen: true });
      await expectTopLayerReceived(session.pages[0], 'last', session.pages[1]);
    } finally {
      test.info().annotations.push({ type: 'diagnostics', description: summarizeDiagnostics(session.diagnostics) });
      await closeContexts(session.contexts);
    }
  });

  test('choosing Low lowers the received video and Video off stops it while audio plays', async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(180_000);

    // A 720p camera, so the sender publishes all three layers.
    const session = await joinParticipants(browser, baseURL!, twoParticipantCount, 'receive-quality-e2e', 'stun+turn', {
      initScript: useHdCanvasCamera,
    });
    const [sender, viewer] = session.pages;

    try {
      await waitForParticipantCount(session.pages, twoParticipantCount);
      await waitForAllConnections(session.pages);
      await waitForHtmlVideoPlayback(session.pages, twoParticipantCount);
      await chooseReceiveQuality(viewer!, 'high');
      await expectTopLayerReceived(sender!, 'first', viewer!);

      // Low: the viewer decodes the sender's quarter-height layer, from its next keyframe.
      await chooseReceiveQuality(viewer!, 'low');
      await expect
        .poll(
          async () => {
            const quarter = (await sender!.evaluate(sentVideoLayers, 'first')).find((layer) => layer.rid === 'q');
            const received = await viewer!.evaluate(receivedVideoHeights);
            return !!quarter?.frameHeight && received.length === 1 && received[0] === quarter.frameHeight;
          },
          { timeout: 30_000 },
        )
        .toBe(true);

      // Video off: no more video packets arrive, while the sender's audio keeps arriving.
      await chooseReceiveQuality(viewer!, 'off');
      await expect
        .poll(
          async () => {
            const before = await viewer!.evaluate(inboundPacketCounts);
            await viewer!.waitForTimeout(2_000);
            const after = await viewer!.evaluate(inboundPacketCounts);
            return { videoStopped: after.video === before.video, audioPlays: after.audio > before.audio };
          },
          { timeout: 30_000 },
        )
        .toEqual({ videoStopped: true, audioPlays: true });
      await expect(
        viewer!.locator('[data-testid="participant-tile"][data-participant-local="false"] [data-participant-avatar]'),
      ).toBeVisible();

      // Back to High: the full-size layer arrives again.
      await chooseReceiveQuality(viewer!, 'high');
      await expectTopLayerReceived(sender!, 'first', viewer!);
    } finally {
      test.info().annotations.push({ type: 'diagnostics', description: summarizeDiagnostics(session.diagnostics) });
      await closeContexts(session.contexts);
    }
  });

  test('Auto receives a low layer for a small tile and the top layer once the tile is large', async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(180_000);

    // A 720p camera, so the sender publishes all three layers.
    const session = await joinParticipants(browser, baseURL!, twoParticipantCount, 'auto-receive-e2e', 'stun+turn', {
      initScript: useHdCanvasCamera,
    });
    const [sender, viewer] = session.pages;

    try {
      await waitForParticipantCount(session.pages, twoParticipantCount);
      await waitForAllConnections(session.pages);
      await waitForHtmlVideoPlayback(session.pages, twoParticipantCount);

      // Pinning yourself puts the other person in the small strip: Auto picks the quarter-height layer.
      await pinTile(viewer!, true);
      await expect
        .poll(
          async () => {
            const quarter = (await sender!.evaluate(sentVideoLayers, 'first')).find((layer) => layer.rid === 'q');
            const received = await viewer!.evaluate(receivedVideoHeights);
            return !!quarter?.frameHeight && received.length === 1 && received[0] === quarter.frameHeight;
          },
          { timeout: 30_000 },
        )
        .toBe(true);

      // Pinning them fills the stage with their tile: Auto picks the full layer again.
      await pinTile(viewer!, false);
      await expectTopLayerReceived(sender!, 'first', viewer!);
    } finally {
      test.info().annotations.push({ type: 'diagnostics', description: summarizeDiagnostics(session.diagnostics) });
      await closeContexts(session.contexts);
    }
  });

  test('turning the camera off releases it and turning it on reaches the other person again', async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(180_000);

    const session = await joinParticipants(browser, baseURL!, twoParticipantCount, 'camera-off-on-e2e');
    const [sender, viewer] = session.pages;

    try {
      await waitForParticipantCount(session.pages, twoParticipantCount);
      await waitForAllConnections(session.pages);
      await waitForHtmlVideoPlayback(session.pages, twoParticipantCount);
      const peerConnectionsBefore = await sender.evaluate(() => window.__openmeetPeerConnections?.length ?? 0);

      await toggleOwnCamera(sender);
      // The camera is stopped, not just disabled, so the device's camera light goes off.
      await expect.poll(() => liveLocalVideoTracks(sender)).toBe(0);
      await expect(viewer.locator(remoteVideoSelector)).toBeHidden();

      await toggleOwnCamera(sender);
      await expect.poll(() => liveLocalVideoTracks(sender)).toBe(1);
      await expect(viewer.locator(remoteVideoSelector)).toBeVisible();
      await waitForHtmlVideoPlayback(session.pages, twoParticipantCount);
      await expectMediaStillFlowing(session.pages, twoParticipantCount - 1);

      // The new camera track went out on the existing connection: no reconnect and no renegotiation.
      expect(await sender.evaluate(() => window.__openmeetPeerConnections?.length ?? 0)).toBe(peerConnectionsBefore);
      await expectNoConnectionErrorDialog(session.pages);
    } finally {
      test.info().annotations.push({ type: 'diagnostics', description: summarizeDiagnostics(session.diagnostics) });
      await closeContexts(session.contexts);
    }
  });

  test('a microphone switch from the chevron menu still reaches the other person', async ({ browser, baseURL }) => {
    test.setTimeout(180_000);

    const session = await joinParticipants(browser, baseURL!, twoParticipantCount, 'mic-switch-e2e');
    const [sender] = session.pages;

    try {
      await waitForParticipantCount(session.pages, twoParticipantCount);
      await waitForAllConnections(session.pages);
      await waitForHtmlVideoPlayback(session.pages, twoParticipantCount);
      const peerConnectionsBefore = await sender.evaluate(() => window.__openmeetPeerConnections?.length ?? 0);

      // Chrome's fake audio offers several inputs, so another microphone is always there.
      const deviceId = await switchOwnDevice(sender, 'audio');
      await expect.poll(() => localDeviceId(sender, 'audio')).toBe(deviceId);
      await expectMediaStillFlowing(session.pages, twoParticipantCount - 1);

      expect(await sender.evaluate(() => window.__openmeetPeerConnections?.length ?? 0)).toBe(peerConnectionsBefore);
      await expectNoConnectionErrorDialog(session.pages);
    } finally {
      test.info().annotations.push({ type: 'diagnostics', description: summarizeDiagnostics(session.diagnostics) });
      await closeContexts(session.contexts);
    }
  });

  test.describe('with two cameras', () => {
    test('a camera switch from the chevron menu still reaches the other person', async ({ browser, baseURL }) => {
      test.setTimeout(180_000);

      const session = await joinParticipants(browser, baseURL!, twoParticipantCount, 'camera-switch-e2e');
      const [sender] = session.pages;

      try {
        await waitForParticipantCount(session.pages, twoParticipantCount);
        await waitForAllConnections(session.pages);
        await waitForHtmlVideoPlayback(session.pages, twoParticipantCount);
        const peerConnectionsBefore = await sender.evaluate(() => window.__openmeetPeerConnections?.length ?? 0);

        const deviceId = await switchOwnDevice(sender, 'video');
        await expect.poll(() => localDeviceId(sender, 'video')).toBe(deviceId);
        await waitForHtmlVideoPlayback(session.pages, twoParticipantCount);
        await expectMediaStillFlowing(session.pages, twoParticipantCount - 1);

        expect(await sender.evaluate(() => window.__openmeetPeerConnections?.length ?? 0)).toBe(peerConnectionsBefore);
        await expectNoConnectionErrorDialog(session.pages);
      } finally {
        test.info().annotations.push({ type: 'diagnostics', description: summarizeDiagnostics(session.diagnostics) });
        await closeContexts(session.contexts);
      }
    });
  });

  test.describe('with a front and a back camera', () => {
    // Like other video calls: only your own preview of the selfie camera is mirrored; others see every camera as it is.
    test('mirrors only your own selfie preview, never what the other person sees', async ({ browser, baseURL }) => {
      test.setTimeout(180_000);

      const session = await joinParticipants(browser, baseURL!, twoParticipantCount, 'camera-mirror-e2e', 'stun+turn', {
        // The second fake camera stands in for a phone's back camera, the first for its selfie camera.
        initScript: () => {
          const settings = MediaStreamTrack.prototype.getSettings;
          MediaStreamTrack.prototype.getSettings = function (this: MediaStreamTrack) {
            const result = settings.call(this);
            if (this.kind !== 'video' || !/fake_device/i.test(this.label)) return result;
            return { ...result, facingMode: /fake_device_1/i.test(this.label) ? 'environment' : 'user' };
          };
        },
      });
      const [sender, receiver] = session.pages;
      const ownVideo = sender.locator('[data-testid="participant-video"][data-participant-local="true"]');
      const senderOnReceiver = receiver.locator(remoteVideoSelector);
      const mirrored = /(^|\s)-scale-x-100(\s|$)/;

      try {
        await waitForParticipantCount(session.pages, twoParticipantCount);
        await waitForAllConnections(session.pages);
        await waitForHtmlVideoPlayback(session.pages, twoParticipantCount);
        await expect(ownVideo).toHaveClass(mirrored);
        await expect(senderOnReceiver).not.toHaveClass(mirrored);

        await switchOwnDevice(sender, 'video');
        await expect(ownVideo).not.toHaveClass(mirrored);
        await expect(senderOnReceiver).not.toHaveClass(mirrored);

        await switchOwnDevice(sender, 'video');
        await expect(ownVideo).toHaveClass(mirrored);
        await expect(senderOnReceiver).not.toHaveClass(mirrored);
      } finally {
        test.info().annotations.push({ type: 'diagnostics', description: summarizeDiagnostics(session.diagnostics) });
        await closeContexts(session.contexts);
      }
    });
  });

  test('transmits and renders audio/video for every participant', async ({ browser, baseURL }) => {
    test.setTimeout(180_000);

    const session = await joinParticipants(browser, baseURL!, participantCount, 'media-e2e');

    try {
      expect(session.pages).toHaveLength(participantCount);
      await waitForParticipantCount(session.pages, participantCount);
      await waitForAllConnections(session.pages);
      await waitForHtmlVideoPlayback(session.pages, participantCount);
      await expectMediaStillFlowing(session.pages, participantCount - 1);
      await session.pages[0].waitForTimeout(20_000);
      await expectMediaStillFlowing(session.pages, participantCount - 1);
      await expectNoConnectionErrorDialog(session.pages);
    } finally {
      await closeContexts(session.contexts);
    }
  });

  const networkModes: { mode: NetworkMode; candidate: RegExp }[] = [
    { mode: 'host', candidate: /^(host|srflx|prflx)\/[a-z]+$/ },
    { mode: 'stun', candidate: /^(host|srflx|prflx|relay)\// },
    { mode: 'turn', candidate: /^relay\/|\+turn-/ },
    { mode: 'stun+turn', candidate: /^(host|srflx|prflx|relay)\// },
  ];

  for (const { mode, candidate } of networkModes) {
    test(`keeps four participants connected over ${mode} networking`, async ({ browser, baseURL }) => {
      test.setTimeout(240_000);

      const session = await joinParticipants(browser, baseURL!, participantCount, `network-${mode}-e2e`, mode);

      try {
        await waitForParticipantCount(session.pages, participantCount);
        await waitForAllConnections(session.pages);
        await waitForHtmlVideoPlayback(session.pages, participantCount);

        const snapshots = await collectSnapshots(session.pages);
        // TURN-only rooms must relay through coturn; every other mode just needs a working selected pair.
        expect(
          snapshots.map((snapshot) => snapshot.candidatePath.local ?? ''),
          'selected local candidate per participant',
        ).toEqual(snapshots.map(() => expect.stringMatching(candidate)));
        test.info().annotations.push({
          type: 'candidate-paths',
          description: snapshots
            .map(
              (snapshot, index) => `p${index + 1} ${snapshot.candidatePath.local} -> ${snapshot.candidatePath.remote}`,
            )
            .join(' | '),
        });

        // Problems reported in real rooms are not immediate, so media is re-checked across a longer window.
        for (let round = 0; round < 4; round += 1) {
          await expectMediaStillFlowing(session.pages, participantCount - 1);
          await session.pages[0].waitForTimeout(10_000);
        }
        await expectNoConnectionErrorDialog(session.pages);
      } finally {
        test.info().annotations.push({ type: 'diagnostics', description: summarizeDiagnostics(session.diagnostics) });
        await closeContexts(session.contexts);
      }
    });
  }

  test('keeps five participants streaming through a long session with a leave and a rejoin', async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(420_000);
    const count = 5;
    const session = await joinParticipants(browser, baseURL!, count, 'soak-e2e');

    try {
      await waitForParticipantCount(session.pages, count);
      await waitForAllConnections(session.pages);
      await waitForHtmlVideoPlayback(session.pages, count);

      for (let round = 0; round < 6; round += 1) {
        await expectMediaStillFlowing(session.pages, count - 1);
        await session.pages[0].waitForTimeout(15_000);
      }

      // The second participant reloads mid-call, the way a dropped user rejoins. The name is remembered for the
      // tab, so the reload enters directly, with mic and camera off.
      await session.pages[1].reload({ waitUntil: 'domcontentloaded' });
      await expect(session.pages[1].getByTestId('participant-video').first()).toBeAttached({ timeout: 30_000 });
      await turnOnMicAndCamera(session.pages[1]);

      await waitForParticipantCount(session.pages, count);
      await waitForAllConnections(session.pages);
      await waitForHtmlVideoPlayback(session.pages, count);
      for (let round = 0; round < 3; round += 1) {
        await expectMediaStillFlowing(session.pages, count - 1);
        await session.pages[0].waitForTimeout(10_000);
      }
      await expectNoConnectionErrorDialog(session.pages);
    } finally {
      test.info().annotations.push({ type: 'diagnostics', description: summarizeDiagnostics(session.diagnostics) });
      await closeContexts(session.contexts);
    }
  });

  test('recovers a participant whose signaling socket drops mid-call', async ({ browser, baseURL }) => {
    test.setTimeout(240_000);
    const count = 3;
    const session = await joinParticipants(browser, baseURL!, count, 'socket-drop-e2e');

    try {
      expect(session.pages).toHaveLength(count);
      await waitForParticipantCount(session.pages, count);
      await waitForAllConnections(session.pages);
      await waitForHtmlVideoPlayback(session.pages, count);

      // A network blip closes the signaling socket; the server drops that participant's peer connection.
      await session.pages[1].evaluate(() => window.__openmeetSockets?.at(-1)?.close());

      await waitForParticipantCount(session.pages, count);
      await waitForAllConnections(session.pages);
      await waitForHtmlVideoPlayback(session.pages, count);
      await expectMediaStillFlowing(session.pages, count - 1);
      await session.pages[0].waitForTimeout(35_000);
      await expectMediaStillFlowing(session.pages, count - 1);
      await expectNoConnectionErrorDialog(session.pages);
    } finally {
      test.info().annotations.push({ type: 'diagnostics', description: summarizeDiagnostics(session.diagnostics) });
      await closeContexts(session.contexts);
    }
  });

  test('removes an abruptly disconnected participant and keeps remaining media flowing', async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(180_000);

    const session = await joinParticipants(browser, baseURL!, 3, 'disconnect-e2e');

    try {
      await waitForParticipantCount(session.pages, 3);
      await waitForAllConnections(session.pages);
      await waitForHtmlVideoPlayback(session.pages, 3);

      await session.contexts[2].close();

      const remainingPages = session.pages.slice(0, 2);
      await waitForParticipantCount(remainingPages, 2);
      await waitForAllConnections(remainingPages);
      await waitForHtmlVideoPlayback(remainingPages, 2);
      await expectMediaStillFlowing(remainingPages, 1);

      for (const [index, page] of remainingPages.entries()) {
        await expect(page.getByTestId('connection-error-dialog'), `participant ${index + 1} error dialog`).toHaveCount(
          0,
        );
      }
    } finally {
      await closeContexts(session.contexts.slice(0, 2));
    }
  });

  test('keeps media alive through a transient disconnected peer state', async ({ browser, baseURL }) => {
    test.setTimeout(180_000);

    const session = await joinParticipants(browser, baseURL!, 2, 'transient-disconnect-e2e');

    try {
      await waitForParticipantCount(session.pages, 2);
      await waitForAllConnections(session.pages);
      await waitForHtmlVideoPlayback(session.pages, 2);

      await forceConnectionState(session.pages[0], 'disconnected');
      await session.pages[0].waitForTimeout(500);

      await expect(session.pages[0].getByTestId('connection-error-dialog')).toHaveCount(0);
      await forceConnectionState(session.pages[0], 'connected');
      await waitForAllConnections(session.pages);
      await waitForHtmlVideoPlayback(session.pages, 2);
      await expectMediaStillFlowing(session.pages, 1);
    } finally {
      await closeContexts(session.contexts);
    }
  });

  test('shows failure dialog and removes stale participant after terminal failure', async ({ browser, baseURL }) => {
    test.setTimeout(180_000);

    const session = await joinParticipants(browser, baseURL!, 2, 'terminal-failure-e2e');

    try {
      await waitForParticipantCount(session.pages, 2);
      await waitForAllConnections(session.pages);
      await waitForHtmlVideoPlayback(session.pages, 2);

      await forceConnectionState(session.pages[0], 'failed');

      await expect(session.pages[0].getByTestId('connection-error-dialog')).toBeVisible({ timeout: 10_000 });
      await expect(session.pages[0].getByText('Connection Lost')).toBeVisible();
      await expect(session.pages[0].getByText('Failed to establish a connection to the meeting')).toBeVisible();
      await expect(session.pages[0].getByTestId('connection-error-leave')).toBeVisible();
      await expect(session.pages[0].getByTestId('connection-error-reload')).toBeVisible();

      await waitForParticipantCount([session.pages[1]], 1);
      await expect(session.pages[1].getByTestId('connection-error-dialog')).toHaveCount(0);

      await session.pages[0].getByTestId('connection-error-leave').click();
      await expect(session.pages[0]).toHaveURL(new URL('/', baseURL!).toString());
    } finally {
      await closeContexts(session.contexts);
    }
  });
});

async function joinParticipants(
  browser: Browser,
  baseURL: string,
  count: number,
  roomPrefix: string,
  network: NetworkMode = 'stun+turn',
  // A known name (a signed-in person, or a guest who gave it before) enters with no dialog at all. Everyone
  // enters with mic and camera off, so most tests turn both on once they are in.
  {
    knownName = false,
    turnOnMedia = true,
    listenOnly = [],
    initScript,
  }: { knownName?: boolean; turnOnMedia?: boolean; listenOnly?: number[]; initScript?: () => void } = {},
): Promise<ParticipantSession> {
  const roomUrl =
    process.env.PLAYWRIGHT_ROOM_URL ?? process.env.OPENMEET_ROOM_URL ?? `${baseURL}/room/${roomPrefix}-${Date.now()}`;
  const contexts: BrowserContext[] = [];
  const pages: Page[] = [];
  const diagnostics: BrowserDiagnostic[] = [];

  for (let index = 0; index < count; index += 1) {
    const context = await browser.newContext({ permissions: ['camera', 'microphone'] });
    contexts.push(context);
    // A participant who refuses the microphone and camera, the way a denied browser prompt rejects.
    if (listenOnly.includes(index)) {
      await context.addInitScript(() => {
        navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));
        const query = navigator.permissions.query.bind(navigator.permissions);
        navigator.permissions.query = (descriptor) =>
          descriptor.name === ('camera' as PermissionName) || descriptor.name === ('microphone' as PermissionName)
            ? Promise.resolve({ state: 'denied' } as PermissionStatus)
            : query(descriptor);
      });
    }
    if (initScript) await context.addInitScript(initScript);
    if (knownName) {
      await context.addInitScript(
        (name: string) => sessionStorage.setItem('participantName', name),
        `User ${index + 1}`,
      );
    }

    await context.addInitScript((mode: NetworkMode) => {
      window.__openmeetPeerConnections = [];
      const OriginalRTCPeerConnection = window.RTCPeerConnection;
      const urlsOf = (server: RTCIceServer) => (Array.isArray(server.urls) ? server.urls : [server.urls]);
      const keepServers = (servers: RTCIceServer[], scheme: RegExp) =>
        servers
          .map((server) => ({ ...server, urls: urlsOf(server).filter((url) => scheme.test(url)) }))
          .filter((server) => server.urls.length > 0);

      const configure = (config: RTCConfiguration = {}): RTCConfiguration => {
        const servers = config.iceServers ?? [];
        if (mode === 'host') return { ...config, iceServers: [] };
        if (mode === 'stun') return { ...config, iceServers: keepServers(servers, /^stuns?:/i) };
        if (mode === 'turn') {
          return { ...config, iceServers: keepServers(servers, /^turns?:/i), iceTransportPolicy: 'relay' };
        }
        return config;
      };

      window.__openmeetSockets = [];
      const OriginalWebSocket = window.WebSocket;
      window.WebSocket = class TrackedWebSocket extends OriginalWebSocket {
        constructor(...args: ConstructorParameters<typeof WebSocket>) {
          super(...args);
          window.__openmeetSockets?.push(this);
        }
      };

      window.RTCPeerConnection = class TrackedRTCPeerConnection extends OriginalRTCPeerConnection {
        constructor(config?: RTCConfiguration) {
          super(configure(config));
          window.__openmeetPeerConnections?.push(this);
        }
      };
    }, network);

    const page = await context.newPage();
    page.on('console', (message) => recordBrowserDiagnostic(diagnostics, index + 1, message.type(), message.text()));
    pages.push(page);
  }

  for (const [index, page] of pages.entries()) {
    await page.goto(roomUrl, { waitUntil: 'domcontentloaded' });
    if (!knownName) await enterName(page, `User ${index + 1}`);
    await expect(page.getByTestId('participant-video').first()).toBeAttached({ timeout: 30_000 });
    if (turnOnMedia && !listenOnly.includes(index)) await turnOnMicAndCamera(page);
  }

  return { contexts, pages, roomUrl, diagnostics };
}

const remoteVideoSelector = '[data-testid="participant-video"]:not([data-participant-local="true"])';

async function enterName(page: Page, name: string) {
  await page.locator('#participant-name').fill(name);
  await expect(page.getByRole('button', { name: 'Join Meeting' })).toBeEnabled({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Join Meeting' }).click();
}

async function turnOnMicAndCamera(page: Page) {
  const mic = page.locator('[data-media-control="audio"] [data-media-toggle]');
  const camera = page.locator('[data-media-control="video"] [data-media-toggle]');
  if ((await mic.getAttribute('data-media-off')) === 'true') await mic.click();
  if ((await camera.getAttribute('data-media-off')) === 'true') await toggleOwnCamera(page);
  await expect(mic).toHaveAttribute('data-media-off', 'false');
  await expect(camera).toHaveAttribute('data-media-off', 'false');
}

/** Turning the camera on for the first time on a device goes through the camera preview. */
async function toggleOwnCamera(page: Page) {
  const toggle = page.locator('[data-media-control="video"] [data-media-toggle]');
  const turningOn = (await toggle.getAttribute('data-media-off')) === 'true';
  await toggle.click();
  if (!turningOn) return;
  const confirm = page.locator('[data-camera-preview-confirm]');
  await expect(confirm.or(page.locator('[data-media-control="video"] [data-media-off="false"]'))).toBeVisible();
  if (await confirm.isVisible()) await confirm.click();
}

/** Picks a device other than the active one from the split button's Source submenu; returns the device ID. */
async function switchOwnDevice(page: Page, kind: 'audio' | 'video') {
  await page.locator(`[data-media-control="${kind}"] [data-media-menu-trigger]`).click();
  await page.locator('[data-media-options] [data-media-source-menu]').hover();
  const option = page.locator('[data-media-source-options] [data-device-option][data-state="unchecked"]').first();
  const deviceId = await option.getAttribute('data-device-option');
  await option.click();
  await page.keyboard.press('Escape');
  return deviceId;
}

async function localDeviceId(page: Page, kind: 'audio' | 'video') {
  return page.evaluate((trackKind) => {
    const video = document.querySelector<HTMLVideoElement>(
      '[data-testid="participant-video"][data-participant-local="true"]',
    );
    const stream = video?.srcObject instanceof MediaStream ? video.srcObject : null;
    const track = trackKind === 'audio' ? stream?.getAudioTracks()[0] : stream?.getVideoTracks()[0];
    return track?.getSettings().deviceId ?? null;
  }, kind);
}

async function liveLocalVideoTracks(page: Page) {
  return page.evaluate(() => {
    const video = document.querySelector<HTMLVideoElement>(
      '[data-testid="participant-video"][data-participant-local="true"]',
    );
    const stream = video?.srcObject instanceof MediaStream ? video.srcObject : null;
    return stream?.getVideoTracks().filter((track) => track.readyState === 'live').length ?? 0;
  });
}

async function waitForParticipantCount(pages: Page[], expectedParticipants: number) {
  await Promise.all(
    pages.map(async (page) => {
      await expect(page.getByTestId('participant-tile')).toHaveCount(expectedParticipants, { timeout: 60_000 });
      await expect(page.getByTestId('participant-video')).toHaveCount(expectedParticipants, { timeout: 60_000 });
    }),
  );
}

async function waitForAllConnections(pages: Page[]) {
  await Promise.all(
    pages.map((page) =>
      page.waitForFunction(
        () => {
          const pc = window.__openmeetPeerConnections?.at(-1);
          return (
            pc?.connectionState === 'connected' &&
            pc.iceConnectionState === 'connected' &&
            pc.signalingState === 'stable'
          );
        },
        null,
        { timeout: 60_000 },
      ),
    ),
  );
}

async function waitForHtmlVideoPlayback(pages: Page[], expectedParticipants: number) {
  await Promise.all(
    pages.map((page) =>
      page.waitForFunction(
        (count) => {
          const videos = Array.from(document.querySelectorAll<HTMLVideoElement>('[data-testid="participant-video"]'));
          const remoteVideos = videos.filter((video) => video.dataset.participantLocal !== 'true');

          return (
            videos.length === count &&
            remoteVideos.length === count - 1 &&
            remoteVideos.every((video) => {
              const stream = video.srcObject instanceof MediaStream ? video.srcObject : null;
              return (
                stream !== null &&
                stream.getAudioTracks().some((track) => track.readyState === 'live') &&
                stream.getVideoTracks().some((track) => track.readyState === 'live') &&
                video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
                video.videoWidth > 0 &&
                video.videoHeight > 0
              );
            })
          );
        },
        expectedParticipants,
        { timeout: 60_000 },
      ),
    ),
  );
}

async function expectMediaStillFlowing(pages: Page[], expectedRemoteCount: number) {
  const before = await collectSnapshots(pages);
  await pages[0].waitForTimeout(5_000);
  const after = await collectSnapshots(pages);

  for (let index = 0; index < after.length; index += 1) {
    const snapshot = after[index];
    const previous = before[index];

    expect(snapshot.connectionState, `participant ${index + 1} peer connection`).toBe('connected');
    expect(snapshot.iceConnectionState, `participant ${index + 1} ICE connection`).toBe('connected');
    expect(snapshot.signalingState, `participant ${index + 1} signaling`).toBe('stable');

    expect(snapshot.outbound.audio, `participant ${index + 1} outbound audio stream count`).toBeGreaterThanOrEqual(1);
    expect(snapshot.outbound.video, `participant ${index + 1} outbound video stream count`).toBeGreaterThanOrEqual(1);
    expect(snapshot.inbound.audio, `participant ${index + 1} inbound audio stream count`).toBeGreaterThanOrEqual(
      expectedRemoteCount,
    );
    expect(snapshot.inbound.video, `participant ${index + 1} inbound video stream count`).toBeGreaterThanOrEqual(
      expectedRemoteCount,
    );

    expect(snapshot.outbound.audioPackets, `participant ${index + 1} outbound audio packets`).toBeGreaterThan(
      previous.outbound.audioPackets,
    );
    expect(snapshot.outbound.videoPackets, `participant ${index + 1} outbound video packets`).toBeGreaterThan(
      previous.outbound.videoPackets,
    );
    expect(snapshot.inbound.audioPackets, `participant ${index + 1} inbound audio packets`).toBeGreaterThan(
      previous.inbound.audioPackets,
    );
    expect(snapshot.inbound.videoPackets, `participant ${index + 1} inbound video packets`).toBeGreaterThan(
      previous.inbound.videoPackets,
    );

    expect(snapshot.videos, `participant ${index + 1} rendered video elements`).toHaveLength(expectedRemoteCount + 1);

    const remoteVideos = snapshot.videos.filter((video) => !video.isLocal);
    const previousRemoteVideos = previous.videos.filter((video) => !video.isLocal);
    expect(remoteVideos, `participant ${index + 1} remote video elements`).toHaveLength(expectedRemoteCount);

    for (let videoIndex = 0; videoIndex < remoteVideos.length; videoIndex += 1) {
      const video = remoteVideos[videoIndex];
      const previousVideo = previousRemoteVideos[videoIndex];
      const frameCountIncreased =
        video.totalVideoFrames !== null &&
        previousVideo.totalVideoFrames !== null &&
        video.totalVideoFrames > previousVideo.totalVideoFrames;

      expect(video.hasStream, `participant ${index + 1} remote video ${videoIndex + 1} has stream`).toBe(true);
      expect(
        video.liveAudioTracks,
        `participant ${index + 1} remote video ${videoIndex + 1} live audio tracks`,
      ).toBeGreaterThan(0);
      expect(
        video.liveVideoTracks,
        `participant ${index + 1} remote video ${videoIndex + 1} live tracks`,
      ).toBeGreaterThan(0);
      expect(
        video.readyState,
        `participant ${index + 1} remote video ${videoIndex + 1} readyState`,
      ).toBeGreaterThanOrEqual(haveCurrentData);
      expect(video.videoWidth, `participant ${index + 1} remote video ${videoIndex + 1} width`).toBeGreaterThan(0);
      expect(video.videoHeight, `participant ${index + 1} remote video ${videoIndex + 1} height`).toBeGreaterThan(0);
      expect(
        frameCountIncreased || video.currentTime > previousVideo.currentTime,
        `participant ${index + 1} remote video ${videoIndex + 1} rendered new frames`,
      ).toBe(true);
    }
  }
}

async function forceConnectionState(page: Page, state: RTCPeerConnectionState) {
  await page.evaluate((forcedState) => {
    const pc = window.__openmeetPeerConnections?.at(-1);
    if (!pc) {
      throw new Error('No tracked peer connection');
    }

    Object.defineProperty(pc, 'connectionState', {
      configurable: true,
      get: () => forcedState,
    });

    pc.onconnectionstatechange?.(new Event('connectionstatechange'));
    pc.dispatchEvent(new Event('connectionstatechange'));
  }, state);
}

/** Replaces each captured camera with an animated 1280x720 canvas; the microphone stays the fake one. */
function useHdCanvasCamera() {
  const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (constraints) => {
    const stream = await getUserMedia(constraints);
    if (!constraints?.video) return stream;
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    const context = canvas.getContext('2d')!;
    let frame = 0;
    setInterval(() => {
      frame += 1;
      context.fillStyle = `hsl(${frame % 360} 70% 50%)`;
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = 'white';
      context.fillRect((frame * 8) % canvas.width, 300, 120, 120);
    }, 33);
    for (const track of stream.getVideoTracks()) {
      track.stop();
      stream.removeTrack(track);
    }
    stream.addTrack(canvas.captureStream(30).getVideoTracks()[0]!);
    return stream;
  };
}

/**
 * Simulcast layers a connection is sending, by RID, with the height each one is encoded at. `first` is the camera
 * connection; `last` is a screen share, which connects after it.
 */
async function sentVideoLayers(which: 'first' | 'last') {
  const connected = (window.__openmeetPeerConnections ?? []).filter((pc) => pc.connectionState === 'connected');
  const pc = which === 'first' ? connected[0] : connected.at(-1);
  const layers: { rid: string; frameHeight: number }[] = [];
  (await pc?.getStats())?.forEach((stat) => {
    const rtp = stat as RTCOutboundRtpStreamStats & { rid?: string };
    if (stat.type === 'outbound-rtp' && rtp.kind === 'video' && (rtp.framesEncoded ?? 0) > 0) {
      layers.push({ rid: rtp.rid ?? '', frameHeight: rtp.frameHeight ?? 0 });
    }
  });
  return layers.sort((a, b) => a.rid.localeCompare(b.rid));
}

/** Heights of the remote videos this participant is decoding. */
async function receivedVideoHeights() {
  const pc = window.__openmeetPeerConnections?.find((candidate) => candidate.connectionState === 'connected');
  const heights: number[] = [];
  (await pc?.getStats())?.forEach((stat) => {
    const rtp = stat as RTCInboundRtpStreamStats;
    if (stat.type === 'inbound-rtp' && rtp.kind === 'video' && (rtp.framesDecoded ?? 0) > 0) {
      heights.push(rtp.frameHeight ?? 0);
    }
  });
  return heights;
}

/** Picks a receive quality from the other person's tile menu (a right-click on their camera or screen share tile). */
async function chooseReceiveQuality(
  page: Page,
  quality: 'auto' | 'high' | 'medium' | 'low' | 'off',
  { screen = false }: { screen?: boolean } = {},
) {
  await page
    .locator(
      `[data-testid="participant-tile"][data-participant-local="false"][data-screen-share="${screen}"] [data-participant-surface]`,
    )
    .first()
    .click({ button: 'right' });
  await page.locator('[data-receive-quality-menu]').click();
  await page.locator(`[data-receive-quality="${quality}"]`).click();
  await expect(page.locator('[data-receive-quality]').first()).toBeHidden();
}

/** Pins your own tile or the other person's from the tile's right-click menu. */
async function pinTile(page: Page, local: boolean) {
  await page
    .locator(`[data-testid="participant-tile"][data-participant-local="${local}"] [data-participant-surface]`)
    .first()
    .click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Pin / }).click();
  await expect(page.getByRole('menuitem', { name: /^Pin / })).toBeHidden();
}

/** RTP packets received so far by kind, over the connected peer connection. */
async function inboundPacketCounts() {
  const pc = window.__openmeetPeerConnections?.find((candidate) => candidate.connectionState === 'connected');
  const counts = { audio: 0, video: 0 };
  (await pc?.getStats())?.forEach((stat) => {
    const rtp = stat as RTCInboundRtpStreamStats;
    if (stat.type === 'inbound-rtp' && (rtp.kind === 'audio' || rtp.kind === 'video')) {
      counts[rtp.kind] += rtp.packetsReceived ?? 0;
    }
  });
  return counts;
}

/** The receiver decodes the sender's full-size layer, which is taller than its half-height layer. */
async function expectTopLayerReceived(sender: Page, which: 'first' | 'last', receiver: Page) {
  await expect
    .poll(
      async () => {
        const layers = await sender.evaluate(sentVideoLayers, which);
        const full = layers.find((layer) => layer.rid === 'f')?.frameHeight ?? 0;
        const half = layers.find((layer) => layer.rid === 'h')?.frameHeight ?? 0;
        const received = await receiver.evaluate(receivedVideoHeights);
        return full > half && received.includes(full);
      },
      { timeout: 30_000 },
    )
    .toBe(true);
}

async function collectSnapshots(pages: Page[]): Promise<MediaSnapshot[]> {
  return Promise.all(pages.map((page) => page.evaluate(collectMediaSnapshot)));
}

async function collectMediaSnapshot(): Promise<MediaSnapshot> {
  const createRtpSummary = (): RtpSummary => ({
    audio: 0,
    video: 0,
    audioPackets: 0,
    videoPackets: 0,
    audioBytes: 0,
    videoBytes: 0,
  });

  const pc = window.__openmeetPeerConnections?.at(-1) ?? null;
  const stats = pc ? await pc.getStats() : new Map<string, RTCStats>();
  const inbound = createRtpSummary();
  const outbound = createRtpSummary();
  const candidates = new Map<string, string>();
  let selectedPair: { localCandidateId?: string; remoteCandidateId?: string } | null = null;

  stats.forEach((stat) => {
    if (stat.type === 'local-candidate' || stat.type === 'remote-candidate') {
      const candidate = stat as RTCStats & { candidateType?: string; protocol?: string; relayProtocol?: string };
      // A relayed local candidate can surface as prflx when coturn's advertised address differs from the one
      // the SFU sees, so relaying is marked from relayProtocol rather than the candidate type alone.
      const relayed = candidate.relayProtocol ? `+turn-${candidate.relayProtocol}` : '';
      candidates.set(stat.id, `${candidate.candidateType ?? 'unknown'}/${candidate.protocol ?? 'unknown'}${relayed}`);
    }
    if (stat.type === 'transport') {
      const transport = stat as RTCStats & { selectedCandidatePairId?: string };
      const pair = transport.selectedCandidatePairId ? stats.get(transport.selectedCandidatePairId) : null;
      if (pair) selectedPair = pair as typeof selectedPair;
    }
  });

  stats.forEach((stat) => {
    if (stat.type !== 'inbound-rtp' && stat.type !== 'outbound-rtp') {
      return;
    }

    const rtp = stat as RTCInboundRtpStreamStats & RTCOutboundRtpStreamStats & { mediaType?: string };
    const kind = rtp.kind ?? rtp.mediaType;
    const summary = stat.type === 'inbound-rtp' ? inbound : outbound;

    if (kind === 'audio') {
      summary.audio += 1;
      summary.audioPackets += rtp.packetsReceived ?? rtp.packetsSent ?? 0;
      summary.audioBytes += rtp.bytesReceived ?? rtp.bytesSent ?? 0;
    }

    if (kind === 'video') {
      summary.video += 1;
      summary.videoPackets += rtp.packetsReceived ?? rtp.packetsSent ?? 0;
      summary.videoBytes += rtp.bytesReceived ?? rtp.bytesSent ?? 0;
    }
  });

  const pair = selectedPair as { localCandidateId?: string; remoteCandidateId?: string } | null;
  return {
    candidatePath: {
      local: pair?.localCandidateId ? (candidates.get(pair.localCandidateId) ?? null) : null,
      remote: pair?.remoteCandidateId ? (candidates.get(pair.remoteCandidateId) ?? null) : null,
    },
    connectionState: pc?.connectionState ?? null,
    iceConnectionState: pc?.iceConnectionState ?? null,
    signalingState: pc?.signalingState ?? null,
    inbound,
    outbound,
    videos: Array.from(document.querySelectorAll<HTMLVideoElement>('[data-testid="participant-video"]')).map(
      (video) => {
        const stream = video.srcObject instanceof MediaStream ? video.srcObject : null;
        const playbackQuality = 'getVideoPlaybackQuality' in video ? video.getVideoPlaybackQuality() : null;

        return {
          isLocal: video.dataset.participantLocal === 'true',
          readyState: video.readyState,
          videoWidth: video.videoWidth,
          videoHeight: video.videoHeight,
          currentTime: video.currentTime,
          totalVideoFrames: playbackQuality?.totalVideoFrames ?? null,
          hasStream: stream !== null,
          liveAudioTracks: stream?.getAudioTracks().filter((track) => track.readyState === 'live').length ?? 0,
          liveVideoTracks: stream?.getVideoTracks().filter((track) => track.readyState === 'live').length ?? 0,
        };
      },
    ),
  };
}

async function expectNoConnectionErrorDialog(pages: Page[]) {
  await Promise.all(
    pages.map(async (page, index) => {
      await expect(page.getByTestId('connection-error-dialog'), `participant ${index + 1} error dialog`).toHaveCount(0);
    }),
  );
}

function recordBrowserDiagnostic(diagnostics: BrowserDiagnostic[], participant: number, type: string, text: string) {
  if (!diagnosticTags.some((tag) => text.includes(tag)) || unsafeDiagnosticPattern.test(text)) {
    return;
  }

  diagnostics.push({
    participant,
    type,
    text: text.replace(/\s+/g, ' ').slice(0, 240),
  });
}

function summarizeDiagnostics(diagnostics: BrowserDiagnostic[]) {
  const recentDiagnostics = diagnostics.slice(-30);

  if (recentDiagnostics.length === 0) {
    return 'No tagged client diagnostics captured.';
  }

  return recentDiagnostics.map((entry) => `p${entry.participant}:${entry.type}:${entry.text}`).join(' | ');
}

async function closeContexts(contexts: BrowserContext[]) {
  await Promise.all(contexts.map((context) => context.close().catch(() => {})));
}
