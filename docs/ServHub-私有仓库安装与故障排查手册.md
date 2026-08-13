# 客策 ServHub 私有仓库安装与故障排查手册

> 版本日期：2026-08-05  
> 适用对象：第一次使用 Linux、Docker、Gitee 私有仓库的安装人员  
> 默认项目目录：`/opt/sverhub`  
> 默认主站端口：`8090`  
> 默认嵌入代理端口：`8091`

## 1. 安装前必须知道的事情

ServHub 源码存放在 Gitee 私有仓库：

```text
https://gitee.com/xelloss-zhanggangan/sverhub.git
```

私有仓库不能匿名下载。安装时需要：

1. Gitee 用户名。
2. 一个新的 Gitee 私人令牌，且该账号能够读取此私有仓库。
3. ServHub 授权 Client Key。

### 1.1 严禁使用已经泄露的令牌

如果 Gitee Token 曾经出现在聊天、截图、工单、文档、Shell 历史或 Git 提交中，必须立即在 Gitee 撤销，然后重新生成。

不要把用户名和 Token 直接拼进仓库 URL。这种写法会把 Token 留在：

- Shell 命令历史。
- `git remote -v`。
- 日志、截图和复制记录。

本手册使用 Git 内存凭据缓存，Token 不写入仓库地址。

### 1.2 需要放行的端口

| 端口 | 用途 | 是否必须 |
|---|---|---|
| `22` 或自定义 SSH 端口 | 登录服务器 | 必须 |
| `8090` | ServHub 主站 | 必须 |
| `8091` | 嵌入代理 | 使用嵌入功能时 |
| `8787` | 可视化设置向导 | 只有使用设置向导时临时放行 |

端口需要同时在云服务器安全组和宝塔防火墙中放行。

### 1.3 必须永久保存的文件

```text
/opt/sverhub/.env.production
/opt/sverhub/.secrets/license-client-key
/opt/sverhub/config/license-config.json
Docker PostgreSQL 数据卷
上传文件数据卷
```

不要只备份源码。源码可以重新克隆，但生产配置、授权 Secret 和业务数据无法从源码恢复。

---

## 2. 全新服务器推荐安装流程

### 第一步：使用 root 登录

```bash
ssh root@服务器IP -p SSH端口
```

登录成功后应看到类似：

```text
root@服务器名称:~#
```

### 第二步：安装 Git 和证书

Ubuntu、Debian 执行：

```bash
apt-get update
apt-get install -y git ca-certificates curl openssl
```

CentOS、Rocky、AlmaLinux 执行：

```bash
dnf install -y git ca-certificates curl openssl || yum install -y git ca-certificates curl openssl
```

### 第三步：启用临时凭据缓存

```bash
git config --global credential.helper 'cache --timeout=1800'
```

这只把凭据临时放在内存中，默认保留 30 分钟。不要使用：

```bash
git config --global credential.helper store
```

`store` 会把凭据明文写入磁盘。

### 第四步：克隆临时安装程序

```bash
BOOTSTRAP_DIR="$(mktemp -d)"

git -c http.version=HTTP/1.1 clone \
  --depth 1 \
  --single-branch \
  --branch main \
  --no-tags \
  https://gitee.com/xelloss-zhanggangan/sverhub.git \
  "$BOOTSTRAP_DIR/sverhub"
```

出现下面提示时：

```text
Username for 'https://gitee.com':
```

输入 Gitee 用户名：

```text
xelloss-zhanggangan
```

随后出现：

```text
Password for 'https://xelloss-zhanggangan@gitee.com':
```

这里粘贴新生成的 Gitee 私人令牌，不是 Gitee 登录密码。输入时终端不会显示字符，直接按回车即可。

### 第五步：启动一键安装器

```bash
bash "$BOOTSTRAP_DIR/sverhub/install-servhub.sh"
```

安装器会自动完成：

1. 检查并修复常见 apt/dpkg 状态问题。
2. 安装 Docker 与 Docker Compose v2。
3. 将最新版项目安装到 `/opt/sverhub`。
4. 对下载中断自动重试。
5. 将不完整目录改名保留，而不是直接删除。
6. 生成数据库密码、JWT 密钥、管理员密码等生产配置。
7. 根据服务器内存自动选择标准或低内存 Compose 配置。
8. 构建并启动 ServHub。

### 第六步：输入 Client Key

安装过程中会出现：

```text
请输入 Client Key（输入不会显示）：
```

