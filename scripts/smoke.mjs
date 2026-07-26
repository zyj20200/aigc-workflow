#!/usr/bin/env node
/**
 * 端到端冒烟：起服务（独立 data 目录）→ mock 模型跑全部 5 种生成 →
 * 3 镜视频项目 generate-all（尾帧续接）→ 合成 → 校验成片时长。
 * 用法: node scripts/smoke.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = 8790;
const BASE = `http://localhost:${PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aigc-smoke-'));

const results = [];
let server;

function ok(name) {
  results.push(['✓', name]);
  console.log('  ✓', name);
}
function fail(name, err) {
  results.push(['✗', `${name}: ${err}`]);
  console.error('  ✗', name, '—', err);
}

async function api(method, url, body) {
  const res = await fetch(BASE + url, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${json?.error ?? ''}`);
  return json;
}

async function waitTask(id, timeoutMs = 120_000) {
  const start = Date.now();
  while (true) {
    const t = await api('GET', `/api/tasks/${id}`);
    if (t.status === 'succeeded') return t;
    if (['failed', 'canceled'].includes(t.status)) throw new Error(`任务 ${id} ${t.status}: ${t.error}`);
    if (Date.now() - start > timeoutMs) throw new Error(`任务 ${id} 超时`);
    await new Promise((r) => setTimeout(r, 300));
  }
}

async function main() {
  console.log('▶ 启动服务 (data:', dataDir + ')');
  const root = path.join(import.meta.dirname, '..');
  server = spawn(path.join(root, 'server/node_modules/.bin/tsx'), ['server/src/index.ts'], {
    cwd: root,
    env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, LOG_LEVEL: 'warn' },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  for (let i = 0; i < 60; i++) {
    try {
      await fetch(BASE + '/api/health');
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  await api('GET', '/api/health');
  ok('服务启动');

  const models = await api('GET', '/api/model-configs');
  const imgModel = models.find((m) => m.protocol === 'mock' && m.kind === 'image');
  const vidModel = models.find((m) => m.protocol === 'mock' && m.kind === 'video');
  if (!imgModel || !vidModel) throw new Error('种子 mock 模型缺失');
  ok('种子模型就绪');

  // ---- 5 种基础生成 ----
  const t2i = await api('POST', '/api/generate', {
    type: 't2i', modelConfigId: imgModel.id,
    input: { prompt: '冒烟测试·文生图', width: 256, height: 256, count: 1 },
  });
  const t2iDone = await waitTask(t2i.id);
  const imgAssetId = t2iDone.resultAssetIds[0];
  ok('文生图');

  const i2i = await api('POST', '/api/generate', {
    type: 'i2i', modelConfigId: imgModel.id,
    input: { prompt: '冒烟测试·图生图', refAssetIds: [imgAssetId], width: 256, height: 256 },
  });
  await waitTask(i2i.id);
  ok('图生图');

  const t2v = await api('POST', '/api/generate', {
    type: 't2v', modelConfigId: vidModel.id,
    input: { prompt: '冒烟测试·文生视频', duration: 2, width: 320, height: 180 },
  });
  const t2vDone = await waitTask(t2v.id);
  const vidAssetId = t2vDone.resultAssetIds[0];
  ok('文生视频');

  const i2v = await api('POST', '/api/generate', {
    type: 'i2v', modelConfigId: vidModel.id,
    input: { prompt: '冒烟测试·图生视频', refAssetIds: [imgAssetId], duration: 2, width: 320, height: 180 },
  });
  await waitTask(i2v.id);
  ok('图生视频');

  const v2v = await api('POST', '/api/generate', {
    type: 'v2v', modelConfigId: vidModel.id,
    input: { prompt: '冒烟测试·视频转视频', refAssetIds: [vidAssetId], duration: 2, width: 320, height: 180 },
  });
  await waitTask(v2v.id);
  ok('视频生视频');

  // ---- 视频项目：3 镜续接 + 合成 ----
  const project = await api('POST', '/api/video-projects', { name: '冒烟项目' });
  const shots = ['开场', '发展', '结尾'].map((p, i) => ({
    id: `s${i}`, prompt: `冒烟·${p}`, duration: 2, mode: 't2v',
    firstFrameAssetId: null, chainTail: i > 0, modelConfigId: null,
    taskId: null, candidateAssetIds: [], selectedAssetId: null,
  }));
  await api('PATCH', `/api/video-projects/${project.id}`, {
    shots,
    defaultVideoModelId: vidModel.id,
    assemble: { transition: 'xfade', transitionDuration: 0.5, width: 320, height: 180, fps: 24 },
  });
  await api('POST', `/api/video-projects/${project.id}/generate-all`);
  {
    const start = Date.now();
    while (true) {
      const p = await api('GET', `/api/video-projects/${project.id}`);
      if (p.shots.every((s) => s.selectedAssetId)) break;
      if (Date.now() - start > 180_000) throw new Error('分镜生成超时');
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  ok('3 镜链式生成（尾帧续接）');

  const asm = await api('POST', `/api/video-projects/${project.id}/assemble`);
  const asmDone = await waitTask(asm.id, 300_000);
  const finalAsset = await api('GET', `/api/assets/${asmDone.resultAssetIds[0]}`);
  // 3×2s，xfade 0.5 ×2 → ≈5s
  if (finalAsset.duration < 4 || finalAsset.duration > 6.5) {
    throw new Error(`成片时长异常: ${finalAsset.duration}s`);
  }
  ok(`合成成片（${finalAsset.duration}s @${finalAsset.width}x${finalAsset.height}）`);

  // ---- 画布 CRUD 冒烟 ----
  const canvas = await api('POST', '/api/canvases', { name: '冒烟画布' });
  await api('PATCH', `/api/canvases/${canvas.id}`, {
    doc: { nodes: [{ id: 'n1', type: 'text', position: { x: 0, y: 0 }, data: { text: 'hi' } }], edges: [] },
  });
  const loaded = await api('GET', `/api/canvases/${canvas.id}`);
  if (loaded.doc.nodes.length !== 1) throw new Error('画布保存/读取不一致');
  ok('画布持久化');
}

main()
  .then(() => {
    console.log(`\n冒烟通过：${results.length} 项全部成功`);
    process.exitCode = 0;
  })
  .catch((err) => {
    fail('冒烟中断', err.message);
    process.exitCode = 1;
  })
  .finally(() => {
    server?.kill('SIGTERM');
    setTimeout(() => {
      fs.rmSync(dataDir, { recursive: true, force: true });
      process.exit(process.exitCode ?? 0);
    }, 1000);
  });
