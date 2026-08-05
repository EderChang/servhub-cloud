# 客策 ServHub 新手完整部署与维护教程

> 适合第一次接触 Linux、Docker 和服务器的用户。请按顺序执行，不要跳过授权 Secret 和备份步骤。

## 你的专属环境参数

下面这些值已经按你当前的服务器和项目设置整理好，照着执行即可：

| 项目 | 你的值 | 说明 |
|---|---|---|
| 服务器 IP | `8.210.199.238` | SSH 和首次访问时使用 |
| SSH 端口 | `11456` | 如果服务器改回 1989，就把命令中的 11456 换成 1989 |
| 项目目录 | `/opt/sverhub` | 后续所有服务器命令先进入这个目录 |
| 主站端口 | `8090` | ServHub 主站容器端口 |
| 嵌入代理端口 | `8091` | 使用第三方嵌入功能时使用 |
| 安装向导端口 | `8787` | 只在安装期间使用，完成后关闭 |
| 授权服务地址 | `https://cdkf.work/auth` | 只能指向授权 API，不要填根页面 |
| 授权 Key ID | `182b46ccd356f553` | 系统自动写入，安装页面不修改 |
| Gitee 主仓库 | `https://gitee.com/xelloss-zhanggangan/sverhub.git` | 推荐用于拉取和更新 |
| Gitee 第二仓库 | `https://gitee.com/xelloss-zhanggangan/servhubkefuyitihuapingtaitai.git` | 发布后与主仓库保持同步 |

以下内容不写入本教程：SSH 私钥、Gitee Token、Client Key 和维护口令。它们应该放在密码管理器或加密离线备份中。

## 最简单的一键安装方式

如果你只想完成安装，不想逐项处理 Docker、Git、Node.js 或残留目录，使用 root 登录服务器后，复制下面这一整行执行：

```bash
bash -c 'set -e; command -v curl >/dev/null 2>&1 || { if command -v apt-get >/dev/null 2>&1; then apt-get update && apt-get install -y curl; elif command -v dnf >/dev/null 2>&1; then dnf install -y curl; else yum install -y curl; fi; }; t=$(mktemp); curl -fL --retry 5 --retry-delay 2 https://gitee.com/xelloss-zhanggangan/sverhub/raw/main/install-servhub.sh -o "$t"; bash "$t"'
```

执行后只需要做一件事：按提示输入供应商提供的 Client Key。输入时终端不会显示字符，这是正常的安全保护。

安装器会自动完成：

1. 修复常见的 apt/dpkg 包状态问题，包括旧 Node.js 开发包覆盖冲突。
2. 安装 Git、curl、证书、OpenSSL、Docker 和 Docker Compose v2。
3. 使用匿名 HTTP/1.1 浅克隆仓库，下载中断会自动重试三次。
4. 将不完整的 `/opt/sverhub` 改名保留，不会直接删除。
5. 生成数据库密码、JWT 密钥、管理员初始密码和其他生产密钥。
6. 把 Client Key 写入权限为 `600` 的 `.secrets/license-client-key`。
7. 根据服务器内存自动选择标准或低内存 Compose 配置并开始部署。
8. 在结束时打印访问地址、管理员账号和本次自动生成的初始密码。

以后更新也可以重复执行同一条命令。已有的 `.env.production`、Client Key Secret 和 Docker 数据卷会继续保留；脚本不会执行 `down -v`，不会删除业务数据。

下面的分步章节仍然保留，适合需要手动排错、了解每一步或一键安装失败时使用。

### 你实际要记住的目录

```text
/opt/sverhub/.env.production                 生产配置文件
/opt/sverhub/.secrets/license-client-key     授权 Client Key Secret
/opt/sverhub/config/license-config.json      官方签名授权配置
/opt/servhub-backups/                         服务器备份目录
```

### 你实际要记住的访问地址

没有域名时：

```text
ServHub 主站：http://8.210.199.238:8090/
设置向导：http://8.210.199.238:8787/
```

如果使用 SSH 隧道，设置向导地址改为：

```text
http://127.0.0.1:8787/
```

授权服务始终是：

```text
https://cdkf.work/auth
```

不要把 `https://cdkf.work` 根页面同时反向代理给 ServHub；授权服务的 `/auth` 路径必须保留给授权服务上游。

## 给你的一条完整执行路线

如果是全新服务器，按下面顺序执行。每一步看到完成标志后再继续。

### 第 1 次连接服务器

在自己电脑执行：

```bash
ssh root@8.210.199.238 -p 11456
```

完成标志：看到类似 root@服务器名称:~#。

