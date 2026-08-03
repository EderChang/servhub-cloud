# 客策 ServHub · Docker 通用部署与运维手册

> 本手册适用于以下项目结构：**Monorepo + NestJS（后端）+ React/Vite（前端）+ Prisma + PostgreSQL + Nginx**
> 通过 Docker Compose 一键编排 4 个核心服务：`db`（PostgreSQL）、`backend`（NestJS）、`embed-proxy`（嵌入代理）、`frontend`（Nginx）。

---

## 一、前置准备（服务器环境）

### 1.1 服务器最低配置

| 部署模式 | CPU | 内存 | 磁盘 | 系统 |
|---|---|---|---|---|
| 标准生产环境 | 2 核 | 2 GB | 40 GB SSD | Ubuntu 22.04 / Debian 12 / CentOS 7+ |
| 低内存优化版 | 1 核 | 1 GB | 20 GB SSD | 同上 |
| 推荐生产环境 | 4 核 | 4 GB+ | 100 GB SSD+ | 同上 |

### 1.2 安装 Docker 与 Docker Compose（一键脚本）

#### Ubuntu / Debian：
```bash
# 1. 卸载旧版（若有）
sudo apt-get remove -y docker docker-engine docker.io containerd runc 2>/dev/null || true

# 2. 安装依赖并添加 Docker 官方 GPG 密钥
sudo apt-get update
sudo apt-get install -y ca-certificates curl gnupg lsb-release
sudo mkdir -p /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg

# 3. 添加仓库并安装
echo \
  "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu \
  $(lsb_release -cs) stable" | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin

# 4. 免 sudo（重新登录后生效）
sudo usermod -aG docker $USER

# 5. 设置开机自启
sudo systemctl enable docker && sudo systemctl start docker

# 6. 验证
docker --version          # 建议 24.0+
docker compose version    # 建议 v2.20+
```

#### CentOS / RHEL / 宝塔面板服务器：
```bash
sudo yum install -y yum-utils
sudo yum-config-manager --add-repo https://download.docker.com/linux/centos/docker-ce.repo
sudo yum install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
sudo systemctl enable docker && sudo systemctl start docker
docker --version && docker compose version
```

### 1.3 可选：配置 Docker 镜像加速（国内服务器必做）
```bash
sudo mkdir -p /etc/docker
sudo tee /etc/docker/daemon.json <<'EOF'
{
  "registry-mirrors": [
    "https://docker.m.daocloud.io",
    "https://docker.1ms.run",
    "https://hub.rat.dev"
  ],
  "log-driver": "local",
  "log-opts": {
    "max-size": "10m",
    "max-file": "3"
  }
}
EOF
sudo systemctl daemon-reload && sudo systemctl restart docker
```

---

## 二、拉取代码与首次部署

### 2.1 拉取项目代码
```bash
# 方式 A：从 Gitee 仓库克隆（推荐，推荐用下面的带 Token 一条命令，全程无需输入账号密码）
# 一条命令：带 Gitee Token 拉取（服务器上全程不用输账号密码）\nGITEE_TOKEN=26ef8d277ac1eabc85087e2f87d7776b bash -c 'git clone https://xelloss-zhanggangan:$GITEE_TOKEN@gitee.com/xelloss-zhanggangan/sverhub.git sverhub && cd sverhub && chmod +x deploy.sh && ./deploy.sh --setup'\n
# 普通克隆（之后 pull 需要账号密码，不推荐）
git clone https://xelloss-zhanggangan:26ef8d277ac1eabc85087e2f87d7776b@gitee.com/xelloss-zhanggangan/sverhub.git
cd sverhub

# 方式 B：从本地上传（scp / rsync / 宝塔文件管理上传 zip）
# scp -P 22 ./sverhub.zip user@server:/opt/ && unzip sverhub.zip
```

### 2.2 配置生产环境变量（**必做，否则启动失败**）

项目根目录已提供 `.env.example` 作为模板。复制一份为 `.env.production`：

```bash
cp .env.example .env.production
```

#### 方法一：一键生成随机密钥（推荐）
```bash
# 如果项目有 deploy.sh，直接运行：
chmod +x deploy.sh && ./deploy.sh --setup

# 它会自动生成以下 5 个随机 64 位密钥并写入 .env.production：
#   POSTGRES_PASSWORD
#   JWT_ACCESS_SECRET
#   JWT_REFRESH_SECRET
#   MAIL_CONFIG_SECRET
#   EMBED_PROXY_SECRET
```

