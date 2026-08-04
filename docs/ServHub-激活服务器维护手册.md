# ServHub 激活服务器维护手册

更新日期：2026-08-04

## 一、当前安全结构

ServHub 的生产授权配置不再由安装人员填写：

- 设置向导不会显示或接收授权服务器地址、Key ID、Client Key。
- `deploy.sh` 和设置向导后端会自动写入官方配置。
- 后端镜像内置只读的 `config/license-config.json`，使用 Ed25519 公钥验证签名。
- `.env.production` 中只保留授权地址、Key ID 和 Secret 文件路径；Client Key 不进入 env、不进入仓库。
- 生产环境强制使用 `signed` 模式，不能通过环境变量切换回普通 `env` 模式。
- 已激活实例一旦发现授权配置不一致，会写入持久化篡改锁并停止登录和业务接口。
- 解锁口令在源码中只保存 scrypt 盐和派生哈希，不保存明文。

> 维护口令明文不写入本手册、源码、Git、Docker 镜像或日志。

## 二、关键文件

| 文件 | 用途 |
|---|---|
| `config/license-config.json` | 官方授权配置签名文件，只包含地址、Key ID、Client Key 指纹和签名，不包含 Client Key 明文 |
| `packages/backend/src/modules/license/trusted-license-config-keys.ts` | 后端信任的 Ed25519 公钥列表 |
| `packages/backend/src/modules/license/license-config-lock.service.ts` | 验签、篡改锁、维护口令哈希验证和审计 |
| `setup-wizard/setup-backend.js` | 设置向导服务端固定写入官方授权配置 |
| `deploy.sh` | 命令行部署时固定写入官方授权配置 |
| `/app/data/license-security-lock.json` | 生产服务器上的持久化篡改锁，位于 `license_data` Docker 卷 |
| `/app/data/license-config-audit.log` | 授权配置验签、锁定和解锁审计日志 |
| `/run/secrets/servhub_license_client_key` | Docker Secret，只读挂载 Client Key，来源为服务器上的 `.secrets/license-client-key` |

当前离线签名私钥已保存在本机仓库外：

```text
~/Documents/sh/servhub-license-maintenance/servhub-license-config-20260804-private.pem
```

它不应复制到项目目录、生产服务器或 Git 仓库。至少制作一份加密离线备份。

## 三、日常检查

查看最近的授权安全审计：

```bash
docker exec servhub_backend tail -n 100 /app/data/license-config-audit.log
```

检查是否存在篡改锁：

```bash
docker exec servhub_backend sh -c 'test -f /app/data/license-security-lock.json && echo LOCKED || echo OK'
```

不要直接删除锁文件。正确流程是恢复官方配置，然后在激活页面输入维护口令解锁。

## 四、必须长期保存的材料

| 材料 | 保存位置/方式 | 作用 | 是否可提交 Git |
|---|---|---|---|
| 离线 Ed25519 私钥 | 可信维护电脑的加密离线备份，至少两份 | 签发或轮换官方授权配置 | 否 |
| Client Key 原始 Secret | 密钥管理器或加密离线备份 | 生成服务器上的 `.secrets/license-client-key` | 否 |
| 生产 `.env.production` | 加密备份 | 数据库密码、JWT、管理员和站点配置 | 否 |
| Docker `db_data` 卷 | 服务器备份 | PostgreSQL 业务数据 | 不适用 |
| Docker `uploads` 卷 | 服务器备份 | 附件和上传文件 | 不适用 |
| Docker `license_data` 卷 | 服务器备份 | 授权篡改锁和审计日志 | 不适用 |

代码、Dockerfile、Compose、签名配置和文档已经在 Git 中；不要把 `.env`、`.env.production`、`.secrets/`、SSH 私钥或数据库文件加入仓库。

## 五、从仓库更新或重新安装

仓库保存的是源码和部署配置，不是包含生产数据和 Client Key 的完整镜像。新服务器不能只执行 `git clone` 就启动，至少需要：

1. 安装 Docker 与 Compose 插件。
2. 克隆仓库并进入项目目录。
3. 准备 `.secrets/license-client-key`（权限 `600`）。
4. 通过设置向导生成 `.env.production`，或从加密备份恢复它。
5. 执行 `docker compose --env-file .env.production up -d --build`。

已有服务器更新代码时：

```bash
cd /opt/sverhub
git pull origin main
test -s .secrets/license-client-key
docker compose --env-file .env.production up -d --build
```

该流程不会删除 `db_data`、`uploads`、`license_data` 卷；不要使用 `docker compose down -v`。

## 六、更换激活服务器、Key ID 或 Client Key

