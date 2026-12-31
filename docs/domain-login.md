# 域登录接口契约（ServHub 移动工作台依赖）

App 的「域登录」不直接连接域控制器，而是调用部署在服务器上的 ServHub 后端接口，由后端读取
`DOMAIN_*` 环境变量完成 Active Directory / LDAP 认证，通过后签发与本地登录一致的会话令牌。

> 现状说明：
> - `servhub-cloud` 后端已实现本契约（`packages/backend/src/modules/auth/domain-login.config.ts`、
>   `domain-ldap.service.ts`、`auth.controller.ts` 的 `POST /auth/domain-login` 与 `GET /auth/domain-config`，
>   配置说明见后端仓库 `.env.example` 的「域登录」段与 `docs/domain-login.md`）。
> - 需要把后端更新到包含该实现的版本，并在环境变量中配置 `DOMAIN_*`；未配置 `DOMAIN_LOGIN_ENABLED=true` 时
>   App 会提示「当前服务器未启用域登录」。
> - 官方演示环境（`https://cdkf.work/servhub-cloud`）仍运行旧版后端、未内置该接口，App 调
>   `POST /api/auth/domain-login` 会收到 404 并提示「当前服务器版本尚不支持域登录接口」；
>   请在登录页「服务器 → 修改」填自己的私有化部署地址。本地联调仍可用 `tools/dev-gateway`。

---

## 1. `POST /api/auth/domain-login`

请求头：`Content-Type: application/json`（无需登录态）

请求体：

```json
{
  "username": "zhangsan",
  "password": "Zhang@12345",
  "domain": "CORP",
  "deviceId": "app-xxx"
}
```

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `username` | string | 是 | 域账号。可能包含 `CORP\zhangsan` 或 `zhangsan@corp.com` 写法 |
| `password` | string | 是 | 域密码，仅用于向域控制器 Bind 校验，后端不得落库或记录日志 |
| `domain` | string | 否 | 登录域名（NetBIOS 域短名）。为空时使用 `DOMAIN_LOGIN_DOMAIN` |
| `deviceId` | string | 否 | 设备标识，用于会话与设备绑定，与 `/auth/login` 一致 |

### 成功响应

与 `POST /api/auth/login` 完全一致（`success` 信封由后端 `TransformInterceptor` 统一包装）：

```json
{
  "success": true,
  "data": {
    "accessToken": "...",
    "refreshToken": "...",
    "expiresIn": 900,
    "sessionExpiresAt": "2027-01-07T02:53:53.597Z",
    "user": {
      "id": "user-id",
      "username": "zhangsan",
      "email": "zhangsan@corp.example.com",
      "firstName": "三",
      "lastName": "张",
      "roles": ["member"],
      "permissions": []
    }
  }
}
```

若账号命中两步验证策略，则返回与 `/auth/login` 相同的两步验证挑战（`twoFactorRequired: true`、
`challengeId` 等），客户端会引导用户输入验证码后再调用 `/auth/2fa/verify` 完成登录。

### 错误响应

错误信封沿用现有格式：`{ "success": false, "error": { "code": "...", "message": "..." } }`，
HTTP 状态码按旧版 `HttpException` 规则映射（见 `HttpExceptionFilter`）。App 已针对下列 `code` 做文案映射：