#### 方法二：手动填写 `.env.production`（以下为必填项）
```bash
# ===== 必须手工填写的 8 个变量 =====

# 1. PostgreSQL 密码（32位随机，用 openssl rand -hex 32 生成）
POSTGRES_PASSWORD=________________________________

# 2. JWT 密钥（两个不能相同）
JWT_ACCESS_SECRET=________________________________
JWT_REFRESH_SECRET=________________________________

# 3. 初始管理员密码（首次登录用，之后可在后台改）
ADMIN_PASSWORD=________________________________

# 4. 邮箱配置加密密钥（即使暂时不用邮箱也必须填）
MAIL_CONFIG_SECRET=________________________________

# 5. 嵌入代理密钥（不用嵌入功能也要填）
EMBED_PROXY_SECRET=________________________________

# 6. 授权系统的 3 个变量（找授权服务提供方获取）
LICENSE_KEY_ID=________________________          # 例：8244cd4c4bb7fb25
LICENSE_CLIENT_KEY=________________________      # 例：d4ce365215ee9966e...
LICENSE_BASE_URL=https://cdkf.work/auth

# ===== 其他可选（保持默认即可） =====
# 对外端口
SERVHUB_HTTP_PORT=8090          # 主站 HTTP 端口
SERVHUB_EMBED_PROXY_PORT=8091   # 嵌入代理端口
# 首次管理员账号
ADMIN_USERNAME=admin
ADMIN_EMAIL=admin@example.com
```

> 一键生成随机密码的 3 个小工具：
> ```bash
> openssl rand -hex 32   # 生成 64 位十六进制
> openssl rand -base64 32
> # 或一次性生成 5 个密码写入环境变量
> for i in 1 2 3 4 5; do openssl rand -hex 32; done
> ```

### 2.3 一键启动所有服务

#### 标准部署（内存 >= 2 GB）：
```bash
cd sverhub
# 首次会自动构建镜像，大约 5~15 分钟（取决于服务器网络）
docker compose --env-file .env.production up -d --build

# 查看构建与启动日志（实时）
docker compose --env-file .env.production logs -f --tail=50
```

#### 低内存服务器（内存 1 GB 左右）：
```bash
# 使用专门的低内存编排文件，数据库/后端内存上限会下调到 256MB
docker compose -f docker-compose.low-memory.yml \
  --env-file .env.production up -d --build

# 查看日志
docker compose -f docker-compose.low-memory.yml \
  --env-file .env.production logs -f --tail=50
```

### 2.4 验证启动是否成功

所有容器状态为 `healthy` 即代表成功：
```bash
$ docker compose ps

NAME                  IMAGE                    STATUS   ...   PORTS
servhub_db            postgres:16-alpine       healthy  ...
servhub_backend       servhub-backend:local    healthy  ...
servhub_embed_proxy   servhub-backend:local    healthy  ...   0.0.0.0:8091->4100/tcp
servhub_frontend      servhub-frontend:local   running  ...   0.0.0.0:8090->80/tcp
```

然后浏览器打开 `http://<服务器IP>:8090`，用配置的 `ADMIN_USERNAME / ADMIN_PASSWORD` 登录即可。

---

## 三、日常运维常用命令速查表

### 3.1 服务启停与状态
```bash
# 进入项目目录后执行
cd /opt/sverhub

# 查看服务状态
docker compose --env-file .env.production ps
docker compose --env-file .env.production top   # 看容器内进程

# 启动/停止/重启（全服务）
docker compose --env-file .env.production start
docker compose --env-file .env.production stop
docker compose --env-file .env.production restart

# 单独重启某一个服务（例如修改了前端代码后只重启 frontend）
docker compose --env-file .env.production restart backend
docker compose --env-file .env.production restart frontend

# 彻底停止并删除容器（保留数据库/上传数据卷，下次启动数据还在）
docker compose --env-file .env.production down

# 停止 + 删除容器 + 删除数据卷（⚠️ 会清空数据库和上传文件，慎用！）
docker compose --env-file .env.production down -v
```

### 3.2 代码更新后重新部署
```bash
cd /opt/sverhub

# 1. 拉取最新代码
git pull origin main

# 2. 重新构建并平滑重启（只会重建有变化的服务）
docker compose --env-file .env.production up -d --build

# 3. 只重建某一个服务（更快）
docker compose --env-file .env.production up -d --build --no-deps backend
docker compose --env-file .env.production up -d --build --no-deps frontend

# 4. 清理旧的无用镜像（释放磁盘空间，建议每月执行一次）
docker image prune -f
docker builder prune -f
```

### 3.3 查看日志（排查问题神器）
```bash
# 所有服务实时日志
docker compose --env-file .env.production logs -f

# 只看后端日志（最常用，接口报错都在这里）
docker compose --env-file .env.production logs -f backend

# 只看数据库日志
docker compose --env-file .env.production logs -f db

# 只看最后 200 行，非实时
docker compose --env-file .env.production logs --tail=200 backend

# 只看某个时间段的错误（带 grep）
docker compose --env-file .env.production logs backend 2>&1 | grep -i "error\|exception" | tail -50
```

