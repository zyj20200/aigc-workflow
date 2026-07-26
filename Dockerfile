# ---- 构建阶段 ----
FROM node:24-bookworm-slim AS builder
WORKDIR /app

# 国内网络友好：默认走 npmmirror（可用 --build-arg NPM_REGISTRY=… 覆盖）；
# 同时清空宿主注入的代理（127.0.0.1 代理在容器内不可达）
ARG NPM_REGISTRY=https://registry.npmmirror.com
ENV CI=true \
    HTTP_PROXY= HTTPS_PROXY= http_proxy= https_proxy= \
    npm_config_registry=$NPM_REGISTRY \
    npm_config_better_sqlite3_binary_host_mirror=https://npmmirror.com/mirrors/better-sqlite3 \
    FFMPEG_BINARIES_URL=https://npmmirror.com/mirrors/ffmpeg-static

RUN npm i -g pnpm@10

# 先复制清单以利用层缓存
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm build

# ---- 运行阶段 ----
FROM node:24-bookworm-slim
ARG NPM_REGISTRY=https://registry.npmmirror.com
ENV CI=true \
    NODE_ENV=production \
    PORT=8787 \
    DATA_DIR=/app/data \
    HTTP_PROXY= HTTPS_PROXY= http_proxy= https_proxy= \
    npm_config_registry=$NPM_REGISTRY \
    npm_config_better_sqlite3_binary_host_mirror=https://npmmirror.com/mirrors/better-sqlite3 \
    FFMPEG_BINARIES_URL=https://npmmirror.com/mirrors/ffmpeg-static
WORKDIR /app

RUN npm i -g pnpm@10

# 仅安装 server 的生产依赖（web 的 react 等纯前端依赖不进运行镜像）
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
RUN pnpm install --frozen-lockfile --filter @aigc/server --prod

COPY shared ./shared
COPY --from=builder /app/server/dist server/dist
COPY --from=builder /app/web/dist web/dist

VOLUME /app/data
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8787/api/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"

CMD ["node", "server/dist/server/src/index.js"]