| HTTP | `code` | 触发场景 | App 提示 |
| --- | --- | --- | --- |
| 403 | `DOMAIN_LOGIN_DISABLED` | `DOMAIN_LOGIN_ENABLED != true` | 当前服务器未启用域登录，请联系管理员在服务端开启域认证配置 |
| 400 | `INVALID_PARAMS` | 账号或密码为空 | 请输入域账号和密码 |
| 401 | `INVALID_CREDENTIALS` | 域密码错误（LDAP 结果码 49） | 域账号或密码错误 |
| 401 | `USER_NOT_FOUND` | 目录中查无此人 | 域目录中未找到该账号，请确认账号是否正确 |
| 409 | `ACCOUNT_AMBIGUOUS` | 过滤器命中多个目录条目 | 域目录中存在多个匹配账号，请联系管理员 |
| 403/401 | `ACCOUNT_DISABLED` | 本地账号被禁用 | 账号已被禁用，请联系管理员 |
| 403 | `ACCOUNT_NOT_PROVISIONED` | 未开启自动建号且无本地账号 | 该域账号尚未开通 ServHub 访问权限，请联系管理员 |
| 429 | `LOGIN_RATE_LIMITED` | 触发登录限速（`details.retryAfterSeconds`） | 登录失败次数过多，请 N 秒后再试 |
| 502 | `LDAP_TLS_ERROR` | StartTLS / LDAPS 握手或证书校验失败 | 与域控制器的加密连接失败，请联系管理员检查证书或加密方式 |
| 503 | `LDAP_UNAVAILABLE` | 连接超时、拒绝连接、DNS 解析失败 | 无法连接域控制器，请联系管理员检查域配置与网络 |
| 504 | `LDAP_TIMEOUT` | 查询超时（可选细分） | 连接域控制器超时，请稍后重试 |
| 500 | `LDAP_BASE_NOT_FOUND` | Base DN 不存在（LDAP 结果码 32） | 域配置的 Base DN 不存在，请联系管理员 |
| 404 | `NOT_FOUND`（框架默认） | 后端未实现本接口 | 当前服务器版本尚不支持域登录接口，请联系管理员升级服务端 |

### 后端实现建议

1. **读取配置**（安装向导写入的 `.env.production` / 容器环境变量）：
   - `DOMAIN_LOGIN_ENABLED`（`true/false`）
   - `DOMAIN_LDAP_HOST`、`DOMAIN_LDAP_PORT`（默认 389 / 636）
   - `DOMAIN_LDAP_SECURITY`：`none` / `starttls` / `ldaps`
   - `DOMAIN_LDAP_BASE_DN`、`DOMAIN_LDAP_BIND_DN`、`DOMAIN_LDAP_BIND_PASSWORD`
   - `DOMAIN_LDAP_USER_FILTER`（含 `{{username}}`、`{{domain}}` 占位符，如 `(sAMAccountName={{username}})`）
   - `DOMAIN_LDAP_ATTR_USERNAME`、`DOMAIN_LDAP_ATTR_DISPLAY_NAME`、`DOMAIN_LDAP_ATTR_EMAIL`
   - `DOMAIN_LOGIN_DOMAIN`（默认登录域名）、`DOMAIN_LOGIN_AUTO_PROVISION`（自动建号）
   - `DOMAIN_LOGIN_ALLOW_LOCAL`（是否保留本地账号登录）、`DOMAIN_LDAP_TLS_INSECURE`、`DOMAIN_LDAP_TIMEOUT_MS`