### 3.4 进入容器内部调试
```bash
# 进入后端容器（可执行 prisma 命令、node 脚本等）
docker compose --env-file .env.production exec backend sh

# 进入 PostgreSQL 容器，用 psql 操作数据库
docker compose --env-file .env.production exec db sh
# 然后在容器内执行：
psql -U servhub -d servhub_system
# \dt                # 查看所有表
# \d tablename       # 查看表结构
# SELECT * FROM users LIMIT 5;
# \q                 # 退出 psql

# 进入前端 Nginx 容器
docker compose --env-file .env.production exec frontend sh
```

---

## 四、数据备份与恢复（生产必备）

### 4.1 自动每日备份（推荐添加到 crontab）
```bash
# 创建备份脚本
cat > /opt/sverhub/backup.sh <<'EOF'
#!/bin/bash
BACKUP_DIR="/opt/sverhub/backups"
DATE=$(date +%Y%m%d_%H%M%S)
mkdir -p $BACKUP_DIR

# 1. 备份 PostgreSQL 数据库（SQL 文件 + GZIP 压缩）
cd /opt/sverhub
docker compose --env-file .env.production exec -T db \
  pg_dump -U servhub servhub_system \
  | gzip > $BACKUP_DIR/servhub_db_$DATE.sql.gz

# 2. 备份上传文件（附件/头像/OCR识别图等）
docker run --rm \
  -v sverhub_uploads:/data \
  -v $BACKUP_DIR:/backup \
  alpine tar czf /backup/servhub_uploads_$DATE.tar.gz -C /data .

# 3. 备份授权配置
docker run --rm \
  -v sverhub_license_data:/data \
  -v $BACKUP_DIR:/backup \
  alpine tar czf /backup/servhub_license_$DATE.tar.gz -C /data .

# 4. 只保留最近 30 天的备份
find $BACKUP_DIR -type f -mtime +30 -delete

echo "[$DATE] Backup completed"
EOF
chmod +x /opt/sverhub/backup.sh

# 加入 crontab 每天凌晨 2:30 自动备份
crontab -e
# 添加这一行：
30 2 * * * /opt/sverhub/backup.sh >> /opt/sverhub/backups/backup.log 2>&1
```

### 4.2 手动备份
```bash
# 立即备份一次
/opt/sverhub/backup.sh
ls -lh /opt/sverhub/backups/
```

### 4.3 恢复数据库（从 SQL 文件）
```bash
# ⚠️ 恢复会覆盖当前数据库，请确保已备份最新数据！
# 先停后端服务，避免恢复过程中写入
docker compose --env-file .env.production stop backend embed-proxy

# 解压并恢复 SQL
gunzip -c /opt/sverhub/backups/servhub_db_YYYYMMDD_HHMMSS.sql.gz \
  | docker compose --env-file .env.production exec -T db \
      psql -U servhub servhub_system

# 恢复后启动服务
docker compose --env-file .env.production start backend embed-proxy
```

### 4.4 迁移到新服务器（完整搬家流程）
```bash
# ========== 在旧服务器上执行 ==========
# 1. 打包数据库 + 上传文件
/opt/sverhub/backup.sh
ls -lh /opt/sverhub/backups/   # 记住最新的三个文件名
# 2. 下载到本地（或直接 rsync 到新服务器）
# scp -P 22 root@old-server:/opt/sverhub/backups/*.gz ./

# ========== 在新服务器上执行 ==========
# 1. 按本文 "一、前置准备" 装好 Docker
# 2. 克隆代码并配置 .env.production（密码等可以沿用旧的）
git clone https://xelloss-zhanggangan:26ef8d277ac1eabc85087e2f87d7776b@gitee.com/xelloss-zhanggangan/sverhub.git
cd sverhub && cp .env.example .env.production
# 编辑 .env.production 填入之前的配置（POSTGRES_PASSWORD 必须和旧库一致）
# 3. 先只启动 db，准备恢复
docker compose --env-file .env.production up -d db
sleep 15
# 4. 恢复数据库 + 上传文件 + 授权数据
gunzip -c servhub_db_*.sql.gz \
  | docker compose --env-file .env.production exec -T db psql -U servhub servhub_system
docker run --rm -v sverhub_uploads:/data -v $(pwd):/backup alpine \
  tar xzf /backup/servhub_uploads_*.tar.gz -C /data
docker run --rm -v sverhub_license_data:/data -v $(pwd):/backup alpine \
  tar xzf /backup/sverhub_license_*.tar.gz -C /data
# 5. 完整启动所有服务
docker compose --env-file .env.production up -d --build
```

