// Minimal typing for the one Node API the tests use to read binary fixtures,
// so @types/node (and its globals) isn't pulled into the browser app's type check.
declare module 'node:fs' {
  export function readFileSync(path: URL | string): Uint8Array;
}