粘贴供应商提供的 Client Key，然后按回车。输入没有任何回显属于正常安全行为。

Client Key 只会写入：

```text
/opt/sverhub/.secrets/license-client-key
```

文件权限应为 `600`，不会写入 Git 仓库或 `.env.production`。

### 第七步：保存管理员密码

首次安装结束时会显示：

```text
访问地址：http://服务器IP:8090
管理员账号：admin
管理员初始密码：自动生成的密码
```

立即保存初始密码，首次登录后修改。

### 第八步：清除 Gitee 凭据缓存

```bash
git credential-cache exit
```

### 第九步：检查容器

```bash
cd /opt/sverhub
docker compose --env-file .env.production ps
```

正常情况下应看到以下容器为 `Up` 或 `running`：

```text
servhub_db
servhub_backend
servhub_frontend
servhub_embed_proxy
```

### 第十步：访问系统

```text
http://服务器IP:8090/
```

先使用 IP 和端口确认系统正常，再配置域名和 HTTPS 反向代理。

---

## 3. 已有服务器安全更新

更新前不要删除 `/opt/sverhub`，不要执行 `docker compose down -v`。

### 3.1 先备份关键配置

```bash
BACKUP_DIR="/opt/servhub-backups/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$BACKUP_DIR"

cp -a /opt/sverhub/.env.production "$BACKUP_DIR/"
cp -a /opt/sverhub/.secrets "$BACKUP_DIR/"
cp -a /opt/sverhub/config/license-config.json "$BACKUP_DIR/"

chmod -R go-rwx "$BACKUP_DIR"
echo "备份位置：$BACKUP_DIR"
```

### 3.2 临时启用 Gitee 凭据缓存

```bash
git config --global credential.helper 'cache --timeout=1800'
```

### 3.3 拉取最新版

```bash
cd /opt/sverhub
git remote set-url origin https://gitee.com/xelloss-zhanggangan/sverhub.git
git -c http.version=HTTP/1.1 pull --ff-only origin main
```

输入 Gitee 用户名和新私人令牌。

如果出现本地代码冲突，不要执行 `git reset --hard`，先执行：

```bash
git status
```

把输出交给维护人员处理。

### 3.4 重新运行安装器

```bash
cd /opt/sverhub
bash install-servhub.sh
```

安装器会沿用已有 `.env.production`、Client Key Secret 和 Docker 数据卷。

### 3.5 清除凭据缓存

```bash
git credential-cache exit
```

---

## 4. 常用维护命令

### 查看容器状态

```bash
cd /opt/sverhub
docker compose --env-file .env.production ps
```

### 查看后端日志

```bash
docker logs servhub_backend --tail 100 -f
```

### 查看前端日志

```bash
docker logs servhub_frontend --tail 100 -f
```

### 查看数据库日志

```bash
docker logs servhub_db --tail 100 -f
```

### 重启服务

```bash
cd /opt/sverhub
docker compose --env-file .env.production restart
```

### 低内存服务器重新部署

```bash
cd /opt/sverhub
./deploy.sh --low-memory
```

### 标准服务器重新部署

```bash
cd /opt/sverhub
./deploy.sh
```

---

## 5. 常见错误与处理方法

### 错误 1：`curl: (22) The requested URL returned error: 403`

原因：项目是私有仓库，未认证的 Gitee raw 地址不能直接下载。

处理：不要继续重试 raw 地址，也不要把 Token 拼进 URL。使用本手册第 2 章的 Git HTTPS 克隆方式，在提示中输入用户名和私人令牌。

### 错误 2：`Incorrect username or password (access token)`

常见原因：

- 把一整条 Shell 命令粘贴到了 Username 提示中。
- 把 Gitee 登录密码当成私人令牌。
- Token 已撤销、过期或没有仓库读取权限。

处理：按 `Ctrl+C` 取消，重新执行克隆。Username 只输入用户名，Password 位置只粘贴新的私人令牌。

### 错误 3：`destination path '/opt/sverhub' already exists and is not an empty directory`

不要直接删除目录。先检查：

```bash
ls -la /opt/sverhub
```

如果是失败下载形成的不完整目录，可以保留改名：

```bash
mv /opt/sverhub "/opt/sverhub.incomplete-$(date +%Y%m%d-%H%M%S)"
```

然后重新执行安装流程。一键安装器也会自动完成这项操作。

### 错误 4：`GnuTLS recv error (-110)`、`early EOF`、`invalid index-pack output`

