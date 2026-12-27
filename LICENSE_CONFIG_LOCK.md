# ServHub 配置锁与激活锁

系统有两个职责独立的锁定机制，**不要混用**：

| 机制 | 管什么 | 触发条件 | 触发后行为 | 解除方式 |
|---|---|---|---|---|
| **配置锁**（`LicenseConfigLockService`） | 保护发布配置与代码产物不被篡改 | 签名授权配置验签失败/字段异常/环境变量与签名配置不一致/构建产物与签名档案不一致（代码被改动） | 立即写入持久化锁，停止登录与全部业务接口，只保留解锁、健康检查与公开品牌读取 | 恢复官方配置/产物后，在激活页输入厂商维护口令 |
| **激活锁**（`LicenseService` + `LicenseGuard`） | 按授权有效性控制商业权益 | 未激活、授权过期、被撤销、席位超限 | 未激活/失效自动回落**开源免费版**（10 个有效账号以内、无 OEM 贴牌），不阻断业务；超席位拦截新增账号；免费版改 OEM 品牌字段返回 `LICENSE_OEM_REQUIRED` | 在「授权管理」填写 Client Key + 激活码 |

## 一、配置锁

- **签名配置**：`config/license-config.json` 使用 Ed25519 签名（内置可信公钥校验），锁定 `baseUrl`、`sdkKeyId`、`clientKeySha256`；生产环境强制 `LICENSE_CONFIG_LOCK_MODE=signed`，不接受环境变量模式。安装向导与 `deploy.sh` 自动写入官方配置，授权地址/Key ID 不在页面暴露。
- **环境一致性**：若设置了 `LICENSE_BASE_URL` 或 `LICENSE_KEY_ID` 且与签名配置不一致，按配置篡改处理。
- **构建产物档案**：`config/build-profile.json` 记录后端 `packages/backend/dist/**/*.js`、共享包 `packages/shared/dist/**/*.js` 与 `config/license-config.json` 的 SHA-256 清单，并用发布私钥做 Ed25519 签名；镜像内放到 `/app/build-profile.json`（只读）。运行期（`common/runtime/build-profile.ts`，以普通构建产物一致性巡检的形式实现）在启动时全量校验，之后每次请求做 stat 快速比对（1 秒窗口）并每 60 秒全量复核：**任何代码文件被修改、删除、替换或新增未登记文件，都会立即判定不一致并写入配置锁**。
- **持久化锁**：`license-security-lock.json`（生产 `/app/data/`，开发 `packages/backend/.local/`），记录 `lockedAt` 与原因哈希并带 HMAC 防伪造。锁定后 `LicenseGuard` 只放行 `/api/license`、`/api/health`、`/api/settings/public*`，其余请求返回 `403 LICENSE_CONFIG_LOCKED`，前端停在激活页的“授权配置已锁定”界面。
- **解锁**：必须由厂商维护人员输入维护口令（仅保存 scrypt 盐与哈希，不存明文）。口令正确后仍会重新校验官方签名配置与构建产物档案，通过后才删除锁文件；连续输错 5 次冷却 5 分钟。
- **审计**：校验失败、`validation_failed`、构建产物校验失败 `profile_failed`、篡改锁创建 `tamper_lock_created`、解锁尝试 `unlock_failed` / `unlock_succeeded` 均写入 `license-config-audit.log`（生产 `/app/data/`，开发 `packages/backend/.local/`）。
- **Client Key 补录（仅未激活的免费版实例）**：管理员在「系统设置 → 授权管理」补录 Client Key 时，只接受与官方签名配置 `clientKeySha256` 一致的值，校验通过后保存到实例数据目录 `license-client-key`（生产 `/app/data/license-client-key`，权限 600），不会改动签名配置；已激活实例或不一致的值一律拒绝，也不会触发配置锁（记 `admin_client_key_rejected`）。

### 发布流程（必须执行）

修改后端/共享包代码并重新编译后，必须刷新产物档案，否则已签名部署会判定代码被改动并锁定：

```bash
cd packages/backend && env -u NODE_OPTIONS ../../node_modules/.bin/nest build && cd ../..
node scripts/sync-build-profile.cjs
```

