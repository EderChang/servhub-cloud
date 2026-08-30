# ServHub 客服一体化平台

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

本项目使用 Gitee 私有仓库。全新服务器请先使用 Git HTTPS 和临时内存凭据缓存克隆安装程序，再运行一键安装器。不要使用未认证的 raw 地址，也不要把 Token 拼进仓库 URL。

完整命令、更新步骤和常见错误见：[ServHub 安装更新与运维手册](docs/ServHub-安装更新与运维手册.html)。

默认访问端口为 `8090`，管理员账号为 `admin`。首次安装自动生成的管理员密码会在结束时显示一次，请立即保存并在登录后修改。

Gitee Token 只在 Git 凭据提示中输入，Client Key 只写入服务器的 `.secrets/license-client-key`。两者都不应写入 Git remote、命令历史或项目文件。

已有服务器更新时也可以重复执行同一条命令。安装器会保留 `.env.production`、授权 Secret 和 Docker 数据卷，不执行 `down -v`，也不会强制覆盖存在本地改动的源码。

### 手动 Docker 部署

```bash
git clone --depth 1 https://gitee.com/xelloss-zhanggangan/sverhub.git /opt/sverhub
cd /opt/sverhub
chmod +x deploy.sh setup-wizard.sh

# 准备 .secrets/license-client-key 后执行
./deploy.sh
```

### 生产环境嵌入代理

需要兼容拒绝 iframe 的第三方页面时，必须给独立嵌入代理配置一个与主站不同的 HTTPS 子域名。不要在生产环境填写 `localhost`，否则每个访问者的浏览器都会尝试连接其自己的电脑。

```env
EMBED_PROXY_PUBLIC_URL=https://embed.example.com
EMBED_PROXY_SECRET=请替换为至少32位的高强度随机值
```

将 `embed.example.com` 的反向代理上游指向部署服务器的 `8091` 端口，并确保该域名已配置有效 HTTPS 证书。主站和 `embed-proxy` 服务必须使用完全相同的 `EMBED_PROXY_SECRET`；缺少生产代理地址时，后端会明确拒绝创建兼容嵌入会话，避免错误回退到本机地址。

首次启动后进入激活页面，使用授权服务器（cdkf.work）生成的激活码完成激活即可使用。

## License

本系统使用基于激活码的授权机制，商业使用请联系微信：`unknownuser0726`。

免费试用申请：[https://cdkf.work/auth/trial](https://cdkf.work/auth/trial)
