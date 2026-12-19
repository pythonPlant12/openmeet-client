// Reka overlays (menus, dialogs, sheets, popovers) return focus to the element that opened them when they close.
// When the close is a key press, such as Escape or Enter, the browser counts that returned focus as keyboard focus
// and draws a focus ring around a list row or button the user only clicked or right-clicked. So focus goes back
// only when the overlay was opened from the keyboard, where keyboard users need it to keep their place; an overlay
// opened by mouse, pen, or touch leaves focus where the close put it.

type InputModality = 'pointer' | 'keyboard';

let lastModality: InputModality = 'pointer';
let isListening = false;

function listenForModality() {
  if (isListening || typeof document === 'undefined') return;
  isListening = true;
  // Capture phase, so a handler that stops propagation cannot hide the input.
  document.addEventListener('pointerdown', () => (lastModality = 'pointer'), { capture: true, passive: true });
  document.addEventListener(
    'keydown',
    (event) => {
      // Shortcuts such as Cmd+K open overlays from the keyboard too, but a bare modifier press is not navigation.
      if (!['Meta', 'Control', 'Alt', 'Shift'].includes(event.key)) lastModality = 'keyboard';
    },
    { capture: true },
  );
}

/**
 * Handlers for an overlay content's `open-auto-focus` and `close-auto-focus` events. Every overlay wrapper in
 * `components/ui` uses them, and so must any overlay built on Reka content directly.
 */
export function useOverlayFocusReturn() {
  listenForModality();
  let openedWith: InputModality = lastModality;
  return {
    onOpenAutoFocus: () => {
      openedWith = lastModality;
    },
    onCloseAutoFocus: (event: Event) => {
      if (openedWith === 'pointer') event.preventDefault();
    },
  };
}
