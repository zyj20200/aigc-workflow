import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { nanoid } from 'nanoid';
import type { AssetDTO } from '@aigc/shared';
import { ASSETS_DIR, DATA_DIR, THUMBS_DIR } from './config.js';
import { db, schema } from './db/index.js';
import { eq } from 'drizzle-orm';
import { probeMedia, runFfmpeg } from './media/ffmpeg.js';
import type { MediaOutput } from './providers/types.js';

const EXT_BY_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/flac': 'flac',
  'audio/ogg': 'ogg',
};

function extFromUrl(url: string, fallback: string): string {
  const m = /\.([a-z0-9]{2,4})(?:[?#]|$)/i.exec(url);
  const ext = m?.[1]?.toLowerCase();
  if (ext && Object.values(EXT_BY_MIME).includes(ext)) return ext;
  return fallback;
}

function kindFromExt(ext: string): 'image' | 'video' | 'audio' {
  if (['png', 'jpg', 'webp', 'gif'].includes(ext)) return 'image';
  if (['mp4', 'webm', 'mov'].includes(ext)) return 'video';
  return 'audio';
}

async function materialize(output: MediaOutput, signal?: AbortSignal): Promise<{ buffer: Buffer; ext: string }> {
  const fallbackExt = output.kind === 'image' ? 'png' : 'mp4';
  const d = output.data;
  if ('base64' in d) {
    return { buffer: Buffer.from(d.base64, 'base64'), ext: EXT_BY_MIME[d.mime] ?? fallbackExt };
  }
  if ('path' in d) {
    return { buffer: fs.readFileSync(d.path), ext: extFromUrl(d.path, fallbackExt) };
  }
  const timeout = AbortSignal.timeout(300_000);
  const res = await fetch(d.url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!res.ok) throw new Error(`下载生成结果失败 HTTP ${res.status}: ${d.url.slice(0, 120)}`);
  const mime = res.headers.get('content-type')?.split(';')[0] ?? '';
  const ext = EXT_BY_MIME[mime] ?? extFromUrl(d.url, fallbackExt);
  return { buffer: Buffer.from(await res.arrayBuffer()), ext };
}

async function makeThumb(absPath: string, kind: 'image' | 'video' | 'audio', id: string): Promise<string | null> {
  try {
    fs.mkdirSync(THUMBS_DIR, { recursive: true });
    const thumbRel = path.join('thumbs', `${id}.webp`);
    const thumbAbs = path.join(DATA_DIR, thumbRel);
    if (kind === 'image') {
      await sharp(absPath).resize(400, 400, { fit: 'inside' }).webp({ quality: 80 }).toFile(thumbAbs);
      return thumbRel;
    }
    if (kind === 'video') {
      const framePng = thumbAbs.replace(/\.webp$/, '.tmp.png');
      await runFfmpeg(['-ss', '0.1', '-i', absPath, '-frames:v', '1', framePng], { timeoutMs: 60_000 });
      await sharp(framePng).resize(400, 400, { fit: 'inside' }).webp({ quality: 80 }).toFile(thumbAbs);
      fs.rmSync(framePng, { force: true });
      return thumbRel;
    }
    return null;
  } catch {
    return null; // 缩略图失败不阻塞入库
  }
}

export interface AssetMeta {
  prompt?: string;
  negativePrompt?: string;
  seed?: number;
  modelName?: string;
  protocol?: string;
  taskType?: string;
  [k: string]: unknown;
}

/** 把生成输出/上传文件落盘并写库，返回资产 id 列表 */
export async function saveOutputs(
  sourceTaskId: number | null,
  meta: AssetMeta,
  outputs: MediaOutput[],
  signal?: AbortSignal,
): Promise<number[]> {
  // 下载/解码/缩略图并行处理（多图结果时显著缩短总时长），入库按原顺序
  const prepared = await Promise.all(
    outputs.map(async (output) => {
      if (signal?.aborted) throw new Error('canceled');
      const { buffer, ext } = await materialize(output, signal);
      const yyyymm = new Date().toISOString().slice(0, 7).replace('-', '');
      const rel = path.join('assets', yyyymm, `${nanoid(12)}.${ext}`);
      const abs = path.join(DATA_DIR, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, buffer);

      const kind = kindFromExt(ext);
      let width: number | undefined;
      let height: number | undefined;
      let duration: number | undefined;
      try {
        if (kind === 'image') {
          const m = await sharp(abs).metadata();
          width = m.width;
          height = m.height;
        } else {
          const m = await probeMedia(abs);
          width = m.width;
          height = m.height;
          duration = m.duration ? Math.round(m.duration * 1000) / 1000 : undefined;
        }
      } catch {
        /* 探测失败不阻塞 */
      }
      const thumbRel = await makeThumb(abs, kind, path.basename(rel, `.${ext}`));
      return { output, rel, thumbRel, kind, width, height, duration, size: buffer.length };
    }),
  );

  const ids: number[] = [];
  for (const p of prepared) {
    const row = db()
      .insert(schema.assets)
      .values({
        kind: p.kind,
        path: p.rel,
        thumbPath: p.thumbRel,
        width: p.width,
        height: p.height,
        duration: p.duration != null ? Math.round(p.duration) : undefined,
        size: p.size,
        sourceTaskId,
        meta: { ...meta, seed: p.output.seed ?? meta.seed },
        createdAt: Date.now(),
      })
      .returning()
      .get();
    ids.push(row.id);
    // 清理临时来源文件
    if ('path' in p.output.data && p.output.data.path.includes(path.sep + 'tmp' + path.sep)) {
      fs.rmSync(p.output.data.path, { force: true });
    }
  }
  return ids;
}

export function assetToDTO(row: typeof schema.assets.$inferSelect): AssetDTO {
  return {
    id: row.id,
    kind: row.kind,
    url: `/files/${row.path.split(path.sep).join('/')}`,
    thumbUrl: row.thumbPath ? `/files/${row.thumbPath.split(path.sep).join('/')}` : null,
    width: row.width,
    height: row.height,
    duration: row.duration,
    size: row.size,
    sourceTaskId: row.sourceTaskId,
    favorite: row.favorite,
    createdAt: row.createdAt,
    meta: row.meta as AssetDTO['meta'],
  };
}

export function getAssetAbsPath(id: number): string {
  const row = db().select().from(schema.assets).where(eq(schema.assets.id, id)).get();
  if (!row) throw new Error(`资产不存在: ${id}`);
  return path.join(DATA_DIR, row.path);
}

export function deleteAssetFiles(row: typeof schema.assets.$inferSelect) {
  fs.rmSync(path.join(DATA_DIR, row.path), { force: true });
  if (row.thumbPath) fs.rmSync(path.join(DATA_DIR, row.thumbPath), { force: true });
}
