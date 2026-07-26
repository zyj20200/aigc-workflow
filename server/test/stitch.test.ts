import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aigc-stitch-'));
process.env.DATA_DIR = tmpDir;

const { runFfmpeg, probeMedia } = await import('../src/media/ffmpeg.js');
const { stitchClips } = await import('../src/media/stitch.js');
const { ensureDirs } = await import('../src/config.js');

const clips: string[] = [];

beforeAll(async () => {
  ensureDirs();
  // 生成 3 段不同规格的测试片段（其中一段无音轨、一段不同分辨率 → 触发归一化）
  const specs = [
    { size: '320x180', dur: 2, audio: true },
    { size: '480x270', dur: 2, audio: true },
    { size: '320x180', dur: 2, audio: false },
  ];
  for (let i = 0; i < specs.length; i++) {
    const f = path.join(tmpDir, `clip${i}.mp4`);
    const s = specs[i];
    const args = ['-f', 'lavfi', '-i', `testsrc2=size=${s.size}:rate=24:duration=${s.dur}`];
    if (s.audio) args.push('-f', 'lavfi', '-i', `sine=frequency=440:duration=${s.dur}`, '-c:a', 'aac', '-shortest');
    args.push('-c:v', 'libx264', '-pix_fmt', 'yuv420p', f);
    await runFfmpeg(args, { timeoutMs: 120_000 });
    clips.push(f);
  }
}, 120_000);

afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('stitchClips', () => {
  it('cut: concatenates normalized clips to expected duration', async () => {
    const out = await stitchClips({
      clips, transition: 'cut', transitionDuration: 0.5,
      width: 320, height: 180, fps: 24,
    });
    const m = await probeMedia(out);
    expect(m.width).toBe(320);
    expect(m.height).toBe(180);
    expect(m.hasAudio).toBe(true);
    expect(m.duration!).toBeGreaterThan(5.4); // 3×2s ≈ 6s
    expect(m.duration!).toBeLessThan(6.6);
    fs.rmSync(out, { force: true });
  }, 180_000);

  it('xfade: total duration shrinks by (n-1)*transition', async () => {
    const out = await stitchClips({
      clips, transition: 'xfade', transitionDuration: 0.5,
      width: 320, height: 180, fps: 24,
    });
    const m = await probeMedia(out);
    // 6s - 2*0.5s = 5s（允许编码误差）
    expect(m.duration!).toBeGreaterThan(4.4);
    expect(m.duration!).toBeLessThan(5.6);
    fs.rmSync(out, { force: true });
  }, 180_000);
});
