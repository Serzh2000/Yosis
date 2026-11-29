/** Safari also emits native gesture events over surfaces with custom pinch handling. */
export function preventNativePinch(surface: EventTarget): () => void {
  const names = ['gesturestart', 'gesturechange', 'gestureend'];
  const cancel = (event: Event) => event.preventDefault();
  for (const name of names) surface.addEventListener(name, cancel, { passive: false });
  return () => {
    for (const name of names) surface.removeEventListener(name, cancel);
  };
}
