import type { ModelKind } from '@aigc/shared';
import type { ProviderAdapter } from './types.js';
import { mockImageAdapter, mockTextAdapter, mockVideoAdapter } from './adapters/mock.js';
import { openaiChatAdapter } from './adapters/openai-chat.js';
import { openaiImageAdapter } from './adapters/openai-image.js';
import { geminiImageAdapter } from './adapters/gemini-image.js';
import { openaiVideoAdapter } from './adapters/openai-video.js';
import { dashscopeVideoAdapter } from './adapters/dashscope-video.js';
import { klingVideoAdapter } from './adapters/kling-video.js';
import { minimaxVideoAdapter } from './adapters/minimax-video.js';
import { volcengineVideoAdapter } from './adapters/volcengine-video.js';
import { comfyuiImageAdapter, comfyuiVideoAdapter } from './adapters/comfyui.js';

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
registerAdapter(mockTextAdapter);
registerAdapter(openaiChatAdapter);
registerAdapter(openaiImageAdapter);
registerAdapter(geminiImageAdapter);
registerAdapter(openaiVideoAdapter);
registerAdapter(dashscopeVideoAdapter);
registerAdapter(klingVideoAdapter);
registerAdapter(minimaxVideoAdapter);
registerAdapter(volcengineVideoAdapter);
registerAdapter(comfyuiImageAdapter);
registerAdapter(comfyuiVideoAdapter);
