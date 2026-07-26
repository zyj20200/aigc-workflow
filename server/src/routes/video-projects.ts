import type { FastifyInstance } from 'fastify';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { nanoid } from 'nanoid';
import type { ShotDTO } from '@aigc/shared';
import { db, schema } from '../db/index.js';
import { chatOnce } from '../llm.js';
import { generateAll, generateShot, getProject } from '../pipeline/shots.js';
import { enqueueAssemble } from '../pipeline/assemble.js';

const shotSchema = z.object({
  id: z.string(),
  prompt: z.string().max(4000),
  duration: z.number().min(1).max(15),
  mode: z.enum(['t2v', 'i2v']),
  firstFrameAssetId: z.number().nullable().optional(),
  chainTail: z.boolean(),
  modelConfigId: z.number().nullable().optional(),
  taskId: z.number().nullable().optional(),
  candidateAssetIds: z.array(z.number()).default([]),
  selectedAssetId: z.number().nullable().optional(),
});

const patchSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  idea: z.string().max(4000).optional(),
  style: z.string().max(1000).optional(),
  targetDuration: z.number().min(5).max(600).optional(),
  script: z.string().max(20000).optional(),
  shots: z.array(shotSchema).max(60).optional(),
  assemble: z
    .object({
      transition: z.enum(['cut', 'xfade', 'fadeblack']),
      transitionDuration: z.number().min(0.1).max(2),
      musicAssetId: z.number().nullable().optional(),
      width: z.number().int().min(128).max(3840),
      height: z.number().int().min(128).max(2160),
      fps: z.number().int().min(12).max(60),
    })
    .optional(),
  defaultVideoModelId: z.number().nullable().optional(),
  defaultImageModelId: z.number().nullable().optional(),
});

