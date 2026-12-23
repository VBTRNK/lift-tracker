// One logger at a time edits the draft on this device (ADR-013). localStorage
// has no compare-and-write, so two tabs that change the same revision at the
// same moment would both pass the check in `writeDraft`, and the later write
// would drop the other's, a checked set included. Browser-only.

import { hasUnstoredDraft } from "./draft-storage.ts";

/** How often a tab in view asks again while another one is editing. */
const ASK_MS = 500;
/** How long another tab may take to hand the workout over before this one says so. */
export const HANDOVER_PATIENCE_MS = 1000;

export interface Editor {
  /** This tab edits, or may discard, from now on; the other's last write is done. */
  onHeld: () => void;
  /** This tab stops editing: a newer tab `asked` for it, or the browser is about to freeze this one. */
  onLost: (asked: boolean) => void;
  /** Asked before that, also after the logger closed: stores what is only in this tab. False keeps the editing here. */
  mayLetGo: () => boolean;
  /** This tab runs again after the browser froze it, and may ask again. */
  onResume: () => void;
}

interface Hold {
  name: string;
  editor: Editor;
  /** Frees the lock; null while this tab doesn't have it. */
  release: (() => void) | null;
  end: () => void;
}

const lockName = (userId: string) => `lift-tracker:editing:${userId}`;

/** The hold of a logger that closed with a workout the phone refused to store. */
let kept: Hold | null = null;

/**
 * Asks for the editing, which goes to the tab opened last. It is never taken:
 * a tab that hangs may be halfway through a write, which would then land over
 * the next tab's. So the other tab lets go between two of its own changes,
 * once its latest version is stored, or loses the lock by closing. A tab in
 * the background does the same before the browser freezes it, as it can't
 * answer after that, and asks again when it wakes.
 * Returns what gives it up. A browser without locks edits unguarded.
 */
export function editDraft(userId: string, editor: Editor): () => void {
  if (!("locks" in navigator)) {
    editor.onHeld();
    return () => {};
  }
  const name = lockName(userId);
  if (kept?.name === name) {
    const hold = kept;
    kept = null;
    hold.editor = editor;
    editor.onHeld();
    return () => close(hold);
  }

  const channel = new BroadcastChannel(name);
  const closed = new AbortController();
  // A tab in the background doesn't take the workout from the one in use.
  const ask = () => {
    if (document.visibilityState === "visible") channel.postMessage("next");
  };
  const asking = setInterval(ask, ASK_MS);
  /** False while this tab is the only one that has its latest version. */
  const letGo = (asked: boolean) => {
    if (!hold.editor.mayLetGo()) return false;
    hold.editor.onLost(asked);
    hold.end();
    return true;
  };
  const onFreeze = () => {
    if (!hold.release) hold.end();
    else if (!letGo(false)) return;
    document.addEventListener("resume", () => hold.editor.onResume(), { once: true });
  };
  const hold: Hold = {
    name,
    editor,
    release: null,
    end() {
      if (kept === hold) kept = null;
      document.removeEventListener("freeze", onFreeze);
      clearInterval(asking);
      channel.close();
      closed.abort();
      hold.release?.();
      hold.release = null;
    },
  };
  const edit = () =>
    new Promise<void>((resolve) => {
      if (closed.signal.aborted) return resolve();
      hold.release = resolve;
      clearInterval(asking);
      channel.onmessage = () => letGo(true);
      editor.onHeld();
    });
  document.addEventListener("freeze", onFreeze);
  ask();
  // Rejects only when this logger closes before its turn.
  navigator.locks.request(name, { signal: closed.signal }, edit).catch(() => {});
  return () => close(hold);
}

/** The logger closes. Its page keeps the editing while the phone lacks its latest version. */
function close(hold: Hold): void {
  hold.editor = { ...hold.editor, onLost: () => {}, onResume: () => {} };
  if (hold.release && hasUnstoredDraft()) kept = hold;
  else hold.end();
}

/**
 * Runs `change` under the same lock, for a page that doesn't have it. It waits
 * until nobody edits, without asking: the tab in use keeps the workout. A page
 * that closes first never runs it; a frozen one gives up its place, so that it
 * is in nobody's way, and queues again when it wakes.
 */
export function whenNobodyEdits(userId: string, change: () => void): void {
  if (!("locks" in navigator)) return change();
  const frozen = new AbortController();
  const onFreeze = () => {
    frozen.abort();
    document.addEventListener("resume", () => whenNobodyEdits(userId, change), { once: true });
  };
  document.addEventListener("freeze", onFreeze, { once: true });
  const run = () => {
    if (frozen.signal.aborted) return;
    document.removeEventListener("freeze", onFreeze);
    change();
  };
  // Rejects only when the page freezes before its turn.
  navigator.locks.request(lockName(userId), { signal: frozen.signal }, run).catch(() => {});
}
