/// <reference lib="webworker" />
/**
 * Runs the pure PDF engines (pdf-lib work and text extraction) off the main thread so large
 * PDFs don't freeze the window. Called through src/lib/engineClient.ts.
 */
import {
  collectTransferables,
  isCallbackMarker,
  mapArgFunctions,
  ORGANIZE_FUNCTIONS,
  SUITE_FUNCTIONS,
  TEXT_FUNCTIONS,
  type EngineRequest,
  type EngineResponse,
} from '../lib/engineProtocol';
import * as organize from '../lib/pdfOrganizeEngine';
import * as suite from '../lib/pdfSuiteEngine';
import * as text from '../lib/pdfToTextEngine';

declare const self: DedicatedWorkerGlobalScope;

type AnyFunction = (...args: unknown[]) => unknown;
const handlers = new Map<string, AnyFunction>();
for (const name of ORGANIZE_FUNCTIONS) handlers.set(name, organize[name] as AnyFunction);
for (const name of SUITE_FUNCTIONS) handlers.set(name, suite[name] as AnyFunction);
for (const name of TEXT_FUNCTIONS) handlers.set(name, text[name] as AnyFunction);

function post(message: EngineResponse, transfer: Transferable[] = []) {
  self.postMessage(message, transfer);
}

self.onmessage = async (event: MessageEvent<EngineRequest>) => {
  const { id, name, args } = event.data;
  const handler = handlers.get(name);
  if (!handler) {
    post({ id, type: 'error', message: `Unknown PDF engine function: ${name}` });
    return;
  }

  // Progress callbacks arrive as markers; turn them back into functions that message home.
  const revivedArgs = mapArgFunctions(args, isCallbackMarker, (marker) => {
    const callback = (marker as { __engineCallback: number }).__engineCallback;
    return (...callbackArgs: unknown[]) => post({ id, type: 'callback', callback, args: callbackArgs });
  });

  try {
    const result = await handler(...revivedArgs);
    post({ id, type: 'result', result }, collectTransferables(result));
  } catch (err) {
    post({ id, type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
