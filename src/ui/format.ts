export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const seconds = s % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function downloadTextFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 500);
}

export function pickTextFile(accept = '.json,.scw.json,application/json,text/plain'): Promise<string | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.style.display = 'none';
    let settled = false;

    const finish = (val: string | null) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(val);
    };

    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) {
        finish(null);
        return;
      }
      try {
        const text = await file.text();
        finish(text);
      } catch {
        finish(null);
      }
    });

    input.addEventListener('cancel', () => finish(null));
    document.body.appendChild(input);
    input.click();
  });
}

interface DismissibleModalElement extends HTMLDivElement {
  __dismissModal?: () => void;
}

export function registerModalCleanup(backdrop: HTMLDivElement, onDismiss: () => void): void {
  (backdrop as DismissibleModalElement).__dismissModal = onDismiss;
}

export function dismissAllOpenModals(): boolean {
  const modals = Array.from(
    document.querySelectorAll<DismissibleModalElement>('.modal-backdrop'),
  );
  if (modals.length === 0) return false;
  for (const m of modals) {
    if (m.__dismissModal) {
      m.__dismissModal();
    } else {
      m.remove();
    }
  }
  return true;
}

/**
 * Dismisses a modal only when both pointerdown and click happened directly on the backdrop
 * after the modal was mounted (prevents ghost-click dismissal on mobile touchscreens
 * and accidental dismissal when dragging out of a modal card).
 */
export function bindBackdropDismiss(
  backdrop: HTMLDivElement,
  onDismiss: () => void,
  minOpenMs = 0,
): void {
  const openedAt = performance.now();
  let pointerDownOnBackdrop = false;

  backdrop.addEventListener('pointerdown', (e) => {
    pointerDownOnBackdrop = e.target === backdrop;
  });
  backdrop.addEventListener('pointercancel', () => {
    pointerDownOnBackdrop = false;
  });
  backdrop.addEventListener('click', (e) => {
    const elapsed = performance.now() - openedAt;
    if (e.target === backdrop && pointerDownOnBackdrop && elapsed >= minOpenMs) {
      pointerDownOnBackdrop = false;
      onDismiss();
      return;
    }
    pointerDownOnBackdrop = false;
  });
}

/**
 * Suppresses synthetic touch-to-click ("ghost click") events on fast-tap buttons
 * whose action already fired synchronously inside pointerdown.
 */
export function suppressTouchGhostClick(el: HTMLElement): void {
  el.addEventListener(
    'touchend',
    (e) => {
      if (e.cancelable) e.preventDefault();
    },
    { passive: false },
  );
}

const activePointers = new Set<number>();
const pointerReleaseWaiters: Array<() => void> = [];
let pointerTrackerInstalled = false;

function ensurePointerTracker(): void {
  if (pointerTrackerInstalled || typeof window === 'undefined') return;
  pointerTrackerInstalled = true;

  const onDown = (e: PointerEvent) => {
    activePointers.add(e.pointerId);
  };
  const onRelease = (e: PointerEvent) => {
    activePointers.delete(e.pointerId);
    if (activePointers.size === 0 && pointerReleaseWaiters.length > 0) {
      const waiters = pointerReleaseWaiters.splice(0);
      setTimeout(() => {
        for (const fn of waiters) fn();
      }, 50);
    }
  };

  window.addEventListener('pointerdown', onDown, { capture: true, passive: true });
  window.addEventListener('pointerup', onRelease, { capture: true, passive: true });
  window.addEventListener('pointercancel', onRelease, { capture: true, passive: true });
}

/**
 * Runs [fn] only after all currently pressed pointers have lifted (plus a brief settle window),
 * preventing a newly opened fullscreen modal from capturing the touchend/click of the tap
 * that triggered it (especially critical on Firefox & Chrome for Android).
 */
export function runAfterPointerRelease(fn: () => void): () => void {
  ensurePointerTracker();
  let settled = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const invoke = () => {
    if (settled) return;
    settled = true;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    fn();
  };

  if (activePointers.size === 0) {
    timer = setTimeout(invoke, 0);
  } else {
    pointerReleaseWaiters.push(invoke);
    timer = setTimeout(() => {
      activePointers.clear();
      invoke();
    }, 450);
  }

  return () => {
    settled = true;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
}

// Install global pointer tracker immediately so even the very first tap-triggered
// modal in a session knows whether a pointer is currently pressed down.
ensurePointerTracker();