/** LLM 分镜结果的宽容解析：允许包裹在 markdown code fence 里 */
function parseScriptJson(text: string): { script: string; shots: { prompt: string; duration: number; mode?: string }[] } {
  const cleaned = text.replace(/^```(?:json)?\s*/m, '').replace(/```\s*$/m, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('LLM 未返回 JSON');
  const json = JSON.parse(cleaned.slice(start, end + 1));
  if (typeof json.script !== 'string' || !Array.isArray(json.shots)) throw new Error('JSON 缺少 script/shots 字段');
  return json;
}

export async function videoProjectsRoutes(app: FastifyInstance) {
  app.get('/api/video-projects', async () => {
    return db().select().from(schema.videoProjects).orderBy(desc(schema.videoProjects.updatedAt)).all();
  });

  app.get('/api/video-projects/:id', async (req, reply) => {
    try {
      return getProject(Number((req.params as any).id));
    } catch (err: any) {
      return reply.code(404).send({ error: err.message });
    }
  });

  app.post('/api/video-projects', async (req) => {
    const body = (req.body ?? {}) as { name?: string };
    return db()
      .insert(schema.videoProjects)
      .values({ name: body.name?.trim() || '未命名项目', targetDuration: 5, updatedAt: Date.now() })
      .returning()
      .get();
  });

  /** 基于全局上下文（剧本 + 前后分镜）优化单个分镜的画面描述 */
  app.post('/api/video-projects/:id/shots/:shotId/optimize', async (req, reply) => {
    const id = Number((req.params as any).id);
    const shotId = String((req.params as any).shotId);
    let project;
    try {
      project = getProject(id);
    } catch (err: any) {
      return reply.code(404).send({ error: err.message });
    }
    const idx = project.shots.findIndex((s) => s.id === shotId);
    if (idx < 0) return reply.code(404).send({ error: '分镜不存在' });
    const shot = project.shots[idx];
    if (!shot.prompt.trim()) return reply.code(400).send({ error: '该分镜还没有画面描述，先写一句再优化' });

    const context = project.shots
      .map((s, i) => `镜${i + 1}（${s.duration}s${s.chainTail ? '，续接上一镜结尾' : ''}）${i === idx ? '【待优化】' : ''}：${s.prompt || '（空）'}`)
      .join('\n');
    const system = `你是资深分镜师。用户会给出完整剧本和全部分镜，请只优化标记为【待优化】的那一个镜头的画面描述。
要求：
1. 与前后镜头保持角色形象、场景、光线、色调的一致，动作自然衔接（尤其注意上一镜的结尾状态和下一镜的开头状态）；
2. 描述具体、视觉化，包含镜头语言（景别/运镜/构图），适合直接交给视频生成模型；
3. 只输出优化后的画面描述文本本身，50-150 字，不要编号、引号、解释或 JSON；
4. 整体风格：${project.style || '不限'}。`;
    const user = `剧本：\n${project.script || '（无，仅有分镜）'}\n\n完整分镜列表：\n${context}\n\n请输出镜${idx + 1}优化后的画面描述。`;

    let optimized: string;
    try {
      const raw = await chatOnce(undefined, system, user);
      optimized = raw.trim().replace(/^["'「\s]+|["'」\s]+$/g, '').slice(0, 4000);
      if (!optimized) throw new Error('LLM 返回为空');
    } catch (err: any) {
      return reply.code(500).send({ error: `优化失败：${err.message}` });
    }

    // 写回：重读合并，避免覆盖并发的生成写回
    const fresh = getProject(id);
    const target = fresh.shots.find((s) => s.id === shotId);
    if (target) {
      target.prompt = optimized;
      db()
        .update(schema.videoProjects)
        .set({ shots: fresh.shots, updatedAt: Date.now() })
        .where(eq(schema.videoProjects.id, id))
        .run();
    }
    return { prompt: optimized };
  });

  app.patch('/api/video-projects/:id', async (req, reply) => {
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? '参数错误' });
    const id = Number((req.params as any).id);
    const data = { ...parsed.data };
    // 客户端整表提交 shots 时，合并服务端拥有的字段，避免覆盖生成过程的写回
    if (data.shots) {
      const cur = db().select().from(schema.videoProjects).where(eq(schema.videoProjects.id, id)).get();
      if (!cur) return reply.code(404).send({ error: '项目不存在' });
      const byId = new Map(cur.shots.map((s) => [s.id, s]));
      data.shots = data.shots.map((incoming) => {
        const server = byId.get(incoming.id);
        if (!server) return incoming;
        const candidates = [...new Set([...(server.candidateAssetIds ?? []), ...(incoming.candidateAssetIds ?? [])])];
        return {
          ...incoming,
          taskId: server.taskId ?? incoming.taskId ?? null,
          candidateAssetIds: candidates,
          // 客户端显式选了候选之一则尊重；否则保留服务端的选片
          selectedAssetId:
            incoming.selectedAssetId != null && candidates.includes(incoming.selectedAssetId)
              ? incoming.selectedAssetId
              : (server.selectedAssetId ?? incoming.selectedAssetId ?? null),
        };
      });
    }
    const row = db()
      .update(schema.videoProjects)
      .set({ ...data, updatedAt: Date.now() })
      .where(eq(schema.videoProjects.id, id))
      .returning()
      .get();
    if (!row) return reply.code(404).send({ error: '项目不存在' });
    return row;
  });

  app.delete('/api/video-projects/:id', async (req, reply) => {
    const row = db()
      .delete(schema.videoProjects)
      .where(eq(schema.videoProjects.id, Number((req.params as any).id)))
      .returning()
      .get();
    if (!row) return reply.code(404).send({ error: '项目不存在' });
    return { ok: true };
  });

  /** AI 生成剧本与分镜 */
  app.post('/api/video-projects/:id/script', async (req, reply) => {
    const id = Number((req.params as any).id);
    let project;
    try {
      project = getProject(id);
    } catch (err: any) {
      return reply.code(404).send({ error: err.message });
    }
    const body = (req.body ?? {}) as { idea?: string; style?: string; targetDuration?: number };
    const idea = body.idea ?? project.idea;
    const style = body.style ?? project.style;
    const targetDuration = body.targetDuration ?? project.targetDuration;
    if (!idea.trim()) return reply.code(400).send({ error: '请先填写创意/主题' });

    const shotCount = Math.max(1, Math.round(targetDuration / 8));
    const system = `你是专业的短视频导演。根据用户的创意生成剧本和分镜表。
必须输出严格的 JSON（不要 markdown 代码块外的任何文字）：
{"script":"完整剧本文字","shots":[{"prompt":"该镜头的画面描述（具体、视觉化、含镜头语言）","duration":秒数,"mode":"t2v"}]}
要求：共约 ${shotCount} 个镜头；每镜 duration 在 3-15 秒之间，总时长约 ${targetDuration} 秒；每个 prompt 独立完整（不依赖上下文也能生成正确画面），保持角色与风格描述的一致性；风格：${style || '不限'}。`;

    let parsedJson: ReturnType<typeof parseScriptJson>;
    try {
      const first = await chatOnce(undefined, system, idea);
      try {
        parsedJson = parseScriptJson(first);
      } catch {
        // 一次重试，强调仅输出 JSON
        const second = await chatOnce(undefined, system + '\n再次强调：只输出 JSON 本身。', idea);
        parsedJson = parseScriptJson(second);
      }
    } catch (err: any) {
      return reply.code(500).send({ error: `剧本生成失败：${err.message}` });
    }

    const shots: ShotDTO[] = parsedJson.shots.slice(0, 60).map((s, i) => ({
      id: nanoid(8),
      prompt: String(s.prompt ?? '').slice(0, 4000),
      duration: Math.min(15, Math.max(1, Math.round(Number(s.duration) || 5))),
      mode: 't2v', // 续接镜头在生成时自动转 i2v
      firstFrameAssetId: null,
      chainTail: i > 0, // 默认后续镜头尾帧续接
      modelConfigId: null,
      taskId: null,
      candidateAssetIds: [],
      selectedAssetId: null,
    }));

    const row = db()
      .update(schema.videoProjects)
      .set({ idea, style, targetDuration, script: parsedJson.script, shots, updatedAt: Date.now() })
      .where(eq(schema.videoProjects.id, id))
      .returning()
      .get();
    return row;
  });

  app.post('/api/video-projects/:id/shots/:shotId/generate', async (req, reply) => {
    try {
      const task = await generateShot(Number((req.params as any).id), String((req.params as any).shotId));
      return task;
    } catch (err: any) {
      return reply.code(400).send({ error: err.message });
    }
  });

  app.post('/api/video-projects/:id/generate-all', async (req, reply) => {
    try {
      return await generateAll(Number((req.params as any).id));
    } catch (err: any) {
      return reply.code(400).send({ error: err.message });
    }
  });

  app.post('/api/video-projects/:id/assemble', async (req, reply) => {
    try {
      return enqueueAssemble(Number((req.params as any).id));
    } catch (err: any) {
      return reply.code(400).send({ error: err.message });
    }
  });
}