---

## 五、宝塔面板 + 域名 + HTTPS 配置

使用宝塔（BT Panel）反向代理到 Docker 的 8090 端口，实现域名访问 + 自动 SSL：

### 5.1 在宝塔面板添加站点
1. 宝塔 → 网站 → 添加站点
   - 域名：填写你的域名，如 `crm.yourcompany.com`
   - PHP版本：**纯静态**
   - 数据库：不创建
2. 进入站点设置 → **反向代理** → 添加反向代理：
   - 代理名称：`servhub`
   - 目标URL：`http://127.0.0.1:8090`
   - 发送域名：`$host`
3. 站点设置 → **SSL** → Let's Encrypt → 申请免费证书 → 开启"强制HTTPS"

### 5.2 修改 `.env.production` 中的域名
```env
# 改为实际域名
APP_PUBLIC_URL=https://crm.yourcompany.com
CORS_ORIGIN=https://crm.yourcompany.com
# 如果有嵌入代理，也要配一个单独的 HTTPS 子域名
EMBED_PROXY_PUBLIC_URL=https://embed.yourcompany.com
```

修改后**不需要重建镜像**，重启容器即可：
```bash
docker compose --env-file .env.production restart
```

### 5.3 嵌入代理的宝塔反向代理（可选）
同理在宝塔新增站点 `embed.yourcompany.com`，反向代理到 `http://127.0.0.1:8091`，同样申请 SSL 证书即可。

---

## 六、常见问题 FAQ

### Q1. 浏览器打开 IP:8090 无法访问？
```bash
# 检查 1：容器是否都在 running/healthy
docker compose --env-file .env.production ps
# 检查 2：端口是否真的在监听
ss -tlnp | grep -E "8090|8091"
# 检查 3：防火墙是否放行 8090/8091
#   Ubuntu:  ufw allow 8090/tcp && ufw allow 8091/tcp
#   CentOS:  firewall-cmd --permanent --add-port=8090/tcp
#            firewall-cmd --reload
#   云服务器（阿里云/腾讯云/华为云）：安全组放行 8090、8091、443、80
```

### Q2. 后端容器一直 `restarting` / `unhealthy`？
看后端日志找错误原因（90% 的情况是下面三种之一）：
```bash
docker compose --env-file .env.production logs backend --tail=100
```

**常见原因A：PostgreSQL 密码或环境变量没填对**
- 报错关键字：`password authentication failed`、`connection refused`
- 解决：检查 `.env.production` 中 `POSTGRES_PASSWORD` 是否真的改了；如果先启动过 db 再改密码，数据库文件里保留的还是**第一次的密码**，需要：
  ```bash
  docker compose --env-file .env.production down -v    # ⚠️ 删库
  docker compose --env-file .env.production up -d --build
  ```

**常见原因B：授权系统的 3 个 LICENSE 变量未填**
- 报错关键字：`license`、`signature`、`401`、`unauthorized`
- 解决：在授权管理后台 https://cdkf.work/auth/admin/ 生成 SDK 密钥，填入 `LICENSE_KEY_ID / LICENSE_CLIENT_KEY`

**常见原因C：Prisma 数据库迁移失败**
- 报错关键字：`PrismaClientInitializationError`、`migration`
- 解决：手动执行迁移
  ```bash
  docker compose --env-file .env.production exec backend sh
  cd packages/backend && npx prisma migrate deploy
  ```

### Q3. 前端页面空白或 CSS/JS 404？
- 先确认 frontend 容器在运行，构建时没报错
- 看前端构建日志：
  ```bash
  docker compose --env-file .env.production build frontend --no-cache
  ```
- 或者进容器检查文件是否真的生成了：
  ```bash
  docker compose --env-file .env.production exec frontend sh -c "ls /usr/share/nginx/html/"
  ```
- 应该有 `index.html` + `assets/` 目录，没有就是构建失败，需要看构建阶段的 npm install / npm run build 输出。

### Q4. 小内存服务器（1GB）OOM（内存溢出）自动杀死容器？
- 必须使用低内存编排文件：`docker-compose.low-memory.yml`
- 再加一个 Linux Swap 交换分区（虚拟内存）：
  ```bash
  # 创建 2GB swap
  sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
  sudo mkswap /swapfile && sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
  free -h   # 看 Swap 那一行
  ```

### Q5. 忘记管理员密码怎么办？
两种方式：
- 方式 A（推荐）：直接改 `.env.production` 中的 `ADMIN_PASSWORD`，然后执行 **backend 容器重启**。后端启动时会校验该账号，不存在就创建/重置。
  ```bash
  docker compose --env-file .env.production restart backend
  ```
