import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { getFocusableElements, getFocusLoopTarget } from '../lib/accessibility';

export function useSchematicPresentation(container: RefObject<HTMLDivElement | null>) {
  const [presenting, setPresenting] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);

  const exit = useCallback(async () => {
    const root = container.current;
    if (root && document.fullscreenElement === root) {
      try {
        await document.exitFullscreen();
      } catch {
        // The browser can start exiting on Escape before the key handler runs.
        setPresenting(document.fullscreenElement === root);
      }
    } else {
      setPresenting(false);
    }
  }, [container]);

  async function toggle() {
    if (presenting) return exit();
    const root = container.current;
    if (!root) return;
    try {
      await root.requestFullscreen();
    } catch {
      // A browser or embedding page may only allow filling the current viewport.
      setPresenting(true);
    }
  }

  useEffect(() => {
    const root = container.current;
    if (!root) return;
    const sync = () => setPresenting(document.fullscreenElement === root);
    root.addEventListener('fullscreenchange', sync);
    return () => root.removeEventListener('fullscreenchange', sync);
  }, [container]);

  useEffect(() => {
    const root = container.current;
    const button = toggleRef.current;
    if (!presenting || !root) return;
    button?.focus({ preventScroll: true });
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        void exit();
      } else if (event.key === 'Tab') {
        const target = getFocusLoopTarget(
          getFocusableElements(root),
          document.activeElement,
          event.shiftKey,
        );
        if (target instanceof HTMLElement || target instanceof SVGElement) {
          event.preventDefault();
          target.focus();
        }
      }
    };
    document.addEventListener('keydown', keydown, true);
    return () => {
      document.removeEventListener('keydown', keydown, true);
      button?.focus({ preventScroll: true });
    };
  }, [container, exit, presenting]);

  return { presenting, toggle, toggleRef };
}
