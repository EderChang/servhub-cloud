
## 可视化安装（推荐）

```bash
sudo bash install-online.sh
# 打开终端输出的 http://<IP>:8099/?token=...
```

安装向导在浏览器中完成全部配置，不需要在终端输入任何参数：

| 步骤 | 内容 |
|---|---|
| 1. 环境检查 | Docker / Compose 版本、端口占用、可用数据盘 |
| 2. 授权信息 | Client Key（写入 `.secrets`，仅本机可读）、授权码 |
| 3. 管理员 | 账号、邮箱、密码、访问地址与端口 |
| 4. 数据位置 | 自动列出独立磁盘（含剩余空间），点选即可 |
| 5. 安装 | 构建镜像 → 启动容器 → 健康检查 → 自动激活，日志实时滚动 |

完成后页面给出访问地址、管理员账号、初始密码与激活结果。

说明：

- 向导只监听安装期间，关闭窗口不影响系统运行
- 已安装过的目录会提示「覆盖配置」（不删除数据库数据）
- 激活失败不阻断安装，可稍后在「系统设置 → 授权管理」重试
- 手工排障：`tail -f /tmp/servhub-installer.log`

# 备用方式：设置向导（原生模式）

> 上面的「可视化安装」是推荐路径。如果你的服务器 Docker 版本较老、改用原生模式向导，按下面的步骤来，每一步都有完整命令，复制粘贴即可。更详细的图文步骤见 [小白上手手册](docs/小白上手手册.md)。

---

## 第一步：登录服务器

用宝塔面板的「终端」或者 SSH 工具（如 Xshell、Termius）登录你的服务器。

登录后你会看到类似这样的提示符：
```
root@你的服务器名:~#
```

后面的所有命令都是在那个 `#` 后面粘贴执行的。

---

## 第二步：安装 Docker（如果已经装过可跳过）

执行这一条命令，它会自动帮你装好 Docker：

```bash
curl -fsSL https://get.docker.com | bash -s docker --mirror Aliyun
```

装完后，启动 Docker 并设置开机自启：

```bash
systemctl enable docker
systemctl start docker
```

验证是否装好（看到版本号就说明成功了）：

```bash
docker --version
```

> 如果显示 `Docker version 27.x` 或更高，就没问题。

---

## 第三步：拉取项目代码

把项目下载到服务器的 `/opt/servhub` 目录：

```bash
git clone https://gitee.com/xelloss-zhanggangan/servhub-cloud.git /opt/servhub
```

> 仓库已公开，克隆不需要凭据。若要闭源使用，请先取得商业授权（README 末尾有联系方式）。

进入项目目录：

```bash
cd /opt/servhub
```

### 授权 Secret（首次部署必须准备）

授权 Client Key 不在 Git 仓库中，也不会由设置向导展示。请把供应商提供的密钥文件放到服务器项目目录，并限制权限：

```bash
mkdir -p /opt/servhub/.secrets
chmod 700 /opt/servhub/.secrets
install -m 600 /安全路径/license-client-key.txt /opt/servhub/.secrets/license-client-key
```

不要创建空文件；空文件或路径不存在都会导致 Docker 报 `invalid mount config`。如果是旧版升级且 `.env.production` 里仍有 `LICENSE_CLIENT_KEY`，最新 `deploy.sh` 会在部署前自动迁移到该 Secret 文件并从 env 删除。

---

## 第四步：启动安装向导

执行：

```bash
NGINX_DISABLE=1 RUN_NATIVE=1 WIZARD_PORT=8787 ./setup-wizard.sh
```

等待大约 30 秒，你会看到这样的输出：

```
============================================================
  ServHub 设置向导（原生模式）已就绪
------------------------------------------------------------
  浏览器打开：
   - 本地测试 :  http://localhost:8787/#token=本次随机令牌
   - 服务器IP :  http://你的服务器IP:8787/#token=本次随机令牌
============================================================
```

---

## 第五步：浏览器打开向导页面

复制启动脚本打印的**完整地址**（包含本次随机生成的 `#token=...`）到浏览器。不要自行省略令牌，也不要把该地址转发给无关人员。令牌放在 URL Fragment 中，不会进入服务器访问日志。

> **重要**：如需远程打开，只把 **8787/TCP** 临时放行给你的管理电脑公网 IP，禁止使用 `0.0.0.0/0` 全网开放。安装结束后立即关闭该端口并退出向导进程。

打开后你会看到一个安装向导页面，上面会实时显示安装进度。

---

## 第六步：完成 5 步配置

向导页面会引导你完成 5 步配置：

### 第 1 步：基础设置

| 项目 | 填什么 | 说明 |
|------|--------|------|
| HTTP 端口 | `8090` | 你的网站访问端口，默认 8090 |
| 嵌入代理端口 | `8091` | 嵌入功能用的端口，默认 8091 |
| 域名 | 你的域名或 IP | 比如 `http://8.210.199.238:8090` |

> 如果你暂时没有域名，直接填 `http://服务器IP:8090` 就行。

### 第 2 步：管理员账号