### 安装 Docker

在服务器执行：

```bash
apt-get update
apt-get install -y git curl ca-certificates openssl nano unzip
curl -fsSL https://get.docker.com | bash -s docker --mirror Aliyun
systemctl enable docker
systemctl start docker
docker --version
docker compose version
```

完成标志：两条 Docker 命令都输出版本号。

### 拉代码

```bash
mkdir -p /opt
git clone https://gitee.com/xelloss-zhanggangan/sverhub.git /opt/sverhub
cd /opt/sverhub
```

完成标志：执行 pwd 显示 /opt/sverhub，执行 ls 能看到 deploy.sh 和 docker-compose.yml。

### 准备 Secret

```bash
mkdir -p /opt/sverhub/.secrets
chmod 700 /opt/sverhub/.secrets
nano /opt/sverhub/.secrets/license-client-key
```

粘贴供应商提供的 Client Key，保存退出后执行：

```bash
chmod 600 /opt/sverhub/.secrets/license-client-key
test -s /opt/sverhub/.secrets/license-client-key && echo "Secret OK"
```

完成标志：终端显示 Secret OK。如果没有显示，不要继续部署。

### 启动向导

如果使用下面的 `RUN_NATIVE=1` 原生模式，服务器上的 Node.js 必须是 20 或更高版本。先检查：

```bash
node -v
npm -v
```

如果显示 `v12.x`、`v14.x` 或更低版本，先升级到 Node.js 22：

```bash
apt-get update
apt-get install -y ca-certificates curl gnupg
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt-get install -y nodejs
hash -r
node -v
npm -v
```

看到 `node -v` 输出 `v22.x.x` 后再启动向导。最新版 `setup-wizard.sh` 也会在检测到 Node.js 低于 20 时自动安装 Node.js 22；如果脚本仍是旧版本，请先拉取最新代码再运行。

```bash
cd /opt/sverhub
chmod +x setup-wizard.sh deploy.sh
NGINX_DISABLE=1 RUN_NATIVE=1 WIZARD_PORT=8787 ./setup-wizard.sh
```

完成标志：终端出现向导访问地址。

### 打开向导

推荐在自己电脑另开终端建立隧道：

```bash
ssh -L 8787:127.0.0.1:8787 root@8.210.199.238 -p 11456
```

浏览器打开 http://127.0.0.1:8787/，填主站端口 8090、嵌入端口 8091、管理员账号密码，然后点击一键部署。

### 部署完成检查

在服务器另开 SSH 终端执行：

```bash
cd /opt/sverhub
docker compose --env-file .env.production ps
```

完成标志：db、backend、embed-proxy、frontend 都是 Up 或 healthy。然后打开 http://8.210.199.238:8090/ 登录并激活。

### 部署完成后生成可视化安全备份（推荐立刻做）

一键部署成功后，向导第 5 步「部署」页面会自动出现「生成服务器安全备份」卡片，不需要再执行脚本。

1. 在「独立备份口令」中设置一个新的口令，至少 12 位。这个口令不要和管理员密码、SSH 密钥口令或授权维护口令相同。
2. 再输入一次备份口令。
3. 「安装管理员密码」会自动带入本次安装使用的密码，用于确认当前操作人；如果刷新过页面，再手工输入一次。这个密码不会单独写入备份口令字段，也不会记录到向导日志。
4. 点击「生成并下载加密备份」。浏览器会下载一个 `ServHub-安全备份-*.enc` 文件。
5. 把 `.enc` 文件和备份口令分开保存：文件可放在加密磁盘或密码管理器附件，口令放在密码管理器的安全字段中。

这份备份使用 scrypt 派生密钥和 AES-256-GCM 加密，服务器只在内存中生成密文并直接返回浏览器，不在项目目录、Docker 卷或 `/tmp` 留副本。备份包含：

- `/opt/sverhub/.env.production`；
- `/opt/sverhub/.secrets/license-client-key`；
- `/opt/sverhub/config/license-config.json` 签名授权配置元数据。

备份不包含离线 Ed25519 签名私钥、SSH 私钥、Gitee Token、激活码、数据库数据卷、上传文件、日志和开发环境 `.env`。离线签名私钥必须继续保存在维护电脑，不要上传到服务器。

`.enc` 是加密容器，不是 ZIP 或 Excel 文件，不能直接双击打开。忘记独立备份口令时无法恢复，技术支持也不能替你解密；请把口令单独保存好。

## 一、先区分 4 个凭据

