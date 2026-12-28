import type { FocusEvent, MouseEvent } from "react";

/** The field this tap enters, from mousedown to click; null when it already had the focus. */
let entering: HTMLInputElement | null = null;

/**
 * Entering a number field selects the whole number, so typing replaces it
 * (#93); a second tap in it places the cursor as usual.
 *
 * Focus alone covers the keyboard's Next key. A browser may drop that
 * selection when the finger lifts, so the tap that enters selects again at
 * its end. Chromium then keeps the selection through the second tap, so that
 * one clears it before the browser places the cursor. On a phone `mousedown`
 * comes only with a finished tap, so scrolling from a field changes nothing.
 */
export const selectOnEntry = {
  onMouseDown(event: MouseEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const { length } = input.value;
    entering = document.activeElement === input ? null : input;
    if (!entering && input.selectionStart === 0 && input.selectionEnd === length) {
      input.setSelectionRange(length, length);
    }
  },
  onFocus(event: FocusEvent<HTMLInputElement>) {
    event.currentTarget.select();
  },
  onClick(event: MouseEvent<HTMLInputElement>) {
    if (entering === event.currentTarget) event.currentTarget.select();
    entering = null;
  },
};