原因：服务器到 Gitee 的 TLS 连接中途断开。

使用浅克隆和 HTTP/1.1：

```bash
git -c http.version=HTTP/1.1 clone \
  --depth 1 \
  --single-branch \
  --branch main \
  --no-tags \
  https://gitee.com/xelloss-zhanggangan/sverhub.git \
  /opt/sverhub
```

失败后不要在不完整目录上重复 clone，应先改名保留或使用临时目录。

### 错误 5：`SyntaxError: Unexpected token '?'`

原因：使用 Node.js 12 运行了需要新语法的设置向导后端。

推荐直接使用 `install-servhub.sh`，Docker 部署不依赖宿主机 Node.js。必须使用原生向导时，应升级到 Node.js 20 或 22。

### 错误 6：`trying to overwrite '/usr/include/node/common.gypi'`

原因：旧版 `libnode-dev` 与 NodeSource 新版 Node.js 包冲突。

执行：

```bash
apt-get -f install -y || \
apt-get -o Dpkg::Options::="--force-overwrite" -f install -y

dpkg --configure -a
```

完成后重新运行安装器。不要手动删除 `/usr/include/node`。

### 错误 7：安装向导“下一步”没有反应

原因通常是只打开了静态 HTML，没有启动设置向导后端，导致 `/api/validate` 返回 404、405 或 HTML。

正确启动：

```bash
cd /opt/sverhub
NGINX_DISABLE=1 RUN_NATIVE=1 WIZARD_PORT=8787 ./setup-wizard.sh
```

检查接口：

```bash
curl http://127.0.0.1:8787/api/health
```

应返回包含 `"ok":true` 的 JSON。

### 错误 8：`unsupported shim version (3)`

原因：宿主机 Docker/containerd 版本过旧。

重新安装官方 Docker：

```bash
curl -fsSL https://get.docker.com -o /tmp/get-docker.sh
sh /tmp/get-docker.sh
systemctl enable docker
systemctl restart docker
docker version
docker compose version
```

然后重新运行安装器。

### 错误 9：`service "embed-proxy" has neither an image nor a build context specified`

原因：只加载了低内存覆盖文件，没有同时加载基础 Compose 文件。

正确命令：

```bash
cd /opt/sverhub
docker compose \
  -f docker-compose.yml \
  -f docker-compose.low-memory.yml \
  --env-file .env.production \
  up -d --build
```

最新版 `deploy.sh --low-memory` 已自动使用两个 Compose 文件。

### 错误 10：`bind source path does not exist: /opt/sverhub/.secrets/license-client-key`

原因：Client Key Secret 文件不存在。

检查：

```bash
cd /opt/sverhub
test -s .secrets/license-client-key && echo "Secret 正常" || echo "Secret 缺失"
```

如果缺失，重新运行：

```bash
bash install-servhub.sh
```

按提示输入 Client Key。不要把 Client Key 直接写进 `docker-compose.yml` 或 Git 仓库。

### 错误 11：`failed to decode referrers index: invalid character '<'`

原因：Docker 镜像加速器或代理返回了 HTML 页面，Docker 将其误当作 OCI JSON 解析。

先查看镜像源：

```bash
docker info --format '当前镜像源：{{json .RegistryConfig.Mirrors}}'
```

安全移除失效镜像源：

```bash
apt-get update
apt-get install -y jq
mkdir -p /etc/docker

BACKUP_TIME="$(date +%Y%m%d-%H%M%S)"

if [ -s /etc/docker/daemon.json ]; then
  cp -a /etc/docker/daemon.json "/etc/docker/daemon.json.backup-${BACKUP_TIME}"
  jq 'del(."registry-mirrors")' \
    /etc/docker/daemon.json \
    > /etc/docker/daemon.json.servhub.tmp
else
  printf '{}\n' > /etc/docker/daemon.json.servhub.tmp
fi

dockerd --validate --config-file=/etc/docker/daemon.json.servhub.tmp
mv /etc/docker/daemon.json.servhub.tmp /etc/docker/daemon.json
systemctl daemon-reload
systemctl restart docker
```

测试：

```bash
docker pull docker.io/library/postgres:16-alpine
```

成功后继续：

```bash
cd /opt/sverhub
./deploy.sh --low-memory
```

此操作不会删除 Docker 数据卷。

### 错误 12：安装过程被系统杀死或内存不足

2GB 左右的服务器应使用：