| 项目 | 填什么 |
|------|--------|
| 管理员用户名 | `admin`（或你喜欢的） |
| 管理员密码 | 设一个你记得住的密码 |
| 管理员邮箱 | 你的邮箱 |

### 第 3 步：授权服务

授权服务地址、Key ID 和 Client Key 已由官方安全内置，安装人员不能修改，也无需填写。向导会自动写入 `.env.production`，后端同时使用只读签名配置进行完整性校验。

> 安装完成后只需要在系统激活页面输入供应商提供的激活码。

### 第 4 步：邮箱配置（可选）

如果你需要邮件通知功能，填写 SMTP 信息。不需要的话可以直接跳过。

### 第 5 步：确认并部署

检查配置无误后，点击页面上的 **「一键部署」** 按钮。

---

## 第七步：等待部署完成

点击部署后，页面会显示：

- **顶部进度条**：显示整体进度百分比
- **步骤卡片**：每个步骤的完成状态（打勾表示完成）
- **底部日志**：实时输出的安装日志

整个过程大约需要 **5~15 分钟**，取决于服务器网速。

看到所有步骤都打勾、进度条到 100%，就说明部署成功了。

---

## 第八步：放行端口并访问

部署完成后，需要放行以下端口：

| 端口 | 用途 |
|------|------|
| 8090 | 网站主页面 |
| 8091 | 嵌入代理（如果用到的话） |

放行后，在浏览器打开：

```
http://你的服务器IP:8090/
```

用第六步设置的管理员账号密码登录，就可以开始使用了。

---

## 常见问题

### Q：打开 8787 页面显示无法访问

检查 3 个地方：
1. 服务器安全组是否放行了 8787 端口
2. 宝塔面板是否放行了 8787 端口
3. 向导是否还在运行（在服务器终端看是否还有输出）

如果向导已经停了，重新执行第四步的命令启动。

### Q：部署时报 "unsupported shim version" 错误

Docker 版本太旧，重新安装：

```bash
curl -fsSL https://get.docker.com | bash -s docker --mirror Aliyun
systemctl restart docker
```

### Q：部署时报 "pids_limit" 或 "worker_processes" 错误

代码已经修复了，拉最新代码后重建 frontend 容器：

```bash
cd /opt/servhub
git pull origin main
docker compose --env-file .env.production up -d --build frontend
```

然后回到向导页面重新点「一键部署」，或者用上面的命令直接单独重建 frontend。

### Q：报 `invalid mount config`，找不到 `.secrets/license-client-key`

说明宿主机授权 Secret 文件还没有准备好。执行：

```bash
cd /opt/servhub
mkdir -p .secrets
chmod 700 .secrets
install -m 600 /安全路径/license-client-key.txt .secrets/license-client-key
./deploy.sh --setup
docker compose --env-file .env.production up -d --build
```

如果没有供应商提供的 Client Key，不要用随机字符串或空文件替代，应先联系供应商获取对应授权凭据。

### Q：8090 页面打不开但部署显示成功

检查 frontend 容器是否正常运行：

```bash
cd /opt/servhub
docker compose --env-file .env.production ps
```

如果 `servhub_frontend` 显示 `Restarting`，看日志：

```bash
docker logs servhub_frontend --tail 20
```

如果是 nginx 配置报错，单独重建 frontend 容器：

```bash
cd /opt/servhub
git pull origin main
docker compose --env-file .env.production up -d --build frontend
```

### Q：想重新配置怎么办

重新启动向导：

```bash
cd /opt/servhub
NGINX_DISABLE=1 RUN_NATIVE=1 WIZARD_PORT=8787 ./setup-wizard.sh
```

然后重新打开 `http://服务器IP:8787/` 配置即可。

### Q：想更新到最新版本

```bash
cd /opt/servhub
git pull origin main
docker compose --env-file .env.production up -d --build
```

更新代码不会删除 `db_data`、`uploads`、`license_data` Docker 卷；不要使用 `docker compose down -v`，否则会删除业务数据。

### Q：只想单独重建某个容器（比如 frontend）

不需要全部重新构建，只重建需要更新的那个：

```bash
cd /opt/servhub
git pull origin main
docker compose --env-file .env.production up -d --build frontend
```

> 把 `frontend` 换成 `backend`、`db`、`embed-proxy` 就能重建对应的服务。

---

## 日常运维命令速查

```bash
# 查看容器状态
cd /opt/servhub && docker compose --env-file .env.production ps

# 重启所有服务
cd /opt/servhub && docker compose --env-file .env.production restart

# 停止所有服务
cd /opt/servhub && docker compose --env-file .env.production down

# 查看某个服务的日志（比如后端）
docker logs servhub_backend --tail 50 -f

# 更新到最新版本
cd /opt/servhub && git pull origin main && docker compose --env-file .env.production up -d --build
```

---

## 技术支持

遇到问题不要慌，把以下信息发给技术支持：

1. 哪一步出了问题
2. 报错信息截图或复制
3. `docker compose --env-file .env.production ps` 的输出