- 方式 B：进数据库直接改 users 表的 passwordHash 字段。

### Q6. 如何修改端口？
编辑 `.env.production` 的 `SERVHUB_HTTP_PORT` 和 `SERVHUB_EMBED_PROXY_PORT`，然后：
```bash
docker compose --env-file .env.production up -d    # 会自动重建端口映射
```

### Q7. 下载向导脚本时返回 `curl: (22) The requested URL returned error: 403`？
**根本原因**：`sverhub` 仓库是私有的，Gitee 对 `.../raw/main/setup-wizard.sh` 这种直链风控极严，哪怕带 `?access_token=` 也会随机 403。

**解决：永远不要用 raw 直链下载**，直接用下面两条之一（任选一条复制到服务器粘贴即可）：

```bash
# 方案 A · 最稳：git clone（推荐）
WIZARD_PORT=8088 INSTALL_DIR=/opt/sverhub GITEE_TOKEN=26ef8d277ac1eabc85087e2f87d7776b bash -c '
  set -e
  command -v git >/dev/null 2>&1 || (apt-get update -qq && apt-get install -y -qq git 2>/dev/null || yum install -y -q git 2>/dev/null)
  mkdir -p "$(dirname "$INSTALL_DIR")"
  [ ! -d "$INSTALL_DIR" ] && git clone --depth 20 "https://xelloss-zhanggangan:$GITEE_TOKEN@gitee.com/xelloss-zhanggangan/sverhub.git" "$INSTALL_DIR"
  cd "$INSTALL_DIR" && chmod +x setup-wizard.sh deploy.sh && exec ./setup-wizard.sh
'
```

```bash
# 方案 B · 兜底：Gitee Contents API + Base64（只要服务器有 python3 就能跑，100% 不 403）
bash <(curl -fsSL -L \
  "https://gitee.com/api/v5/repos/xelloss-zhanggangan/sverhub/contents/setup-wizard.sh?access_token=26ef8d277ac1eabc85087e2f87d7776b&ref=main" \
  | python3 -c "import sys,json,base64; sys.stdout.write(base64.b64decode(json.load(sys.stdin)['content']).decode())")
```

### Q8. 服务器完全无法访问 gitee.com（内网 / 公司防火墙 / DNS 被污染）？
三种方式任选：
- **A. 本地 scp/rsync 推过去**：在你自己的 macOS/Windows 电脑上 `git clone` 好项目（macOS 本机用上面方案 A/B 都能下载），然后 `scp -P 22 -r ./sverhub root@服务器IP:/opt/`
- **B. 宝塔上传 zip**：把项目打成 zip，宝塔面板「文件 → 上传 → 解压到 /opt/sverhub」，然后在宝塔终端 `cd /opt/sverhub && chmod +x setup-wizard.sh && ./setup-wizard.sh`
- **C. 宝塔 Git 插件**：在宝塔软件商店装「Git 管理」，URL 填 `https://xelloss-zhanggangan:26ef8d277ac1eabc85087e2f87d7776b@gitee.com/xelloss-zhanggangan/sverhub.git`，路径选 `/opt/sverhub`，拉完在终端跑脚本。

### Q9. 启动向导时报 `unsupported shim version (3): not implemented` / `failed to start shim`？
**根因**：服务器上装的是 Ubuntu 自带的 `docker.io`（Docker 20.10 甚至更早），对应 containerd 1.5.x，不认识 containerd shim v3 API。setup-wizard 容器里的 docker CLI 会通过 `/var/run/docker.sock` 去控宿主机 daemon，宿主机旧 containerd 收到新 spec 直接报错。注意：仅把 setup-wizard 基础镜像从 docker:27→docker:20-cli 降级**不一定够**——即使向导容器能起来，当你在向导页面点"一键部署"的那一刻，容器内 docker CLI 调 `docker compose up` 拉 sverhub 的 4 个业务容器，还是会向宿主机旧 containerd 发 shim v3 请求，还是会炸。

**三条修复路径任选（优先方案 A · 原生模式，最快最稳；其次方案 C · 升级 Docker，一劳永逸）：**