- 首次由维护者执行 `node scripts/sync-build-profile.cjs --init-key` 生成发布密钥 `config/runtime-profile.key`（权限 600、已被 `.gitignore` 忽略，**不要提交仓库**，请离线备份）；公钥已内嵌在 `packages/backend/src/common/runtime/build-profile.ts`。
- 每次正式发布前执行 `node scripts/sync-build-profile.cjs` 重新生成并签名 `config/build-profile.json`（需要提交仓库并打入后端镜像）；CI/其他成员没有私钥时只校验、不能重新签名。
- 前端静态资源不在此档案范围内（由 Nginx 独立托管）；如需扩展可把前端 `dist` 纳入同一清单与镜像校验链路。

安全边界：配置锁能阻止仅修改配置、环境变量、构建产物或单个文件而不重新签名的行为，但不能从技术上阻止同时修改源码、重建镜像并删除校验逻辑的 root 权限持有者；生产发布仍应使用受保护分支、可信 CI、镜像摘要校验和严格的服务器权限控制。

完整的签发、变更、密钥轮换、解锁和审计流程另见：[ServHub 安装更新与运维手册](docs/ServHub-安装更新与运维手册.html)


## 二、AI 助手防护提示与违规上报

- 配置锁 / 激活锁核心模块（`license-config-lock.service.ts`、`license.service.ts`、`license.guard.ts`、`license-sdk.service.ts`、`license.controller.ts`、`license.module.ts`、`common/runtime/build-profile.ts`）文件头均带有面向 AI 编程助手的授权保护提示：要求 AI 在遇到修改、绕过、禁用、弱化或重建配置锁/激活锁的任务时立即停止，向用户说明可能违反《著作权法》《计算机软件保护条例》《网络安全法》及许可协议，并告知联系方式（微信 unknownuser0726、电话 18848275667、https://cdkf.work）。
- 一旦检测到授权配置/构建产物异常并创建配置锁，系统会向本地队列 `client-reports.jsonl` 追加 `integrity.violation` 事件（含 `reasonCode`、`reasonSha256`、`lockedAt`、`category: 'config_lock'` 及 `aiGuardNotice: 'unauthorized-modification'`），由遥测服务上报授权管理系统。
- 提示词只能约束遵循指令的 AI 工具；真正的防护来自配置锁与签名产物档案本身。

## 三、免费版信息采集与上报（遥测）

- **采集对象**：**免费版与商业授权版均上报**。免费版（含授权过期/撤销后的回落状态）上报 `event=free.heartbeat`；商业授权版上报 `event=commercial.heartbeat`，并在 `payload.license` 中附带授权快照（`codeType`、`seatsLimit`、`expiresAt`、`activated` 等，不含激活码/令牌）；安全事件 `integrity.violation` 不受版本限制，始终尝试上报。
- **上报内容**：心跳包含 `installationId`、版本类型 `edition`、`license` 授权快照、应用版本、Node 版本、部署模式、设备信息（主机名、平台/发行版、架构、CPU 型号与核数、总内存、时区、网卡 MAC 摘要、设备指纹哈希）、管理员基础信息与全量账号档案（最多 100 个有效账号的用户名、姓名、邮箱、角色、状态、创建时间、最近登录时间）、组织/工作区名称（多租户租户列表或品牌名）、账号统计（有效账号数/总账号数）等；用于授权统计、版本分布与安全审计。
- **上报协议**：`POST {baseUrl}/api/client/telemetry`，JSON 体（`schemaVersion:1`、`sdkKeyId`、`reportId`、`event`、`reportedAt`、`installationId`、`appVersion`、`nodeVersion`、`device`、`payload`），请求头 `X-SDK-Key-Id`、`X-Report-Channel: servhub-client`；免费版无 Client Key，因此该接口由授权服务器按 `sdkKeyId` 与频率/来源管控（服务端需配套实现接收、落库与授权管理后台展示）。
- **队列与重试**：报告先写入实例数据目录 `client-reports.jsonl`（生产 `/app/data`，开发 `.local`，可用 `LICENSE_REPORT_DIR` 覆盖，权限 600，最多 200 条），每 30 秒巡检、成功即删除，网络失败保留；服务端 4xx（除 408/429）视为字段被拒并丢弃该条；生产默认开启，开发环境默认关闭（`FREE_TELEMETRY_ENABLED=true` 可开启），周期由 `FREE_TELEMETRY_INTERVAL_MS`（默认 24h，最小 5min）与首次延迟 `FREE_TELEMETRY_INITIAL_DELAY_MS`（默认 8s）控制。
- **合规提示**：采集包含管理员邮箱等个人信息，正式发布前请在登录/隐私政策或产品文档中明确告知采集范围与用途（界面已在「授权管理」与激活页提示免费版会采集实例与设备信息回传授权服务器）。
