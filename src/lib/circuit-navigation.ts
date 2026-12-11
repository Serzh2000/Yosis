import type { Point } from './circuit-geometry';

// Physical keys also work on a Russian keyboard. Moving the camera shifts the drawing
// in the opposite direction. M is an alternative to D for the right hand.
const directions: Record<string, Point> = {
  KeyW: { x: 0, y: 1 },
  KeyA: { x: 1, y: 0 },
  KeyS: { x: 0, y: -1 },
  KeyD: { x: -1, y: 0 },
  KeyM: { x: -1, y: 0 },
};

export function attachCircuitNavigation(
  surface: SVGSVGElement,
  canPan: () => boolean,
  pan: (dx: number, dy: number) => void,
) {
  const workspace = surface.closest('.circuit-workspace');
  const held = new Set<string>();
  let frame = 0;
  let last = 0;
  function stop() {
    held.clear();
    cancelAnimationFrame(frame);
    frame = 0;
  }
  function tick(now: number) {
    if (!held.size || !canPan()) return stop();
    const dt = Math.min(50, Math.max(0, now - last));
    last = now;
    let dx = 0,
      dy = 0;
    for (const code of held) {
      dx += directions[code].x;
      dy += directions[code].y;
    }
    const length = Math.hypot(dx, dy);
    if (length) pan((dx / length) * dt * 0.48, (dy / length) * dt * 0.48);
    frame = requestAnimationFrame(tick);
  }
  function down(event: KeyboardEvent) {
    if (event.ctrlKey || event.metaKey || event.altKey || event.key === 'Escape') return stop();
    const dir = directions[event.code];
    if (!dir || event.defaultPrevented || event.isComposing || event.shiftKey || !canPan()) return;
    const target = event.target;
    if (
      !(target instanceof Element) ||
      target.closest('input,textarea,select,[contenteditable],[role="dialog"]')
    )
      return;
    const inDesigner =
      surface.closest('#panel-design') && (target === document.body || target.id === 'tab-design');
    if (
      !workspace?.contains(target) &&
      !inDesigner &&
      !(target === document.body && surface.matches(':hover'))
    )
      return;
    event.preventDefault();
    if (event.repeat || held.has(event.code)) return;
    // After navigating directly from the tab, shortcuts such as F should reach the canvas.
    if (!workspace?.contains(target)) surface.focus({ preventScroll: true });
    // A tap moves immediately. Continuous motion is independent of OS key-repeat settings.
    pan(dir.x * 24, dir.y * 24);
    held.add(event.code);
    if (!frame) {
      last = performance.now();
      frame = requestAnimationFrame(tick);
    }
  }
  function up(event: KeyboardEvent) {
    if (held.delete(event.code) && !held.size) stop();
  }
  window.addEventListener('keydown', down);
  window.addEventListener('keyup', up);
  window.addEventListener('blur', stop);
  window.addEventListener('pointerdown', stop, true);
  window.addEventListener('focusin', stop);
  return () => {
    stop();
    window.removeEventListener('keydown', down);
    window.removeEventListener('keyup', up);
    window.removeEventListener('blur', stop);
    window.removeEventListener('pointerdown', stop, true);
    window.removeEventListener('focusin', stop);
  };
}
