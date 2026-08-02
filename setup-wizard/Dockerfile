# ServHub · 设置向导容器（前端 Vue 静态页 + 后端 setup-backend.js）
# 使用官方 alpine + docker-cli 二合一：既跑 Node 向导服务，又能 exec docker compose。
FROM docker:27-cli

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