```bash
cd /opt/sverhub
./deploy.sh --low-memory
```

没有 Swap 时可以增加 2GB Swap：

```bash
fallocate -l 2G /swapfile
chmod 600 /swapfile
mkswap /swapfile
swapon /swapfile

grep -q '^/swapfile ' /etc/fstab || \
  echo '/swapfile none swap sw 0 0' >> /etc/fstab

free -h
```

### 错误 13：部署成功但 `8090` 打不开

依次检查：

```bash
cd /opt/sverhub
docker compose --env-file .env.production ps
docker logs servhub_frontend --tail 100
docker logs servhub_backend --tail 100
ss -lntp | grep -E ':8090|:8091'
```

然后确认云安全组和宝塔防火墙已放行 TCP `8090`。

### 错误 14：前端容器显示 `Restarting`

查看日志：

```bash
docker logs servhub_frontend --tail 100
```

拉取最新版并单独重建前端：

```bash
cd /opt/sverhub
git -c http.version=HTTP/1.1 pull --ff-only origin main
docker compose --env-file .env.production up -d --build frontend
```

私有仓库会要求输入 Gitee 用户名和私人令牌。

### 错误 15：授权接口返回 `405 Method Not Allowed`

原因：`LICENSE_BASE_URL` 指向了网站前端入口，而不是授权 API，或者反向代理把 `/auth` 请求转给了 ServHub。

ServHub 使用的授权地址应为：

```text
https://cdkf.work/auth
```

不要改成：

```text
https://cdkf.work
```

### 错误 16：授权地址 `/auth` 返回 404 或 502

同一个域名同时承载 ServHub 和授权系统时，Nginx 必须先匹配 `/auth/`，再匹配主站 `/`：

```nginx
location ^~ /auth/ {
    proxy_pass http://127.0.0.1:授权服务实际端口/;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}

location / {
    proxy_pass http://127.0.0.1:8090;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

将“授权服务实际端口”替换为授权系统真正监听的端口。修改后执行：

```bash
nginx -t
systemctl reload nginx
```

### 错误 17：创建用户时返回 HTTP 409

HTTP 409 通常表示用户名、邮箱或授权系统账号已经存在，不是 Docker 安装失败。

处理：

1. 检查 ServHub 中是否已经存在相同用户名或邮箱。
2. 检查授权系统是否已经创建相同账号。
3. 不要连续重复点击“创建用户”。
4. 查看后端日志中的具体冲突字段：

```bash
docker logs servhub_backend --tail 200
```

### 错误 18：`timeout of 30000ms exceeded`

常见原因：镜像下载、授权服务、邮件服务或外部接口在 30 秒内没有响应。

先检查：

```bash
docker logs servhub_backend --tail 200
docker stats --no-stream
curl -I --max-time 10 https://cdkf.work/auth
```

安装器和部署脚本可以重复执行，不要为了重试而删除数据卷。

### 错误 19：磁盘空间不足

检查：

```bash
df -h
docker system df
```

不要直接执行：

```bash
docker system prune -a --volumes
```

该命令可能删除仍需要的镜像、缓存和数据卷。先确认具体占用内容，再由维护人员处理。

---

## 6. 故障信息收集模板

遇到无法解决的问题，发送以下信息即可，不要发送 Client Key、Gitee Token、SSH 私钥或 `.env.production` 全文：

```bash
cd /opt/sverhub

docker version
docker compose version
docker compose --env-file .env.production ps
docker logs servhub_backend --tail 100
docker logs servhub_frontend --tail 100
docker info --format '镜像源={{json .RegistryConfig.Mirrors}}'
free -h
df -h
```

同时说明：

1. 执行到了哪一步。
2. 最后一条成功命令。
3. 完整报错文字。
4. 服务器系统版本。
5. 是否使用宝塔、反向代理和域名。

---

## 7. 安全底线

任何情况下都不要：

- 把 Gitee Token 写入仓库 URL。
- 把 Client Key 写入 Git 仓库。
- 把 SSH 私钥发送到聊天或工单。
- 执行来源不明的 `curl | bash`。
- 使用 `git reset --hard` 覆盖生产服务器本地改动。
- 执行 `docker compose down -v`。
- 删除 `/var/lib/docker`。
- 在没有备份时覆盖 `.env.production` 或 `.secrets`。

更新、重装或排错前，始终先确认生产配置、授权 Secret 和数据库数据卷仍然存在。
