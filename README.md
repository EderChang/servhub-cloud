# ServHubinternal workbench

一站式客服与工单数字化管理平台。

## 功能

- 工单管理（多状态流转、自定义字段）
- 知识库（FAQ / 话术工具）
- 数据看板（ECharts 可视化）
- 发票管理
- 多租户品牌自定义
- 基于激活码的授权系统

## 技术栈

| 层 | 技术 |
|---|---|
| 后端 | NestJS + Prisma + PostgreSQL |
| 前端 | React + Vite + Ant Design Pro + ECharts |
| 部署 | Docker Compose（Nginx + 后端 + PostgreSQL + Redis） |
| 项目结构 | npm workspaces monorepo |

## 快速开始

```bash
# 克隆
git clone git@github.com:EderChang/JUGUANG-Customer-service-workdesk.git
cd JUGUANG-Customer-service-workdesk

# 配置 License Key（必须，联系 EderChang@outlook.com 获取）
cp .env.example .env
# 编辑 .env 填入 LICENSE_KEY_ID 和 LICENSE_CLIENT_KEY

# 本地开发
npm install
npm run dev

# Docker 部署
docker compose --env-file .env.production up -d --build
```

首次启动后进入激活页面，使用授权服务器（cdkf.work）生成的激活码完成激活即可使用。

## License

本系统使用基于激活码的授权机制，商业使用请联系 EderChang@outlook.com 获取授权。
