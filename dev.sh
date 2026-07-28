#!/usr/bin/env bash
# 一键启动脚本 - 本地开发环境
# 启动: 后端 (NestJS :4000) + 前端 (Vite :5173)
# 使用: ./dev.sh

set -e

# 项目根目录
PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$PROJECT_ROOT"

# 颜色
GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[0;33m'
RED='\033[0;31m'
NC='\033[0m' # No Color

echo -e "${GREEN}================================================${NC}"
echo -e "${GREEN}  EasyGanGan 客服管理工作台系统 - 本地开发环境启动${NC}"
echo -e "${GREEN}================================================${NC}"
echo ""

# 检查 Node.js
if ! command -v node &> /dev/null; then
  # 尝试加载本地安装的 Node
  if [ -f "$HOME/.local/node/bin/node" ]; then
    export PATH="$HOME/.local/node/bin:$PATH"
  else
    echo -e "${RED}错误: 未找到 Node.js, 请先安装 (>=20.0.0)${NC}"
    exit 1
  fi
fi

NODE_VERSION=$(node -v | cut -d'v' -f2 | cut -d'.' -f1)
if [ "$NODE_VERSION" -lt 20 ]; then
  echo -e "${RED}错误: Node.js 版本需 >= 20 (当前: $(node -v))${NC}"
  exit 1
fi

echo -e "${BLUE}Node 版本: $(node -v)${NC}"
echo -e "${BLUE}npm 版本: $(npm -v)${NC}"
echo ""

# 加载 .env
if [ -f .env ]; then
  echo -e "${YELLOW}加载 .env 配置...${NC}"
  set -a
  source .env
  set +a
fi

# 安装依赖 (如果 node_modules 不存在)
if [ ! -d "node_modules" ]; then
  echo -e "${YELLOW}首次启动, 安装依赖...${NC}"
  npm install --no-audit --no-fund
fi

# 生成 Prisma Client (如果不存在)
if [ ! -d "packages/backend/node_modules/.prisma/client" ]; then
  echo -e "${YELLOW}生成 Prisma Client...${NC}"
  npm -w @easygangan/backend run prisma:generate
fi

# 数据库迁移 (如果数据库不存在)
if [ ! -f "packages/backend/prisma/dev.db" ]; then
  echo -e "${YELLOW}首次启动, 创建数据库 + 迁移...${NC}"
  npm -w @easygangan/backend run prisma:migrate
fi

# 构建共享包
if [ ! -d "packages/shared/dist" ]; then
  echo -e "${YELLOW}构建共享包 @easygangan/shared...${NC}"
  npm -w @easygangan/shared run build
fi

echo ""
echo -e "${GREEN}启动服务...${NC}"
echo -e "  ${BLUE}后端 API:${NC} http://localhost:4000"
echo -e "  ${BLUE}API 文档:${NC} http://localhost:4000/api/docs"
echo -e "  ${BLUE}前端 UI:${NC} http://localhost:5173"
echo ""
echo -e "${YELLOW}默认管理员账号: admin / admin@123456${NC}"
echo -e "${YELLOW}按 Ctrl+C 停止所有服务${NC}"
echo ""

# 捕获退出信号
cleanup() {
  echo ""
  echo -e "${YELLOW}正在停止所有服务...${NC}"
  kill $BACKEND_PID $FRONTEND_PID 2>/dev/null || true
  wait $BACKEND_PID $FRONTEND_PID 2>/dev/null || true
  echo -e "${GREEN}已停止${NC}"
  exit 0
}
trap cleanup SIGINT SIGTERM EXIT

# 启动后端 (后台)
echo -e "${BLUE}启动后端 (NestJS, :4000)...${NC}"
cd packages/backend
npm run start:dev &
BACKEND_PID=$!
cd "$PROJECT_ROOT"

# 等待后端就绪
echo -ne "${YELLOW}等待后端就绪...${NC}"
for i in $(seq 1 30); do
  if curl -s http://localhost:4000/api/settings/public > /dev/null 2>&1; then
    echo -e " ${GREEN}OK${NC}"
    break
  fi
  echo -n "."
  sleep 1
done
echo ""

# 启动前端 (后台)
echo -e "${BLUE}启动前端 (Vite, :5173)...${NC}"
cd packages/frontend
npm run dev &
FRONTEND_PID=$!
cd "$PROJECT_ROOT"

# 等待前端就绪
echo -ne "${YELLOW}等待前端就绪...${NC}"
for i in $(seq 1 30); do
  if curl -s http://localhost:5173/ > /dev/null 2>&1; then
    echo -e " ${GREEN}OK${NC}"
    break
  fi
  echo -n "."
  sleep 1
done
echo ""

echo ""
echo -e "${GREEN}================================================${NC}"
echo -e "${GREEN}  ✅ 启动完成!${NC}"
echo -e "${GREEN}================================================${NC}"
echo -e "  ${BLUE}前端:${NC}      http://localhost:5173"
echo -e "  ${BLUE}后端 API:${NC}   http://localhost:4000"
echo -e "  ${BLUE}Swagger:${NC}    http://localhost:4000/api/docs"
echo -e "  ${BLUE}账号:${NC}      admin / admin@123456"
echo -e "${GREEN}================================================${NC}"
echo ""

# 等待子进程
wait
