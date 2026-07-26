import type { ModelKind } from '@aigc/shared';
import type { ProviderAdapter } from './types.js';
import { mockImageAdapter, mockVideoAdapter } from './adapters/mock.js';

const adapters = new Map<string, ProviderAdapter>();

function keyOf(kind: ModelKind, protocol: string): string {
  return `${kind}:${protocol}`;
}

export function registerAdapter(adapter: ProviderAdapter) {
  adapters.set(keyOf(adapter.kind, adapter.protocol), adapter);
}

export function getAdapter(kind: ModelKind, protocol: string): ProviderAdapter {
  const a = adapters.get(keyOf(kind, protocol));
  if (!a) throw new Error(`未知协议: ${kind}/${protocol}`);
  return a;
}

export function listProtocols(kind: ModelKind): string[] {
  return [...adapters.values()].filter((a) => a.kind === kind).map((a) => a.protocol);
}

registerAdapter(mockImageAdapter);
registerAdapter(mockVideoAdapter);