| 名称 | 用途 | 是否保密 |
|---|---|---|
| SSH 密钥 | 登录服务器 | 是 |
| Gitee Token | 从私有仓库拉代码 | 是 |
| Client Key | ServHub 调用授权服务 | 是 |
| 激活码 | 在 ServHub 页面激活系统 | 不要公开 |

Client Key 和激活码不是同一个东西。Client Key 不在网页向导中填写，也不放进 Git。

## 二、登录服务器

准备服务器 IP、SSH 端口、root 密钥、Gitee Token、Client Key 和激活码。

在自己电脑终端执行：

```bash
ssh root@8.210.199.238 -p 11456
```

如果你的 SSH 端口是 1989，把 11456 换成 1989。登录成功后看到 root@服务器名称:~# 才表示已经进入服务器。

检查系统：

```bash
cat /etc/os-release
free -h
df -h
```

建议至少 2 核 CPU、2 GB 内存和 40 GB SSD。

## 三、安装基础工具和 Docker

Ubuntu / Debian：

```bash
apt-get update
apt-get install -y git curl ca-certificates openssl nano unzip
```

安装 Docker：

```bash
curl -fsSL https://get.docker.com | bash -s docker --mirror Aliyun
systemctl enable docker
systemctl start docker
docker --version
docker compose version
```

Docker Server 建议 24 或更高。出现 unsupported shim version 时，需要升级 Docker，或者按后面的原生向导方式运行。

## 四、放行端口

云厂商安全组、宝塔面板和系统防火墙都可能拦截端口。

| 端口 | 用途 |
|---:|---|
| 11456 或 1989 | SSH |
| 8787 | 临时安装向导 |
| 8090 | ServHub 主站 |
| 8091 | 嵌入代理 |

使用 UFW 时：

```bash
ufw allow 11456/tcp
ufw allow 8787/tcp
ufw allow 8090/tcp
ufw allow 8091/tcp
ufw status
```

如果 SSH 是 1989，把第一条换成 ufw allow 1989/tcp。确认 SSH 端口已经放行后，再启用严格防火墙。

## 五、拉取代码

```bash
mkdir -p /opt
git clone https://gitee.com/xelloss-zhanggangan/sverhub.git /opt/sverhub
cd /opt/sverhub
git status
git log -1 --oneline
```

私有仓库提示登录时，用户名输入 Gitee 用户名，密码位置粘贴 Gitee Token。密码不回显是正常的。不要把 Token 写在截图、文档或聊天记录中。

## 六、准备授权 Secret

宿主机必须存在：

```text
/opt/sverhub/.secrets/license-client-key
```

如果供应商已经给了文件，例如文件在 /root/license-client-key.txt：

```bash
mkdir -p /opt/sverhub/.secrets
chmod 700 /opt/sverhub/.secrets
install -m 600 /root/license-client-key.txt /opt/sverhub/.secrets/license-client-key
test -s /opt/sverhub/.secrets/license-client-key && echo "Secret 已准备好"
```

如果供应商只给了一段文字：

```bash
mkdir -p /opt/sverhub/.secrets
chmod 700 /opt/sverhub/.secrets
nano /opt/sverhub/.secrets/license-client-key
```

在 nano 中粘贴 Client Key，按 Ctrl+O、回车、Ctrl+X 保存退出，然后执行：

```bash
chmod 600 /opt/sverhub/.secrets/license-client-key
test -s /opt/sverhub/.secrets/license-client-key
```

不要把激活码填进这个文件，不要创建空文件或随机字符串。空文件会导致 invalid mount config 或授权校验失败。

旧版 .env.production 如果还存在 LICENSE_CLIENT_KEY，最新版部署脚本会自动迁移到这个 Secret 文件并从 env 删除。

## 七、启动设置向导

```bash
cd /opt/sverhub
chmod +x setup-wizard.sh deploy.sh
NGINX_DISABLE=1 RUN_NATIVE=1 WIZARD_PORT=8787 ./setup-wizard.sh
```

推荐用 SSH 隧道访问，不把 8787 长期暴露到公网。在自己电脑另开一个终端执行：

```bash
ssh -L 8787:127.0.0.1:8787 root@8.210.199.238 -p 11456
```

然后浏览器打开 http://127.0.0.1:8787/。如果直接开放了端口，也可以打开 http://8.210.199.238:8787/。

## 八、设置向导怎么填

基础设置建议：

| 项目 | 没有域名时 | 有域名时 |
|---|---|---|
| HTTP 端口 | 8090 | 8090 |
| 嵌入代理端口 | 8091 | 8091 |
| 主站地址 | http://服务器IP:8090 | https://你的ServHub域名 |

