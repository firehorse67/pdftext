import { useCallback, useEffect, useRef } from 'react';

const MESSAGE = "You have notes that haven't been downloaded. Discard them?";

/**
 * While `unsaved` is true, asks before the window closes or reloads, or a link leaves the page.
 * Returns a function that asks before any other action that would discard the work.
 */
export function useUnsavedWarning(unsaved: boolean): () => boolean {
  const unsavedRef = useRef(unsaved);

  useEffect(() => {
    unsavedRef.current = unsaved;
    if (!unsaved) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    // Capture phase, so this runs before React Router handles the click.
    const onClick = (event: MouseEvent) => {
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!link || link.hasAttribute('download') || link.getAttribute('target') === '_blank') {
        return;
      }
      if (window.confirm(MESSAGE)) {
        window.removeEventListener('beforeunload', onBeforeUnload);
      } else {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [unsaved]);

  return useCallback(() => !unsavedRef.current || window.confirm(MESSAGE), []);
}