- **方案 A · 强烈推荐（最快，立即可用，不折腾）**：加 `RUN_NATIVE=1` 重跑 setup-wizard，向导直接在宿主机起（装 node+nginx，30 秒就能进向导），**从根本上消灭 "容器内 docker CLI → 宿主机旧 docker daemon" 这条链路。无论 Docker 版本再老都能用。

  如果你服务器上还没 clone 项目 → 直接跑 10.1 的第 1 条 + 一键命令（RUN_NATIVE 已加在最前面）：
  ```bash
  RUN_NATIVE=1 WIZARD_PORT=8088 INSTALL_DIR=/opt/sverhub GITEE_TOKEN=26ef8d277ac1eabc85087e2f87d7776b bash -c '
    set -e
    command -v git >/dev/null 2>&1 || (apt-get update -qq && apt-get install -y -qq git 2>/dev/null || yum install -y -q git 2>/dev/null)
    mkdir -p "$(dirname "$INSTALL_DIR")"
    if [ ! -d "$INSTALL_DIR" ]; then
      git clone --depth 20 "https://xelloss-zhanggangan:$GITEE_TOKEN@gitee.com/xelloss-zhanggangan/sverhub.git" "$INSTALL_DIR"
    else
      cd "$INSTALL_DIR"
      git remote set-url origin "https://xelloss-zhanggangan:26ef8d277ac1eabc85087e2f87d7776b@gitee.com/xelloss-zhanggangan/sverhub.git" 2>/dev/null || true
      git pull origin main
    fi
    cd "$INSTALL_DIR" && chmod +x setup-wizard.sh deploy.sh && exec ./setup-wizard.sh
  '
  ```

  如果你服务器上 `/opt/sverhub` 已经有代码了 → 直接加 RUN_NATIVE=1 重跑：
  ```bash
  cd /opt/sverhub
  git remote set-url origin "https://xelloss-zhanggangan:26ef8d277ac1eabc85087e2f87d7776b@gitee.com/xelloss-zhanggangan/sverhub.git"
  git pull origin main
  # 关旧的 wizard 容器（开着也不影响，RUN_NATIVE=1就不会走容器）
  RUN_NATIVE=1 WIZARD_PORT=8088 ./setup-wizard.sh
  ```

  原生模式做了什么：
  1. 自动 `apt install -y nodejs npm nginx curl`（yum 对应），已有就跳过
  2. 宿主机起 Node 进程跑 setup-backend.js（8787），同时托管前端 SPA 静态（即使没装 nginx 也能打开）
  3. 如果 nginx 可用就临时起一个只服务 8088 → 反代到 8787；不可用就直接把 8787 当对外端口
  4. Ctrl+C 自动 kill 掉全部进程，不留服务。

- **方案 B · 临时绕过（有概率失败：已验证部分机器还会炸在"一键部署"阶段）**：setup-wizard 基础镜像已经从 docker:27-cli 降级为 docker:20-cli，而且脚本顶部还新增了 "一键部署"阶段的报错引导。如果 `RUN_NATIVE=1` 你不想用，至少做完整步骤：
  ```bash
  cd /opt/sverhub
  git remote set-url origin "https://xelloss-zhanggangan:26ef8d277ac1eabc85087e2f87d7776b@gitee.com/xelloss-zhanggangan/sverhub.git"
  git pull origin main
  docker rmi -f servhub-setup-wizard:local 2>/dev/null || true
  docker rm -f servhub-wizard 2>/dev/null || true
  WIZARD_PORT=8088 ./setup-wizard.sh
  ```
  ⚠️ 注意：**即使向导容器能起来，点"一键部署"按钮阶段仍可能触发 `unsupported shim version (3)`（概率 > 60%），因为那时还是容器内 docker CLI 控宿主机旧 daemon。如果部署阶段还是报这条，就别死磕了，切方案 A `RUN_NATIVE=1`。**

- **方案 C · 推荐（彻底根治，但耗时长 5-15 分钟）**：升级宿主机 Docker Engine 到官方 24+。执行完后 10.1 的任何一条命令（不加 `RUN_NATIVE` 也能直接跑。
  ```bash
  curl -fsSL https://get.docker.com | bash -s docker --mirror Aliyun
  systemctl enable --now docker
  docker --version            # 预期 Docker version 27.x 或 26.x
  docker compose version      # 确认 Docker Compose v2 已装
  # 然后按 10.1 重新跑 setup-wizard
  ```

- **方案 D · 纯命令行直出 .env.production 生成器（极端绕开：向导都不想起，只想生成文件然后 docker compose up）**：如果你完全不想碰向导容器/原生进程，只想手填一个最小可用的 .env.production，直接拿 Q10 "我就想手动填 .env.production，给我一份模板"，按项目根目录的 `.env.example` 改值后执行：
  ```bash
  cd /opt/sverhub
  cp .env.example .env.production
  vi .env.production  # 按注释填完保存
  docker compose --env-file .env.production up -d --build
  ```

---

## 七、服务架构图（方便排查）