管理员页面填写管理员账号、至少 6 位密码和真实邮箱。

授权页面不会显示或允许修改授权地址、Key ID、Client Key。必须看到官方授权凭据状态正常。如果提示缺少凭据，回到第六步检查 Secret 文件。

邮箱暂时不用可以跳过。最后点击一键部署，等待 5 到 15 分钟，不要重复点击。

## 九、检查部署是否成功

```bash
cd /opt/sverhub
docker compose --env-file .env.production ps
docker compose --env-file .env.production logs --tail=100 backend
curl -I http://127.0.0.1:8090
```

db、backend、embed-proxy、frontend 应为 Up 或 healthy。

浏览器访问 http://你的服务器IP:8090/，使用管理员账号登录，再在激活页面输入供应商激活码。

## 十、域名和反向代理

使用宝塔或 Nginx 时：

1. ServHub 主域名反向代理到 127.0.0.1:8090。
2. 嵌入代理域名反向代理到 127.0.0.1:8091。
3. 为域名申请 HTTPS 证书。
4. 授权系统 https://cdkf.work/auth 必须继续指向授权服务。
5. 不要把整个 cdkf.work 根域名反代到 ServHub，否则会出现 404、405 或 HTML 授权响应错误。

安装完成后，在运行向导的终端按 Ctrl+C 停止向导，然后关闭 8787：

```bash
ufw delete allow 8787/tcp
```

## 十一、日常维护命令

查看状态：

```bash
cd /opt/sverhub
docker compose --env-file .env.production ps
```

重启：

```bash
docker compose --env-file .env.production restart
```

实时查看后端日志：

```bash
docker compose --env-file .env.production logs -f backend
```

按 Ctrl+C 退出日志查看。停止和启动：

```bash
docker compose --env-file .env.production stop
docker compose --env-file .env.production start
```

## 十二、更新代码

更新前先备份 env 文件和 Secret：

```bash
cd /opt/sverhub
git pull origin main
test -s .secrets/license-client-key
docker compose --env-file .env.production up -d --build
docker compose --env-file .env.production ps
```

本项目仓库保存源码和 Docker 配置，不是已经发布好的镜像。git pull 拉代码，docker compose up -d --build 在服务器本地重建镜像。不能只执行 docker pull。

更新不会删除业务卷。严禁执行：

```bash
docker compose down -v
```

## 十三、必须长期保存的材料

| 材料 | 保存方式 | 丢失后的影响 |
|---|---|---|
| Ed25519 离线私钥 | 加密离线备份至少两份 | 无法签发新的授权配置 |
| Client Key 原始文件 | 密钥管理器或加密备份 | 新服务器无法连接授权服务 |
| .env.production | 加密备份，权限 600 | 数据库、JWT 和站点配置可能丢失 |
| db_data 或 PostgreSQL 备份 | 服务器快照和异地备份 | 业务数据丢失 |
| uploads 卷 | 独立备份 | 附件和图片丢失 |
| license_data 卷 | 独立备份 | 授权锁和审计日志丢失 |

node_modules、dist 和 Docker 镜像可以重新生成，不需要作为永久备份。

备份 env 和 Secret：

```bash
mkdir -p /opt/servhub-backups
chmod 700 /opt/servhub-backups
cp -p /opt/sverhub/.env.production /opt/servhub-backups/.env.production
cp -p /opt/sverhub/.secrets/license-client-key /opt/servhub-backups/license-client-key
chmod 600 /opt/servhub-backups/.env.production /opt/servhub-backups/license-client-key
```

备份 PostgreSQL：

```bash
cd /opt/sverhub
docker compose --env-file .env.production exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' > "/opt/servhub-backups/servhub-$(date +%F).sql"
chmod 600 /opt/servhub-backups/servhub-*.sql
```

不要只把备份放在同一台服务器上，还要复制到另一台安全存储。

## 本机生成加密凭据库

我另外准备了一个本机脚本：

```text
/Users/zhangwenchao/Documents/sh/create-servhub-private-vault.sh
```

在自己电脑终端执行：

```bash
cd /Users/zhangwenchao/Documents/sh
./create-servhub-private-vault.sh create
```

脚本会：

1. 读取项目里的 `.env.production`。
2. 读取 `.secrets/license-client-key`。
3. 读取离线 Ed25519 私钥。
4. 读取 Git 远端配置。
5. 可选读取你指定的 SSH 私钥文件。
6. 让你输入一个新的独立加密口令。
7. 在桌面生成 `ServHub-私密凭据库-20260804.enc`。

