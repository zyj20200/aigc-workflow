import path from 'node:path';
import fs from 'node:fs';
import { nanoid } from 'nanoid';
import { TMP_DIR } from '../config.js';
import { getAssetAbsPath, saveOutputs } from '../assets.js';
import { runFfmpeg } from './ffmpeg.js';

/**
 * 抽取视频资产的最后一帧，落库为图片资产（用于尾帧续接）。
 * -sseof -0.25：从结尾前 0.25s 开始取，避开尾部黑场/编码残帧。
 */
export async function extractLastFrame(videoAssetId: number, signal?: AbortSignal): Promise<number> {
  const videoPath = getAssetAbsPath(videoAssetId);
  fs.mkdirSync(TMP_DIR, { recursive: true });
  const out = path.join(TMP_DIR, `lastframe-${nanoid(8)}.png`);
  try {
    await runFfmpeg(['-sseof', '-0.25', '-i', videoPath, '-frames:v', '1', '-q:v', '2', out], {
      signal,
      timeoutMs: 120_000,
    });
  } catch {
    // 极短视频可能 -sseof 取不到帧，退化为取首帧后的最后可解码帧
    await runFfmpeg(['-i', videoPath, '-vf', 'select=eof', '-frames:v', '1', '-q:v', '2', out], {
      signal,
      timeoutMs: 120_000,
    });
  }
  const ids = await saveOutputs(null, { derivedFrom: videoAssetId, role: 'last-frame' }, [
    { kind: 'image', data: { path: out } },
  ]);
  return ids[0];
}