2. **LDAP 校验流程**：
   1. 账号归一化：去掉 `DOMAIN\` 前缀或 `@domain` 后缀，处理大小写；`{{username}}` 用归一化后的账号，`{{domain}}` 用 `domain || DOMAIN_LOGIN_DOMAIN`。
   2. 用 `DOMAIN_LDAP_BIND_DN` / `DOMAIN_LDAP_BIND_PASSWORD` 做服务账号 Bind（`security` 为 `starttls` 时先发 StartTLS 扩展操作 OID `1.3.6.1.4.1.1466.20037`）。
   3. 以 `DOMAIN_LDAP_BASE_DN` 为根、按 `USER_FILTER` 做子树查询（读取 dn、显示名、邮箱属性，限制条数 2–3 条判断重复）。
   4. 用查到的用户 DN 和用户提交的密码做第二次 Bind：成功即密码正确；返回 49 即 `INVALID_CREDENTIALS`；其余按结果码映射上表错误。
3. **账号落地**：
   - 按 `username`（或邮箱）查找本地 `User`；存在则校验是否 `active`；
   - 不存在且 `DOMAIN_LOGIN_AUTO_PROVISION=true` 时自动创建账号（角色取默认值，`firstName` / `lastName` 可由显示名拆分，`email` 取目录邮箱）；否则返回 `ACCOUNT_NOT_PROVISIONED`；
   - 复用现有 `AuthService.issueSession()` 签发令牌，保证刷新、会话策略、登出、两步验证策略与本地登录一致；
   - `DOMAIN_LOGIN_ALLOW_LOCAL=false` 时，`/auth/login` 可拒绝本地密码登录（仅保留域登录）。App 端已移除「本地账号」页签，只提供域登录入口。
4. **限速与审计**：沿用 `assertLoginRateLimit` / 登录失败记录逻辑，避免域接口被暴力尝试。

参考实现（仅开发联调用，非生产）：`tools/dev-gateway/gateway.py` 中的 `domain_login()`，
使用纯标准库 LDAP 客户端 `tools/dev-gateway/ldap_client.py` 实现了上述步骤 1–3 与错误码映射。

---

## 2. `GET /api/auth/domain-config`（可选）

App 用于探测服务器是否启用域登录（不强制要求）。

```json
{ "success": true, "data": { "enabled": true, "loginDomain": "CORP" } }
```

公共字段，不得包含 Bind DN 密码等敏感信息。当前版本 App 未依赖该接口，缺失时不影响使用。

---

## 3. 本地联调

```bash
# 启动联调网关 + 内置模拟 LDAP（账号 zhangsan / Zhang@12345），并转发其余 /api 请求到演示环境
python3 tools/dev-gateway/gateway.py --mock-ldap

# 另开终端启动 App（H5 开发模式，/api 自动代理到网关）
npm run dev:h5
```

如需关闭域登录模拟：`DOMAIN_LOGIN_ENABLED=false python3 tools/dev-gateway/gateway.py --mock-ldap`，
App 端会提示「当前服务器未启用域登录，请联系管理员在服务端开启域认证配置」。

---

## 4. 服务端部署与多服务器配置（已实现）

服务端实现位于 `packages/backend/src/modules/auth/`：

- `domain-login.config.ts`：读取 `DOMAIN_*` 环境变量、账号归一化、LDAP 过滤器转义、错误码映射
- `domain-ldap.service.ts`：用 `ldapts` 连接域控制器（服务账号检索 → 用户 DN 二次 Bind），支持 `none` / `starttls` / `ldaps`
- `auth.service.ts` / `auth.controller.ts`：`POST /api/auth/domain-login`、`GET /api/auth/domain-config`，以及 `DOMAIN_LOGIN_ALLOW_LOCAL=false` 时拒绝 `/api/auth/login`

每台服务器部署时配置自己的 `DOMAIN_*` 即可，不需要改代码。目录来源支持两种：**内置 OpenLDAP 目录服务**（随安装包一起部署，开箱即用）或**外部 AD/LDAP 域控制器**（客户自有域控），可在安装向导选择，也可安装后在管理后台「系统设置 → 域登录」随时切换。配置入口任选其一：

### 4.1 安装向导（新服务器首次部署）

运行 `bash install-online.sh` 打开安装向导，第 3 步「管理员与访问地址」里勾选 **启用域登录（AD / LDAP，可选）**，填写：

| 向导字段 | 环境变量 | 说明 |
|---|---|---|
| 域控制器地址 | `DOMAIN_LDAP_HOST` | 如 `dc01.corp.example.com` |
| 连接方式 | `DOMAIN_LDAP_SECURITY` | `none`（389）/ `starttls`（389 升级 TLS）/ `ldaps`（636 直接 TLS） |
| 域控制器端口 | `DOMAIN_LDAP_PORT` | 留空按连接方式取 389 / 636 |
| 默认登录域 | `DOMAIN_LOGIN_DOMAIN` | 如 `CORP`；App 端可不填域名 |
| Base DN | `DOMAIN_LDAP_BASE_DN` | 如 `dc=corp,dc=example,dc=com` |
| 检索账号 DN / 检索密码 | `DOMAIN_LDAP_BIND_DN` / `DOMAIN_LDAP_BIND_PASSWORD` | 只读权限即可；都留空则匿名检索 |
| 用户过滤器 | `DOMAIN_LDAP_USER_FILTER` | 默认 `(sAMAccountName={{username}})`，支持 `{{username}}` / `{{domain}}` |
| 连接超时 | `DOMAIN_LDAP_TIMEOUT_MS` | 默认 8000 |
| 自动创建本地账号 | `DOMAIN_LOGIN_AUTO_PROVISION` | 勾选后域账号首次登录自动建号（默认「成员」角色） |
| 保留本地账号密码登录 | `DOMAIN_LOGIN_ALLOW_LOCAL` | 取消勾选后仅允许域登录 |
| 信任自签 / 过期证书 | `DOMAIN_LDAP_TLS_INSECURE` | 仅内网使用 |

向导会把配置写入 `.env.production`；覆盖安装时如果未勾选域登录，只把 `DOMAIN_LOGIN_ENABLED` 置为 `false`，原有域控参数与检索密码保留。

### 4.2 Docker Compose 部署（`.env.production`）

`docker-compose.yml` 已把全部 `DOMAIN_*` 变量传入 `backend` 容器，编辑 `.env.production` 中的「域登录」段后重启后端即可：

```bash
docker compose --env-file .env.production up -d backend
curl -s http://127.0.0.1:8090/api/auth/domain-config
# {"success":true,"data":{"enabled":true,"loginDomain":"CORP"}}
```

### 4.3 已有服务器一键配置：`scripts/configure-domain-login.sh`

适用于已部署好的 Docker 或本地实例，免手工编辑 env：

```bash
# 启用域登录并重启后端
DOMAIN_LDAP_BIND_PASSWORD='检索账号密码' ./scripts/configure-domain-login.sh \
  --host dc01.corp.example.com --security starttls \
  --base-dn "dc=corp,dc=example,dc=com" \
  --bind-dn "cn=svc_servhub,ou=Services,dc=corp,dc=example,dc=com" \
  --domain CORP --auto-provision --restart

