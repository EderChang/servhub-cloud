# ServHub 生产授权锁定模式

生产授权锁定模式用于阻止仅通过修改服务器环境变量，把系统切换到未经授权的许可服务器。
它不能阻止拥有完整源码、镜像构建权限或服务器 root 权限的人修改程序本身。

## 安全模型

- 应用只内置 Ed25519 公钥，离线签名私钥不进入源码、服务器或 Docker 镜像。
- 签名配置固定授权服务器地址、SDK Key ID、配置版本及客户端密钥 SHA-256 指纹。
- `LICENSE_CLIENT_KEY` 仍通过服务器安全环境变量提供，但必须与签名配置中的指纹一致。
- 服务器上的授权地址、Key ID 或签名配置被修改后，后端会拒绝启动或锁定业务接口。
- 每次加载成功或失败都会追加写入 `/app/data/license-config-audit.log`。

## 签发配置

先在离线可信电脑上保存新的客户端密钥，文件权限设置为 `600`。不要使用已经出现在聊天、日志或命令历史中的旧密钥。

```bash
chmod 600 /安全路径/license-client-key.txt
cd /项目路径/packages/backend
npm run license:config -- sign \
  --private-key /安全路径/servhub-license-config-private.pem \
  --client-key-file /安全路径/license-client-key.txt \
  --base-url https://授权服务器地址/auth \
  --sdk-key-id 新的SDK_KEY_ID \
  --config-version 1 \
  --output /安全路径/license-config.json
```

## 宝塔服务器启用流程

先保持 `LICENSE_CONFIG_LOCK_MODE=env` 更新并启动一次新版本，然后把签名配置复制到持久化授权目录：

```bash
docker cp ./license-config.json servhub_backend:/app/data/license-config.json
```

在 `.env.production` 中填写新的客户端密钥，并启用签名模式：

```dotenv
LICENSE_CONFIG_LOCK_MODE=signed
LICENSE_CONFIG_FILE=/app/data/license-config.json
LICENSE_CONFIG_AUDIT_FILE=/app/data/license-config-audit.log
LICENSE_BASE_URL=https://授权服务器地址/auth
LICENSE_KEY_ID=新的SDK_KEY_ID
LICENSE_CLIENT_KEY=新的客户端密钥
```

然后重建后端：

```bash
docker compose --project-name servhub --env-file .env.production up -d --build --force-recreate backend
```

## 修改授权配置

每次变更授权服务器、SDK Key ID 或客户端密钥时：

1. 使用离线私钥重新签发配置，并递增 `config-version`。
2. 同时更新服务器的 `LICENSE_CLIENT_KEY`。
3. 把新配置复制到 `/app/data/license-config.json`。
4. 重建或重启后端并检查审计日志。

```bash
docker exec servhub_backend tail -n 50 /app/data/license-config-audit.log
```

签名私钥一旦丢失，只能通过发布包含新公钥的程序版本完成轮换；签名私钥一旦泄露，必须立即增加新公钥、发布新版本并停用旧公钥。