此操作必须在可信维护电脑完成。

### 1. 准备新 Client Key Secret 文件

```bash
umask 077
printf '%s' '新的 Client Key' > /安全路径/license-client-key.txt
chmod 600 /安全路径/license-client-key.txt
```

完成签名后立即安全删除该临时文件，并清理终端历史中可能出现的密钥。

### 2. 签发新配置

每次维护都必须递增 `config-version`：

```bash
cd /项目路径/packages/backend
npm run license:config -- sign \
  --private-key ~/Documents/sh/servhub-license-maintenance/servhub-license-config-20260804-private.pem \
  --client-key-file /安全路径/license-client-key.txt \
  --base-url https://新的授权服务器/auth \
  --sdk-key-id 新的_KEY_ID \
  --config-version 2 \
  --output /项目路径/config/license-config.json
```

### 3. 离线验证

```bash
cd /项目路径/packages/backend
npm run license:config -- verify \
  --public-key ~/Documents/sh/servhub-license-maintenance/servhub-license-config-20260804-public.pem \
  --client-key-file /安全路径/license-client-key.txt \
  --config /项目路径/config/license-config.json
```

### 4. 同步部署程序中的官方非密钥元数据

同时更新以下两处固定配置中的 URL 和 Key ID；Client Key 只通过 Secret 文件提供：

- `setup-wizard/setup-backend.js` 中的 `OFFICIAL_LICENSE_CONFIG`
- `deploy.sh` 中的 `OFFICIAL_LICENSE_*`

安装页面本身不得增加 Client Key 输入框，也不得把 Client Key 放进任何浏览器接口响应。

### 5. 发布并更新生产服务器

```bash
cd /opt/sverhub
git pull origin main
```

把新的 Client Key 文件放到生产项目目录（不要提交 Git），并同步 `.env.production` 中的 URL、Key ID 和 Secret 文件路径：

```bash
mkdir -p /opt/sverhub/.secrets
chmod 700 /opt/sverhub/.secrets
install -m 600 /安全路径/license-client-key.txt /opt/sverhub/.secrets/license-client-key
```

然后重建后端：

```bash
docker compose --env-file .env.production up -d --build --force-recreate backend
```

如果旧配置已经触发篡改锁，先确认新签名配置、URL、Key ID 和 Secret 文件指纹一致，再打开激活页面输入维护口令解锁。

## 七、轮换签名私钥

生成新密钥对：

```bash
cd /项目路径/packages/backend
npm run license:config -- generate-keypair \
  --out-dir /离线安全目录 \
  --name servhub-license-config-新日期
```

操作顺序：

1. 先把新公钥加入 `trusted-license-config-keys.ts`。
2. 发布包含新公钥的程序版本。
3. 使用新私钥签发 `config/license-config.json`。
4. 再次发布并验证生产环境。
5. 所有实例完成升级后，才可移除旧公钥。

私钥泄露时必须立即轮换，不能只修改 Key ID 或 Client Key。

## 八、轮换维护口令

把新维护口令写入权限为 `600` 的临时文件，然后生成新的 scrypt 盐和哈希：

```bash
cd /项目路径/packages/backend
npm run license:config -- hash-maintenance-password \
  --password-file /安全路径/maintenance-password.txt
```

把输出替换到 `license-config-lock.service.ts` 中：

- `MAINTENANCE_PASSWORD_SALT_HEX`
- `MAINTENANCE_PASSWORD_HASH_HEX`

随后安全删除口令临时文件、重新构建后端。不得把维护口令本身写进提交信息、文档、截图或工单。

## 九、故障恢复

出现“授权配置已锁定”时：

1. 检查 `.env.production` 的授权三项是否被改动。
2. 确认容器内 `/app/default-license-config.json` 来自当前官方镜像。
3. 查看 `/app/data/license-config-audit.log`。
4. 恢复官方配置并重建后端。
5. 在激活页面输入维护口令解锁。
6. 解锁后刷新授权状态；原授权无效时再输入新的激活码。

连续五次输入错误会进入五分钟冷却期。

## 十、安全边界

该机制可以阻止安装人员仅修改 `.env.production`、Compose 参数或签名配置来切换授权服务器，也能在已激活实例上形成持久锁。但拥有完整源码修改权、镜像重建权和服务器 root 权限的人，理论上仍可删除或重写程序校验逻辑。对此应配合：

- 限制仓库写权限和生产服务器 root 权限；
- 使用受保护分支、代码审查和发布签名；
- 只从可信 CI 构建并发布镜像；
- 对镜像摘要和 Git 提交进行部署审计。
