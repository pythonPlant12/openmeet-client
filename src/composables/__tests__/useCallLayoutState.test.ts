import { afterEach, describe, expect, it, vi } from 'vitest';
import { effectScope } from 'vue';

import { useActiveCallLayout, useCallLayoutState } from '@/composables/useCallLayoutState';
import { playHaptic } from '@/services/haptics';

vi.mock('@/services/haptics', () => ({ playHaptic: vi.fn() }));

afterEach(() => {
  useActiveCallLayout().reset();
  vi.clearAllMocks();
});

/** One mounted call surface (the call screen in the page, or the popout's view) for as long as it shows. */
function mountCallSurface() {
  const scope = effectScope();
  const layout = scope.run(() => useActiveCallLayout())!;
  return { layout, unmount: () => scope.stop() };
}

describe('useCallLayoutState', () => {
  it('pins on a tile tap and unpins back to the previous layout, with a selection haptic each time', () => {
    const layout = useCallLayoutState();
    layout.setViewMode('grid');
    vi.clearAllMocks();

    layout.togglePin('ada');
    expect(layout.viewMode.value).toBe('speaker');
    expect(layout.pinnedParticipantId.value).toBe('ada');
    expect(playHaptic).toHaveBeenLastCalledWith('selection');

    layout.togglePin('ada');
    expect(layout.viewMode.value).toBe('grid');
    expect(layout.pinnedParticipantId.value).toBeNull();
    expect(playHaptic).toHaveBeenCalledTimes(2);
  });

  it('plays a selection haptic for a layout change, and none when the choice is unchanged', () => {
    const layout = useCallLayoutState();
    layout.setViewMode('speaker');
    expect(playHaptic).toHaveBeenCalledWith('selection');
    layout.setViewMode('speaker');
    expect(playHaptic).toHaveBeenCalledTimes(1);
  });

  it('follows a new screen share without a haptic, unless the person pinned someone', () => {
    const layout = useCallLayoutState();
    layout.setViewMode('grid');
    vi.clearAllMocks();

    layout.followScreenShare();
    expect(layout.viewMode.value).toBeNull();

    layout.togglePin('ada');
    vi.clearAllMocks();
    layout.followScreenShare();
    expect(layout.pinnedParticipantId.value).toBe('ada');
    expect(playHaptic).not.toHaveBeenCalled();
  });

  it('drops the pin of someone who left without a haptic', () => {
    const layout = useCallLayoutState();
    layout.togglePin('ada');
    vi.clearAllMocks();

    layout.keepPinAmong(['me', 'bob']);
    expect(layout.pinnedParticipantId.value).toBeNull();
    expect(layout.viewMode.value).toBeNull();
    expect(playHaptic).not.toHaveBeenCalled();
  });

  it('shares one layout between the call screen and the mini call until the call resets it', () => {
    const callScreen = useActiveCallLayout();
    const miniCall = useActiveCallLayout();
    callScreen.setViewMode('speaker');
    miniCall.togglePin('ada');
    expect(miniCall.viewMode.value).toBe('speaker');
    expect(callScreen.pinnedParticipantId.value).toBe('ada');

    callScreen.reset();
    expect(miniCall.viewMode.value).toBeNull();
    expect(miniCall.pinnedParticipantId.value).toBeNull();
  });

  it('restores the full screen view, the layout, and the pin after a popout round trip', () => {
    const callScreen = mountCallSurface();
    callScreen.layout.setViewMode('grid');
    callScreen.layout.togglePin('ada');
    callScreen.layout.toggleFullscreen();
    // Popping out collapses the call: the call screen goes away and the popout shows the call.
    callScreen.unmount();
    const popout = mountCallSurface();
    expect(popout.layout.pinnedParticipantId.value).toBe('ada');

    // Returning closes the popout and opens the call screen again.
    popout.unmount();
    const returned = mountCallSurface();
    expect(returned.layout.isFullscreen.value).toBe(true);
    expect(returned.layout.viewMode.value).toBe('speaker');
    expect(returned.layout.pinnedParticipantId.value).toBe('ada');
    returned.layout.togglePin('ada');
    expect(returned.layout.viewMode.value).toBe('grid');
  });

  it('drops a pin on someone who left while the call floated, and the automatic layout takes over', () => {
    const callScreen = mountCallSurface();
    callScreen.layout.togglePin('ada');
    callScreen.unmount();
    // Ada leaves while the call shows in the always-on-top window.
    const floating = mountCallSurface();
    floating.layout.keepPinAmong(['me', 'bob']);
    floating.unmount();

    const returned = mountCallSurface();
    expect(returned.layout.pinnedParticipantId.value).toBeNull();
    expect(returned.layout.viewMode.value).toBeNull();
  });

  it('starts the next call in the automatic layout, out of the full screen view', () => {
    const callScreen = mountCallSurface();
    callScreen.layout.setViewMode('speaker');
    callScreen.layout.togglePin('ada');
    callScreen.layout.toggleFullscreen();
    callScreen.layout.reset();
    callScreen.unmount();

    const nextCall = mountCallSurface();
    expect(nextCall.layout.isFullscreen.value).toBe(false);
    expect(nextCall.layout.viewMode.value).toBeNull();
    expect(nextCall.layout.pinnedParticipantId.value).toBeNull();
  });

  it('keeps nothing across a reload', async () => {
    const callScreen = mountCallSurface();
    callScreen.layout.setViewMode('speaker');
    callScreen.layout.toggleFullscreen();
    vi.resetModules();
    const reloaded = await import('@/composables/useCallLayoutState');
    const layout = reloaded.useActiveCallLayout();
    expect(layout.isFullscreen.value).toBe(false);
    expect(layout.viewMode.value).toBeNull();
  });
});
