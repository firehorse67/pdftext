/**
 * Lets non-UI code ask the user for a PDF password. <PasswordPromptHost /> (mounted once in
 * App) renders requests one at a time; without a host, requests resolve to null (cancelled).
 */
export interface PasswordRequest {
  fileName: string;
  /** True when a previous attempt for this file was wrong. */
  retry: boolean;
  resolve: (password: string | null) => void;
}

type Listener = (current: PasswordRequest | null) => void;

const queue: PasswordRequest[] = [];
let listener: Listener | null = null;

function notify() {
  listener?.(queue[0] ?? null);
}

export function requestPdfPassword(fileName: string, retry: boolean): Promise<string | null> {
  if (!listener) return Promise.resolve(null);
  return new Promise((resolve) => {
    const request: PasswordRequest = {
      fileName,
      retry,
      resolve: (password) => {
        queue.splice(queue.indexOf(request), 1);
        resolve(password);
        notify();
      },
    };
    queue.push(request);
    notify();
  });
}

export function subscribeToPasswordRequests(next: Listener): () => void {
  listener = next;
  notify();
  return () => {
    if (listener === next) listener = null;
  };
}