```
              浏览器 / 客户端 HTTPS
                    │
                    ▼
       宝塔 Nginx 反向代理 (443)
           (crm.yourcompany.com)
                    │
    ┌───────────────┼───────────────┐
    ▼               ▼               ▼
:8090 前端      :4000 后端      :8091 嵌入代理
(Nginx静态)   (NestJS+Prisma)  (独立微服务)
                    │
                    ▼
             :5432 PostgreSQL
            (Docker Volume 持久化)
```

**4 个容器 + 3 个数据卷：**

| 容器名 | 作用 | 对内端口 | 对外端口 | 数据卷 |
|---|---|---|---|---|
| servhub_db | PostgreSQL 数据库 | 5432 | - | `db_data` |
| servhub_backend | NestJS 后端 + Prisma + 鉴权 | 4000 | - | `uploads`, `license_data` |
| servhub_embed_proxy | 嵌入内容代理（独立 origin） | 4100 | 8091 | - |
| servhub_frontend | React 前端静态资源 + Nginx | 80 | 8090 | - |

---

## 八、安全加固建议（生产必做）

1. **SSH 改端口 + 禁用密码登录**：只留密钥登录，端口改掉默认 22
2. **宝塔面板端口改掉 8888**，且只允许你的办公 IP 访问
3. **所有重要密码长度 >= 32 位**：`openssl rand -hex 32` 生成
4. **不要把 `.env.production` 提交到 Git**（已经在 .gitignore 里了）
5. **开启服务器自动安全更新**：
   ```bash
   # Ubuntu
   sudo apt-get install -y unattended-upgrades
   sudo dpkg-reconfigure -plow unattended-upgrades
   ```
6. **定期跑备份并抽查恢复**：每月至少验证一次恢复流程可用

---

## 九、快速开始（三行命令 TL;DR）

```bash
# 1. 克隆 + 配置（8 个必填变量）
git clone https://xelloss-zhanggangan:26ef8d277ac1eabc85087e2f87d7776b@gitee.com/xelloss-zhanggangan/sverhub.git
cd sverhub && cp .env.example .env.production && vim .env.production

# 2. 一键构建启动
docker compose --env-file .env.production up -d --build

# 3. 看日志等所有服务 healthy
docker compose --env-file .env.production logs -f --tail=20

# 4. 浏览器打开 http://服务器IP:8090 用 admin / 配置的密码登录
```

部署中遇到问题，把 `docker compose logs backend --tail=200` 的错误输出发给技术支持即可快速定位。


## 十、网页可视化设置向导（推荐，服务器上不用手动 vi 任何文件）

> 适用场景：不想在命令行里一个个填 `.env.production` 里的变量？直接跑下面一条命令，
> 浏览器打开 8088 端口的向导页面，5 个步骤下一步→下一步→一键部署。

### 10.1 一条命令启动向导（3 条任选，推荐第 1 条 git clone 最稳）

> ⚠️ **关于 `curl: (22) 403`：** 因为仓库是私有的，Gitee 对 `.../raw/main/xxx` 直链风控很严，几乎必 403。
> 请**直接用下面第 1 条或第 2 条**，不要再重试任何 raw 直链命令。

```bash
# ⭐【第 1 条 · 推荐】git clone + 立即启动向导（Token 已内嵌，99.9% 不 403）
#    做的事：自动装 git → 用 Token 带认证的 HTTPS URL 克隆源码 → 启动向导容器
WIZARD_PORT=8088 INSTALL_DIR=/opt/sverhub GITEE_TOKEN=26ef8d277ac1eabc85087e2f87d7776b bash -c '
  set -e
  command -v git >/dev/null 2>&1 || (apt-get update -qq && apt-get install -y -qq git 2>/dev/null || yum install -y -q git 2>/dev/null)
  mkdir -p "$(dirname "$INSTALL_DIR")"
  if [ ! -d "$INSTALL_DIR" ]; then
    git clone --depth 20 "https://xelloss-zhanggangan:$GITEE_TOKEN@gitee.com/xelloss-zhanggangan/sverhub.git" "$INSTALL_DIR"
  fi
  cd "$INSTALL_DIR" && chmod +x setup-wizard.sh deploy.sh && exec ./setup-wizard.sh
'
```

```bash
# 【第 2 条 · 兜底 · 纯 curl 零依赖】走 Gitee v5 Contents API 拉 Base64 解码（绝对不 403，服务器只要有 python3 即可）
bash <(curl -fsSL -L \
  "https://gitee.com/api/v5/repos/xelloss-zhanggangan/sverhub/contents/setup-wizard.sh?access_token=26ef8d277ac1eabc85087e2f87d7776b&ref=main" \
  | python3 -c "import sys,json,base64; sys.stdout.write(base64.b64decode(json.load(sys.stdin)['content']).decode())")
```

