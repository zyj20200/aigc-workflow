import { spawn } from 'node:child_process';
import fs from 'node:fs';
import ffmpegStatic from 'ffmpeg-static';
import ffprobeInstaller from '@ffprobe-installer/ffprobe';

export const ffmpegPath: string = ffmpegStatic as unknown as string;
export const ffprobePath: string = ffprobeInstaller.path;

// pnpm 可能拦截安装脚本导致二进制缺执行位，启动时兜底修复
for (const bin of [ffmpegPath, ffprobePath]) {
  try {
    fs.accessSync(bin, fs.constants.X_OK);
  } catch {
    try {
      fs.chmodSync(bin, 0o755);
    } catch {
      /* 只读文件系统等场景交给实际调用报错 */
    }
  }
}

export function runBin(
  bin: string,
  args: string[],
  opts: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let done = false;
    const timeout = opts.timeoutMs
      ? setTimeout(() => {
          if (!done) child.kill('SIGKILL');
        }, opts.timeoutMs)
      : null;
    const onAbort = () => child.kill('SIGKILL');
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (err) => {
      done = true;
      if (timeout) clearTimeout(timeout);
      reject(err);
    });
    child.on('close', (code) => {
      done = true;
      if (timeout) clearTimeout(timeout);
      opts.signal?.removeEventListener('abort', onAbort);
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${bin.split('/').pop()} 退出码 ${code}: ${stderr.slice(-800)}`));
    });
  });
}

export function runFfmpeg(args: string[], opts: { signal?: AbortSignal; timeoutMs?: number } = {}) {
  return runBin(ffmpegPath, ['-hide_banner', '-y', ...args], { timeoutMs: 600_000, ...opts });
}

export interface MediaProbe {
  width?: number;
  height?: number;
  /** 秒（浮点） */
  duration?: number;
  fps?: number;
  hasAudio: boolean;
  format?: string;
}

export async function probeMedia(file: string): Promise<MediaProbe> {
  const { stdout } = await runBin(ffprobePath, [
    '-v', 'error',
    '-print_format', 'json',
    '-show_format', '-show_streams',
    file,
  ]);
  const json = JSON.parse(stdout);
  const video = (json.streams || []).find((s: any) => s.codec_type === 'video');
  const audio = (json.streams || []).find((s: any) => s.codec_type === 'audio');
  let fps: number | undefined;
  if (video?.r_frame_rate) {
    const [num, den] = String(video.r_frame_rate).split('/').map(Number);
    if (num && den) fps = num / den;
  }
  return {
    width: video?.width,
    height: video?.height,
    duration: json.format?.duration ? Number(json.format.duration) : undefined,
    fps,
    hasAudio: !!audio,
    format: json.format?.format_name,
  };
}
