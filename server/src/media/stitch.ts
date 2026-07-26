import path from 'node:path';
import fs from 'node:fs';
import { nanoid } from 'nanoid';
import { TMP_DIR } from '../config.js';
import { probeMedia, runFfmpeg } from './ffmpeg.js';

export interface StitchOptions {
  clips: string[]; // 绝对路径，按序
  transition: 'cut' | 'xfade' | 'fadeblack';
  /** 秒，xfade/fadeblack 用 */
  transitionDuration: number;
  width: number;
  height: number;
  fps: number;
  /** 可选背景音乐（绝对路径），循环并压低音量 */
  musicPath?: string;
  musicVolume?: number; // 0-1, default 0.3
  signal?: AbortSignal;
  onProgress?: (p: number) => void;
}

/** 片段是否需要转码归一化 */
async function needsNormalization(file: string, o: StitchOptions): Promise<boolean> {
  const m = await probeMedia(file);
  if (m.width !== o.width || m.height !== o.height) return true;
  if (!m.fps || Math.abs(m.fps - o.fps) > 0.6) return true;
  if (!m.hasAudio) return true; // concat/acrossfade 需要每段都有音轨
  return false;
}

/** 归一化：缩放加黑边到目标尺寸、统一帧率、补静音音轨、统一编码 */
async function normalizeClip(file: string, o: StitchOptions, out: string): Promise<void> {
  const m = await probeMedia(file);
  const vf = `scale=${o.width}:${o.height}:force_original_aspect_ratio=decrease,pad=${o.width}:${o.height}:(ow-iw)/2:(oh-ih)/2:black,fps=${o.fps},setsar=1`;
  const args = ['-i', file];
  if (!m.hasAudio) {
    args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100', '-shortest');
  }
  args.push(
    '-vf', vf,
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-ar', '44100', '-ac', '2',
    ...(!m.hasAudio ? ['-map', '0:v:0', '-map', '1:a:0'] : []),
    out,
  );
  await runFfmpeg(args, { signal: o.signal });
}

/** 硬切：concat demuxer，一次转码成片 */
async function stitchCut(clips: string[], o: StitchOptions, out: string): Promise<void> {
  const listFile = path.join(TMP_DIR, `concat-${nanoid(6)}.txt`);
  fs.writeFileSync(listFile, clips.map((c) => `file '${c.replace(/'/g, "'\\''")}'`).join('\n'));
  try {
    await runFfmpeg(
      ['-f', 'concat', '-safe', '0', '-i', listFile,
       '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p',
       '-c:a', 'aac', out],
      { signal: o.signal },
    );
  } finally {
    fs.rmSync(listFile, { force: true });
  }
}

/** 交叉淡化 / 黑场过渡：filter_complex 链式 xfade + acrossfade */
async function stitchXfade(clips: string[], o: StitchOptions, out: string): Promise<void> {
  const durations: number[] = [];
  for (const c of clips) {
    const m = await probeMedia(c);
    durations.push(m.duration ?? 0);
  }
  const td = Math.max(0.1, Math.min(2, o.transitionDuration));
  const mode = o.transition === 'fadeblack' ? 'fadeblack' : 'fade';

  const inputs = clips.flatMap((c) => ['-i', c]);
  const parts: string[] = [];
  let vPrev = '[0:v]';
  let aPrev = '[0:a]';
  let cumulative = durations[0];
  for (let i = 1; i < clips.length; i++) {
    const offset = Math.max(0.1, cumulative - td);
    const vOut = i === clips.length - 1 ? '[vout]' : `[v${i}]`;
    const aOut = i === clips.length - 1 ? '[aout]' : `[a${i}]`;
    parts.push(`${vPrev}[${i}:v]xfade=transition=${mode}:duration=${td}:offset=${offset.toFixed(3)}${vOut}`);
    parts.push(`${aPrev}[${i}:a]acrossfade=d=${td}${aOut}`);
    vPrev = vOut;
    aPrev = aOut;
    cumulative = offset + td + (durations[i] - td);
  }
  await runFfmpeg(
    [...inputs, '-filter_complex', parts.join(';'), '-map', '[vout]', '-map', '[aout]',
     '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', out],
    { signal: o.signal },
  );
}

/** 混入背景音乐：循环、压低音量、时长对齐正片 */
async function mixMusic(videoFile: string, o: StitchOptions, out: string): Promise<void> {
  const vol = o.musicVolume ?? 0.3;
  await runFfmpeg(
    ['-i', videoFile, '-stream_loop', '-1', '-i', o.musicPath!,
     '-filter_complex',
     `[1:a]volume=${vol}[bgm];[0:a][bgm]amix=inputs=2:duration=first:dropout_transition=2[aout]`,
     '-map', '0:v', '-map', '[aout]', '-c:v', 'copy', '-c:a', 'aac', '-shortest', out],
    { signal: o.signal },
  );
}

/**
 * 主入口：归一化(仅必要时) → 拼接 → 可选配乐。
 * 返回成片临时文件路径（调用方负责 saveOutputs 入库）。
 */
export async function stitchClips(o: StitchOptions): Promise<string> {
  if (o.clips.length === 0) throw new Error('没有可拼接的视频片段');
  fs.mkdirSync(TMP_DIR, { recursive: true });
  const work: string[] = [];
  const cleanup: string[] = [];
  try {
    // 1) 归一化
    for (let i = 0; i < o.clips.length; i++) {
      const clip = o.clips[i];
      if (await needsNormalization(clip, o)) {
        const norm = path.join(TMP_DIR, `norm-${nanoid(6)}.mp4`);
        await normalizeClip(clip, o, norm);
        work.push(norm);
        cleanup.push(norm);
      } else {
        work.push(clip);
      }
      o.onProgress?.(Math.round(((i + 1) / o.clips.length) * 40));
    }

    // 2) 拼接
    let stitched: string;
    if (work.length === 1) {
      stitched = work[0];
    } else {
      stitched = path.join(TMP_DIR, `stitched-${nanoid(6)}.mp4`);
      cleanup.push(stitched);
      if (o.transition === 'cut') await stitchCut(work, o, stitched);
      else await stitchXfade(work, o, stitched);
    }
    o.onProgress?.(75);

    // 3) 配乐
    let final = stitched;
    if (o.musicPath) {
      final = path.join(TMP_DIR, `final-${nanoid(6)}.mp4`);
      await mixMusic(stitched, o, final);
    } else if (stitched === work[0] && !cleanup.includes(stitched)) {
      // 单段且未归一化：复制一份，避免把资产原文件当作临时产物返回
      final = path.join(TMP_DIR, `final-${nanoid(6)}.mp4`);
      fs.copyFileSync(stitched, final);
    }
    o.onProgress?.(95);
    // 清理中间产物（保留最终产物，交由调用方入库后删除）
    for (const f of cleanup) {
      if (f !== final) fs.rmSync(f, { force: true });
    }
    return final;
  } catch (err) {
    for (const f of cleanup) fs.rmSync(f, { force: true });
    throw err;
  }
}
