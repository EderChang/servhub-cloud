# ServHub · 设置向导容器（前端 Vue 静态页 + 后端 setup-backend.js）
#
# 基础镜像选型说明：
#   本镜像需要 "自带 docker CLI + 能装 Node/nginx"，这样才能在容器里通过 /var/run/docker.sock
#   去控宿主机的 docker daemon（执行 docker compose up 等）。
#
#   为什么选 docker:20-cli 而不是 docker:27-cli？
#   国内大量生产服务器跑的是 Ubuntu 20.04 自带的 docker.io 20.10.x，对应 containerd 1.5.x。
#   docker:27-cli 在容器里向这种旧 daemon 发起容器创建请求时，旧 containerd 会抛出：
#     "Unimplemented: failed to start shim: unsupported shim version (3): not implemented"
#   因为 docker 24+ 默认要求 containerd shim v3（io.containerd.runc.v2 + runtime v2 spec），
#   旧 containerd 不认识。降级到 docker:20-cli（docker CLI 20.x）后，
#   对宿主机 daemon 发出的 API / runtime spec 更保守，新旧 daemon 都能兼容。
#
#   如果你宿主机 Docker 已经是官方版本 24.x / 27.x（docker --version >= 24），
#   可以把下面这行改回 docker:27-cli，API 更现代，compose 插件更全。
#
FROM docker:20-cli

ENV NODE_VERSION=20.14.0-r0
ENV WIZARD_BACKEND_PORT=8787
ENV PROJECT_ROOT=/app/project

RUN apk add --no-cache nodejs npm nginx curl tini

# --- nginx 配置：前端静态页 + /api/* 反代到 setup-backend:8787 ---
COPY nginx-wizard.conf /etc/nginx/http.d/default.conf
COPY public /usr/share/nginx/html/wizard

# --- setup-backend 后端：纯 Node，零外部依赖 ---
COPY setup-backend.js /app/setup-backend.js

# --- entrypoint：同时拉起 nginx + node backend + 持续健康检查 ---
RUN mkdir -p /run/nginx /tmp/nginx-cache
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

EXPOSE 80
ENTRYPOINT ["/sbin/tini", "--", "/entrypoint.sh"]
