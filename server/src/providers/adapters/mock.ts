import path from 'node:path';
import fs from 'node:fs';
import sharp from 'sharp';
import { nanoid } from 'nanoid';
import { TMP_DIR } from '../../config.js';
import { runFfmpeg } from '../../media/ffmpeg.js';
import type { CustomAdapter, MediaOutput } from '../types.js';

function hashHue(text: string): number {
  let h = 0;
  for (const c of text) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}

async function sleepStep(ms: number, signal: AbortSignal) {
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(new Error('canceled'));
      },
      { once: true },
    );
  });
}

/** mock 图片：渐变 + 提示词文本，模拟 2s 生成过程 */
export const mockImageAdapter: CustomAdapter = {
  protocol: 'mock',
  kind: 'image',
  custom: true,
  async execute(input, _ctx, signal, onProgress) {
    const count = Math.min(4, Math.max(1, input.count ?? 1));
    const width = input.width ?? 1024;
    const height = input.height ?? 1024;
    const outputs: MediaOutput[] = [];
    for (let i = 0; i < count; i++) {
      for (const p of [20, 45, 70, 90]) {
        await sleepStep(120, signal);
        onProgress(Math.round((i / count) * 100 + p / count));
      }
      const hue = (hashHue(input.prompt || 'mock') + i * 47) % 360;
      const seed = input.seed ?? Math.floor(Math.random() * 1e9);
      const label = (input.prompt || 'mock image').slice(0, 40).replace(/[<>&"]/g, ' ');
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
        <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="hsl(${hue},70%,45%)"/>
          <stop offset="100%" stop-color="hsl(${(hue + 80) % 360},70%,25%)"/>
        </linearGradient></defs>
        <rect width="100%" height="100%" fill="url(#g)"/>
        <text x="50%" y="50%" fill="rgba(255,255,255,.85)" font-size="${Math.round(width / 22)}"
          font-family="sans-serif" text-anchor="middle">${label}</text>
        <text x="50%" y="58%" fill="rgba(255,255,255,.5)" font-size="${Math.round(width / 34)}"
          font-family="sans-serif" text-anchor="middle">mock · seed ${seed} · ${i + 1}/${count}</text>
      </svg>`;
      const png = await sharp(Buffer.from(svg)).png().toBuffer();
      outputs.push({ kind: 'image', data: { base64: png.toString('base64'), mime: 'image/png' }, seed });
    }
    onProgress(100);
    return outputs;
  },
  async test() {
    return { ok: true, message: 'mock 图片模型无需外部服务' };
  },
};

/** mock 文本：不用于媒体生成；文本处理由 llm.ts 的 mockChat 短路实现 */
export const mockTextAdapter: CustomAdapter = {
  protocol: 'mock',
  kind: 'text',
  custom: true,
  async execute() {
    throw new Error('文本模型不用于媒体生成');
  },
  async test() {
    return { ok: true, message: 'mock 文本模型无需外部服务' };
  },
};

/** mock 视频：ffmpeg testsrc2 彩条 + 正弦音轨，时长跟随请求 */
export const mockVideoAdapter: CustomAdapter = {
  protocol: 'mock',
  kind: 'video',
  custom: true,
  async execute(input, _ctx, signal, onProgress) {
    const duration = Math.min(15, Math.max(1, input.duration ?? 5));
    const width = input.width ?? 640;
    const height = input.height ?? 360;
    fs.mkdirSync(TMP_DIR, { recursive: true });
    const file = path.join(TMP_DIR, `mock-${nanoid(8)}.mp4`);
    onProgress(20);
    const hue = hashHue(input.prompt || 'mock');
    await runFfmpeg(
      [
        '-f', 'lavfi', '-i', `testsrc2=size=${width}x${height}:rate=24:duration=${duration}`,
        '-f', 'lavfi', '-i', `sine=frequency=${220 + (hue % 440)}:duration=${duration}`,
        '-vf', `hue=h=${hue}`,
        '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-shortest',
        file,
      ],
      { signal, timeoutMs: 120_000 },
    );
    onProgress(100);
    return [{ kind: 'video', data: { path: file }, seed: input.seed }];
  },
  async test() {
    return { ok: true, message: 'mock 视频模型无需外部服务' };
  },
};