加密口令不会经过聊天，也不会写进脚本。不要使用维护口令作为加密口令。解密时执行：

```bash
cd /Users/zhangwenchao/Documents/sh
./create-servhub-private-vault.sh decrypt /Users/zhangwenchao/Desktop/ServHub-私密凭据库-20260804.enc
```

解密出的明文只用于临时查看，查看完成后应立即删除，并且不要把解密后的文件放进项目目录或 Git。

## 十四、常见错误

### invalid mount config

说明 .secrets/license-client-key 不存在。放入真实 Client Key 后执行：

```bash
cd /opt/sverhub
mkdir -p .secrets
chmod 700 .secrets
install -m 600 /安全路径/license-client-key.txt .secrets/license-client-key
test -s .secrets/license-client-key
docker compose --env-file .env.production up -d --build
```

### unsupported shim version

Docker 或 containerd 太旧。重新安装 Docker，或使用：

```bash
NGINX_DISABLE=1 RUN_NATIVE=1 WIZARD_PORT=8787 ./setup-wizard.sh
```

### setup-backend 启动失败：`SyntaxError: Unexpected token '?'`

这表示当前 Node.js 太旧，通常是 `node -v` 显示 `v12.22.9` 或其他低于 20 的版本。向导代码使用了 Node.js 20+ 支持的语法，不要手工删除代码中的 `??`，按下面命令升级：

```bash
apt-get update
apt-get install -y ca-certificates curl gnupg
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt-get install -y nodejs
hash -r
node -v
```

确认输出为 `v22.x.x` 后重新执行：

```bash
cd /opt/sverhub
NGINX_DISABLE=1 RUN_NATIVE=1 WIZARD_PORT=8787 ./setup-wizard.sh
```

如果升级后仍显示旧版本，执行 `which node` 检查 PATH，并重新登录 SSH 后再试。

### 升级 Node.js 时出现 `trying to overwrite ... common.gypi`

这说明系统残留了旧版 `libnode-dev`（例如 `libnode-dev 12.22.9`），它和 Node.js 22 的安装包冲突。不要使用 `dpkg --force-overwrite`，按下面顺序修复：

```bash
apt-get remove -y libnode-dev
dpkg --configure -a
apt-get -f install -y
apt-get install -y nodejs
hash -r
node -v
```

确认显示 `v22.x.x` 后，再重新启动向导：

```bash
cd /opt/sverhub
NGINX_DISABLE=1 RUN_NATIVE=1 WIZARD_PORT=8787 ./setup-wizard.sh
```

最新版 `setup-wizard.sh` 会在自动升级前检测并移除这个冲突的旧开发包；不会强制覆盖系统文件，也不会自动清理其他软件包。

### 405、404 或授权响应是 HTML

确认授权地址是 https://cdkf.work/auth，不是 https://cdkf.work 的前端页面，也不要把授权服务根域名反代到 ServHub。

### 页面打不开

```bash
docker compose --env-file .env.production ps
docker compose --env-file .env.production logs --tail=100 frontend
docker compose --env-file .env.production logs --tail=100 backend
```

同时检查云安全组、宝塔防火墙、UFW 和反向代理。

### 数据库连接失败

不要随意修改 .env.production 中的 POSTGRES_PASSWORD。数据库卷初始化后，直接改密码可能导致后端无法连接。先恢复备份，再重启：

```bash
docker compose --env-file .env.production restart db backend
```

## 十五、新服务器恢复

1. 安装 Docker、Compose 和 Git。
2. 克隆仓库到 /opt/sverhub。
3. 恢复 .env.production。
4. 恢复 .secrets/license-client-key，权限设为 600。
5. 恢复 PostgreSQL 和附件备份。
6. 执行：

```bash
cd /opt/sverhub
docker compose --env-file .env.production up -d --build
```

7. 检查容器、日志、域名、登录、工单和附件。
8. 确认授权状态正常。

## 十六、最终检查清单

- [ ] SSH 可以登录。
- [ ] Docker 和 Compose 有版本号。
- [ ] Secret 文件存在且不是空文件。
- [ ] .env.production 已生成并权限为 600。
- [ ] 4 个服务正常运行。
- [ ] 浏览器可以打开主站。
- [ ] 激活页面可以连接授权服务。
- [ ] 已完成激活。
- [ ] 设置向导已停止，8787 已关闭。
- [ ] 已备份 env、Secret、数据库和附件。
- [ ] 更新使用 git pull + docker compose up -d --build。
- [ ] 从未使用 docker compose down -v。