```bash
# 【第 3 条 · 宝塔面板 / 纯离线】把 setup-wizard.sh 通过宝塔「文件」上传到服务器后执行
# 本地先下载好脚本（macOS/Windows 本机执行这一条）：
#   curl -fsSL -L \
#     "https://gitee.com/api/v5/repos/xelloss-zhanggangan/sverhub/contents/setup-wizard.sh?access_token=26ef8d277ac1eabc85087e2f87d7776b&ref=main" \
#     | python3 -c "import sys,json,base64; open('setup-wizard.sh','wb').write(base64.b64decode(json.load(sys.stdin)['content']))"
chmod +x ./setup-wizard.sh
WIZARD_PORT=8088 INSTALL_DIR=/opt/sverhub ./setup-wizard.sh
```

自定义端口/目录（任何命令前加即可）：
```bash
WIZARD_PORT=8089  INSTALL_DIR=/www/sverhub     # 再拼上面第 1 条或第 2 条
```

脚本会自动完成：
1. 检测 Docker / docker compose，没有就报错提示先安装
2. 目录不存在 → 用内置的 Gitee Token 自动拉源码（不用输账号密码）
3. 目录存在且是 Git 仓库 → 自动把 remote 改成带 Token 的 HTTPS URL，以后 pull 也不用密码
4. 构建并启动 **servhub-wizard** 独立容器（基于 `docker:27-cli + node20:alpine`，把 `/var/run/docker.sock` 挂进去，这样容器内能控制宿主机 Docker）
5. 健康检查通过后，打印两个浏览器访问地址：
   - 本机：`http://localhost:8088/`
   - 公网：`http://<服务器公网IP>:8088/`

### 10.2 向导页面 5 个步骤

在浏览器打开后，按照下面的表单填（每一步都有实时校验，过不去不能下一步）：

| 步骤 | 页面内容 | 是否必填 |
|---|---|---|
| ① 基础配置 | 主站 HTTP 端口、嵌入代理端口、对外域名/IP、是否已启用 HTTPS、是否低内存模式 | 端口必填，域名留空默认用 IP |
| ② 管理员账号 | 初始管理员账号、邮箱、密码（密码留空会自动生成 12 位强密码并在部署日志里打印） | 账号/邮箱必填，密码可选 |
| ③ 授权与密钥 | LICENSE_BASE_URL / KEY_ID / CLIENT_KEY，以及 5 个自动生成的随机密钥（PG 密码、JWT 访问/刷新、邮箱配置加密、嵌入代理签名） | 3 个 LICENSE 可选（留空=单机测试模式），5 个密钥留空自动生成 |
| ④ 邮箱配置（可选） | 是否启用 SMTP、SMTP Host / 端口 / SSL / 账号密码、发件人信息 | 全部可选，后续可在后台再填 |
| ⑤ 确认部署 | 上方「配置总览」表格（对外 URL、账号、密码、授权是否配置、邮箱、低内存模式）→ 点击「🚀 一键部署」按钮 | - |

### 10.3 「一键部署」到底做了什么

1. **后端生成完整 `.env.production`**：按 .env.example 顺序 + 分组注释，补齐用户未填的 6 组密钥，写回宿主机项目目录。
2. **调用 `docker compose up -d --build`**：
   - 普通模式：`--env-file .env.production` 标准编排
   - 低内存模式：`-f docker-compose.low-memory.yml` 编排
   - 输出日志实时写入 `/tmp/sverhub-deploy.log`，前端每 2 秒轮询一次显示黑色终端窗口。
3. **日志检测到 "退出码 0"**：顶部徽章从「构建&启动中」→「部署成功」，下方出现对外 URL 蓝色超链接，直接点进去就是 ServHub。

### 10.4 部署完成后：关闭向导容器（可选）

向导容器只是用来第一次配 env 的，之后日常维护不再需要。可以直接停掉：
```bash
# 停掉向导（不影响主服务）
cd /opt/sverhub/setup-wizard && docker compose down

# 以后哪天想改端口 / 改授权，重新拉起向导再走一遍即可（会覆盖 .env.production）
cd /opt/sverhub/setup-wizard && docker compose up -d
```

### 10.5 修改配置不用再手动 vi

如果想改端口 / 授权 / 邮箱，两种方式任选：

- 方式 A（推荐）：重新拉起向导 → 打开浏览器改值 → 再点一次「一键部署」
  ```bash
  cd /opt/sverhub/setup-wizard && docker compose up -d
  # 打开 http://服务器IP:8088 修改后重新部署
  ```
- 方式 B（命令行老手）：编辑 `.env.production` → `docker compose --env-file .env.production restart`

---