# 本地部署实例（local-deploy，使用 .env）
DOMAIN_LDAP_BIND_PASSWORD='***' ./scripts/configure-domain-login.sh --env-file .env \
  --host dc01.corp.example.com --base-dn dc=corp,dc=example,dc=com \
  --bind-dn "cn=svc_servhub,ou=Services,dc=corp,dc=example,dc=com" --restart

# 关闭域登录（保留已填的域控参数）
./scripts/configure-domain-login.sh --disable --restart

# 预演检查（不写文件，不显示密码）
./scripts/configure-domain-login.sh --host dc01 --base-dn dc=corp --dry-run
```

- 检索密码优先取 `--bind-password` 或环境变量 `DOMAIN_LDAP_BIND_PASSWORD`；不传时沿用环境文件中已保存的密码。
- 密码含 `$`、空格、`#` 时会自动用单引号写入，避免 `--env-file` / `source` 误解析。
- `--security ldaps` 且不传 `--port` 时后端按 636 连接；`none` / `starttls` 按 389。
- `--restart` 对 Docker 实例执行 `docker compose --env-file <env> up -d backend`；对 `--env-file .env` 执行 `local-deploy/stop.sh` + `start.sh`。

### 4.4 内置 OpenLDAP 目录服务（可选，随安装包部署）

没有现成 AD/LDAP 的客户或演示环境，可直接使用随安装包内置的 OpenLDAP（不需要额外服务器）：

- **安装向导**：第 3 步勾选「启用域登录」→「目录来源」选择「内置 OpenLDAP 目录服务」。安装器会自动生成随机绑定密码、写入 `DOMAIN_BUILTIN_*` 并把 `COMPOSE_PROFILES=builtin-ldap` 写入 `.env.production`，compose 会额外构建并启动一个轻量 `ldap` 容器（`servhub-ldap:local`）：
  - 只接入内部 `servhub_network`（`ldap:389`），**不向宿主机/公网映射端口**；
  - 数据落盘在 Docker 卷 `ldap_data`（目录数据需纳入备份）；
  - 默认 Base DN `dc=servhub,dc=local`，绑定账号 `cn=servhub,dc=servhub,dc=local`（随机密码），用户 OU `ou=users`。
