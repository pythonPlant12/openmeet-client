import { describe, expect, it } from 'vitest';

import { useOverlayFocusReturn } from '../overlay-focus';

function closeEvent() {
  return new Event('closeAutoFocus', { cancelable: true });
}

describe('useOverlayFocusReturn', () => {
  it('keeps focus off the trigger when the overlay was opened with a pointer, even if a key closes it', () => {
    const focusReturn = useOverlayFocusReturn();
    document.dispatchEvent(new PointerEvent('pointerdown'));
    focusReturn.onOpenAutoFocus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));

    const event = closeEvent();
    focusReturn.onCloseAutoFocus(event);

    expect(event.defaultPrevented).toBe(true);
  });

  it('returns focus to the trigger when the overlay was opened from the keyboard', () => {
    const focusReturn = useOverlayFocusReturn();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    focusReturn.onOpenAutoFocus();
    document.dispatchEvent(new PointerEvent('pointerdown'));

    const event = closeEvent();
    focusReturn.onCloseAutoFocus(event);

    expect(event.defaultPrevented).toBe(false);
  });

  it('does not count a bare modifier press as keyboard use', () => {
    const focusReturn = useOverlayFocusReturn();
    document.dispatchEvent(new PointerEvent('pointerdown'));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' }));
    focusReturn.onOpenAutoFocus();

    const event = closeEvent();
    focusReturn.onCloseAutoFocus(event);

    expect(event.defaultPrevented).toBe(true);
  });
});
