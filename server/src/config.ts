import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** 项目根目录（server/src 或 server/dist/server/src 下都能定位到仓库根） */
function findRoot(): string {
  let dir = __dirname;
  for (let i = 0; i < 6; i++) {
    if (fs.existsSync(path.join(dir, 'pnpm-workspace.yaml'))) return dir;
    dir = path.dirname(dir);
  }
  return process.cwd();
}

export const ROOT_DIR = findRoot();
export const PORT = Number(process.env.PORT || 8787);
export const DATA_DIR = process.env.DATA_DIR || path.join(ROOT_DIR, 'data');
export const ASSETS_DIR = path.join(DATA_DIR, 'assets');
export const THUMBS_DIR = path.join(DATA_DIR, 'thumbs');
export const TMP_DIR = path.join(DATA_DIR, 'tmp');
export const WEB_DIST = path.join(ROOT_DIR, 'web', 'dist');

export function ensureDirs() {
  for (const d of [DATA_DIR, ASSETS_DIR, THUMBS_DIR, TMP_DIR]) {
    fs.mkdirSync(d, { recursive: true });
  }
}

/**
 * 清理孤儿临时文件。启动时全清（无任务在跑）；
 * 运行期只清 mtime 超过 maxAgeMs 的（远大于 15 分钟轮询超时，不会碰到在途下载）。
 */
export function sweepTmp(maxAgeMs = 0) {
  let removed = 0;
  try {
    for (const name of fs.readdirSync(TMP_DIR)) {
      const p = path.join(TMP_DIR, name);
      try {
        if (maxAgeMs > 0 && Date.now() - fs.statSync(p).mtimeMs < maxAgeMs) continue;
        fs.rmSync(p, { recursive: true, force: true });
        removed++;
      } catch {
        /* 单个文件失败不影响其余 */
      }
    }
  } catch {
    /* tmp 目录不存在等 */
  }
  return removed;
}