- **系统设置 → 域登录**：目录来源切到「内置 OpenLDAP 目录服务」即可查看内置目录信息、测试连接；页面下方出现「内置目录用户（OpenLDAP）」管理卡片，可**新建用户 / 从系统用户导入 / 重置密码 / 删除用户**（账号规则 2-64 位字母开头；手机号码必填；密码至少 8 位；LDAP 中以 SSHA 哈希存储）。新建用户时可用「是否开启」开关直接指定账号是否启用；列表「状态」列显示已开启/已停用并可随时切换。停用账号在域登录校验（密码验证通过后）会被拒绝并提示「账号已停用」，不影响内置目录其他用户。
- **沿用系统已有用户**：不必为老用户重新建号。点「从系统用户导入」勾选已有账号（可搜索、只看可导入）并设置统一初始密码，系统会按原账号名/姓名/邮箱写入内置目录；域登录验证通过后按账号名（或邮箱）命中原 ServHub 账号，**角色、权限与历史数据保持不变**。已在目录中的账号自动跳过，已停用或账号名不符合目录规则（数字/中文开头等）的不可导入并显示原因。由于系统原密码是 argon2 不可逆哈希，无法还原到目录，导入后用户使用该初始密码登录，可随时在卡片中重置；接口为 `GET /api/settings/security/domain-login/builtin-users/import-candidates` 与 `POST /api/settings/security/domain-login/builtin-users/import`。
- **切换外部 AD/LDAP**：同一页面把目录来源切回「外部 AD / LDAP 域控制器」，填写客户域控信息保存即可；此前填过的外部域控参数（含检索密码密文）会作为快照保留，再切回内置目录时仍可用。
- **App 端**：与外部 AD 完全一致，域账号登录走 `/api/auth/domain-login`，无需区分目录来源。
- **手工配置已有 Docker 部署**（不想重装时）：在 `.env.production` 中设置
  ```ini
  DOMAIN_LOGIN_PROVIDER=builtin
  DOMAIN_BUILTIN_BASE_DN=dc=servhub,dc=local
  DOMAIN_BUILTIN_BIND_DN=cn=servhub,dc=servhub,dc=local
  DOMAIN_BUILTIN_BIND_PASSWORD=<至少 24 位随机串>
  DOMAIN_BUILTIN_USERS_OU=ou=users
  COMPOSE_PROFILES=builtin-ldap
  ```
  然后 `docker compose --project-name servhub --env-file .env.production -f docker-compose.yml up -d --build`，再到「系统设置 → 域登录」选择内置目录并保存启用；也可直接用下方 `scripts/configure-domain-login.sh --provider builtin`。
- 说明：内置 OpenLDAP 提供 LDAP 简单绑定认证（域登录需要的全部能力），不包含 Windows AD 的组策略、Kerberos 单点登录等；如果客户要求这些能力，请使用外部 AD 域控制器（`provider=external`）。

### 4.5 多台服务器部署注意事项

- **每台服务器各自配置 `DOMAIN_*`**：域控制器地址、Base DN、检索账号可能因客户网络而异；App 不写死域配置，全部由服务器决定。
- **批量部署示例**（每台机器执行同一脚本，参数来自各自的配置文件）：

  ```bash
  for host in 10.0.0.11 10.0.0.12 10.0.0.13; do
    scp scripts/configure-domain-login.sh root@$host:/opt/servhub/scripts/
    ssh root@$host 'cd /opt/servhub && DOMAIN_LDAP_BIND_PASSWORD="***" bash scripts/configure-domain-login.sh \
      --host dc01.corp.example.com --security ldaps --base-dn "dc=corp,dc=example,dc=com" \
      --bind-dn "cn=svc_servhub,ou=Services,dc=corp,dc=example,dc=com" --domain CORP --auto-provision --restart'
  done
  ```

- **证书**：域控使用企业自签 CA 且服务器未信任该 CA 时，先让服务器信任 CA；内网临时验证可加 `--tls-insecure`（对应 `DOMAIN_LDAP_TLS_INSECURE=true`）。
- **不要把自己锁在外面**：`--no-allow-local`（`DOMAIN_LOGIN_ALLOW_LOCAL=false`）会禁止本地账号密码登录；自动新建的域账号默认只有「成员」角色。需要保留后台管理入口时先用管理员域账号（或保持 `allow-local=true`），确认域账号权限后再关闭本地登录。
- **App 端**：登录页「服务器 → 修改」填当前服务器地址即可切换不同部署；App 只调用当前服务器地址下的 `/api/auth/domain-login`。
- **网络**：服务器需能访问域控制器的 389 / 636 端口；容器部署时确认容器网络到域控路由可达。

### 4.6 安装后在后台「系统设置 → 域登录」可视化修改（优先级最高）

安装时没开启域登录也没关系：管理员登录管理后台，进入「系统设置 → 域登录」页签即可可视化开启或修改，**保存后立即生效，无需改 `.env.production`、无需重启后端**。

- 配置优先级：**系统设置里保存的配置（Setting 表 `domain.login.config`） > 安装向导 / 环境变量 `DOMAIN_*`**。未在后台保存过时，页面会回显当前环境变量配置，并提示「当前生效的是安装向导 / .env.production 中的环境变量配置」。
- 页面首项「目录来源」可在**内置 OpenLDAP 目录服务**与**外部 AD / LDAP 域控制器**之间切换；其余字段与安装向导一致：启用开关、域控制器地址、连接方式、端口、默认登录域、连接超时、Base DN、检索账号 DN / 检索密码、用户过滤器、自动创建本地账号、保留本地账号密码登录、信任自签 / 过期证书。内置目录模式下还提供目录用户管理（新建 / 重置密码 / 删除）。
- 「测试连接」：只校验域控制器连通性与检索账号 Bind + Base DN 基础检索，不需要也不会校验普通用户密码。
- 检索密码：AES-256-GCM 加密后落库，接口与页面只返回「是否已保存」；留空表示沿用已保存的密码。
- 「恢复环境变量配置」：清除后台保存的配置，回退到安装向导 / `DOMAIN_*`。
- 后端接口（需要 `Setting:read` / `Setting:update` 权限）：
  - `GET /api/settings/security/domain-login` 读取（不含密码明文）
  - `PUT /api/settings/security/domain-login` 保存并立即生效
  - `POST /api/settings/security/domain-login/test` 测试连接
  - `DELETE /api/settings/security/domain-login` 恢复为环境变量配置
- App 端 `/api/auth/domain-login` 与 `/api/auth/domain-config` 都读取同一份生效配置；保存/关闭后 App 无需重启即可按新状态登录（`domain-config` 的 `enabled` 随之变化）。
- 对应文件：后端 `settings/domain-login-settings.dto.ts`、`settings.service.ts`（`getDomainLoginSettings` 等方法）、`auth/domain-ldap.service.ts`（`resolveConfig`、`probeDomainLdap`）；前端 `pages/settings/DomainLoginSettingsPanel.tsx`、「系统设置」页签「域登录」。

### 4.7 验证

```bash
# 1) 配置探测：enabled=true 表示配置已生效
curl -s http://127.0.0.1:8090/api/auth/domain-config
# 2) 域登录（成功后返回 accessToken/refreshToken；401 为账号或密码错误）
curl -s -X POST http://127.0.0.1:8090/api/auth/domain-login \
  -H 'Content-Type: application/json' \
  -d '{"username":"zhangsan","password":"***","domain":"CORP","deviceId":"test"}'
```

常见提示对照：`当前服务器版本尚不支持域登录接口` = 旧版后端（需更新到含本实现的版本）；`当前服务器未启用域登录` = `DOMAIN_LOGIN_ENABLED` 未生效（未改 `.env.production` 或容器未重启）；`无法连接域控制器` = 检查域控地址 / 端口 / 防火墙 / 连接方式。
