#!/usr/bin/env bash
# 客策 ServHub · 一键自检安装器
#
# 新服务器执行（仓库公开可读，不需要 Gitee Token）：
#   bash -c 'set -e; command -v curl >/dev/null 2>&1 || { if command -v apt-get >/dev/null 2>&1; then apt-get update && apt-get install -y curl; elif command -v dnf >/dev/null 2>&1; then dnf install -y curl; else yum install -y curl; fi; }; t=$(mktemp); curl -fL --retry 5 --retry-delay 2 https://gitee.com/xelloss-zhanggangan/sverhub/raw/main/install-servhub.sh -o "$t"; bash "$t"'
#
# 安装器只要求输入授权 Client Key。其余端口、管理员账号、管理员密码、
# 数据库密码与系统密钥均自动生成或使用安全默认值。

set -Eeuo pipefail

INSTALL_DIR="${SERVHUB_INSTALL_DIR:-/opt/sverhub}"
REPO_URL="https://gitee.com/xelloss-zhanggangan/sverhub.git"
REPO_BRANCH="${SERVHUB_REPO_BRANCH:-main}"
PROJECT_NAME="${COMPOSE_PROJECT_NAME:-servhub}"
ENV_FILE="${INSTALL_DIR}/.env.production"
SECRET_DIR="${INSTALL_DIR}/.secrets"
LICENSE_SECRET_FILE="${SECRET_DIR}/license-client-key"
EXPECTED_LICENSE_SHA256="7db1140da79971e1660f1e957ae4efff23a8c35306425eae7e56c5cf2e7d61e3"
OFFICIAL_LICENSE_BASE_URL="https://cdkf.work/auth"
OFFICIAL_LICENSE_KEY_ID="182b46ccd356f553"
GENERATED_ADMIN_PASSWORD=""
LOW_MEMORY=false

info() { printf '\n[ServHub] %s\n' "$*"; }
ok() { printf '[完成] %s\n' "$*"; }
warn() { printf '[提醒] %s\n' "$*" >&2; }
die() { printf '[失败] %s\n' "$*" >&2; exit 1; }

require_root() {
  [[ "${EUID:-$(id -u)}" -eq 0 ]] || die "请使用 root 用户运行此安装器"
  [[ "$INSTALL_DIR" == /* ]] || die "SERVHUB_INSTALL_DIR 必须是绝对路径"
  [[ "$INSTALL_DIR" != "/" && "$INSTALL_DIR" != "/opt" ]] || die "安装目录过于宽泛，请使用 /opt/sverhub 之类的独立目录"
}

retry() {
  local attempts="$1"
  local delay="$2"
  shift 2
  local n=1
  until "$@"; do
    if (( n >= attempts )); then
      return 1
    fi
    warn "第 ${n} 次执行失败，${delay} 秒后重试..."
    sleep "$delay"
    n=$((n + 1))
  done
}

install_base_packages() {
  info "检查基础工具"
  if command -v apt-get >/dev/null 2>&1; then
    export DEBIAN_FRONTEND=noninteractive
    dpkg --configure -a >/dev/null 2>&1 || true
    retry 3 3 apt-get update -y || die "apt 软件源更新失败，请检查服务器网络或软件源"
    if ! apt-get install -y ca-certificates curl git openssl; then
      warn "软件包状态异常，尝试自动修复后重装基础工具"
      if ! apt-get -f install -y; then
        warn "检测到旧 Node.js 开发包与新包文件冲突，尝试让 dpkg 完成覆盖升级"
        apt-get -o Dpkg::Options::="--force-overwrite" -f install -y || die "apt/dpkg 状态无法自动修复"
      fi
      dpkg --configure -a || die "dpkg 配置未完成"
      apt-get install -y ca-certificates curl git openssl || die "基础工具安装失败"
    fi
  elif command -v dnf >/dev/null 2>&1; then
    dnf install -y ca-certificates curl git openssl || die "基础工具安装失败"
  elif command -v yum >/dev/null 2>&1; then
    yum install -y ca-certificates curl git openssl || die "基础工具安装失败"
  else
    die "暂不支持当前系统的软件包管理器；请使用 Ubuntu、Debian、CentOS、Rocky 或 AlmaLinux"
  fi
  update-ca-certificates >/dev/null 2>&1 || true
  ok "curl、Git、证书和 OpenSSL 已就绪"
}

install_docker_if_needed() {
  info "检查 Docker 与 Compose"
  if ! command -v docker >/dev/null 2>&1; then
    local docker_installer
    docker_installer="$(mktemp /tmp/servhub-docker-install.XXXXXX)"
    retry 3 3 curl -fL --retry 3 --connect-timeout 15 https://get.docker.com -o "$docker_installer" \
      || die "Docker 官方安装脚本下载失败"
    sh "$docker_installer" || die "Docker 安装失败"
  fi

  if command -v systemctl >/dev/null 2>&1; then
    systemctl enable docker >/dev/null 2>&1 || true
    systemctl start docker || die "Docker 服务启动失败"
  else
    service docker start || die "Docker 服务启动失败"
  fi

  if ! docker compose version >/dev/null 2>&1; then
    if command -v apt-get >/dev/null 2>&1; then
      apt-get install -y docker-compose-plugin || true
    elif command -v dnf >/dev/null 2>&1; then
      dnf install -y docker-compose-plugin || true
    elif command -v yum >/dev/null 2>&1; then
      yum install -y docker-compose-plugin || true
    fi
  fi

  docker version >/dev/null 2>&1 || die "Docker 命令存在，但无法连接 Docker 服务"
  docker compose version >/dev/null 2>&1 || die "缺少 Docker Compose v2 插件"
  ok "$(docker --version)；$(docker compose version)"
}

anonymous_git() {
  git -c http.version=HTTP/1.1 "$@"
}

backup_incomplete_dir() {
  local target="$1"
  [[ -e "$target" ]] || return 0
  local backup="${target}.incomplete-$(date +%Y%m%d-%H%M%S)"
  mv "$target" "$backup"
  warn "检测到不完整目录，已保留为：$backup"
}

clone_fresh() {
  local parent
  parent="$(dirname -- "$INSTALL_DIR")"
  mkdir -p "$parent"
  local attempt
  for attempt in 1 2 3; do
    if anonymous_git clone --depth 1 --single-branch --branch "$REPO_BRANCH" --no-tags "$REPO_URL" "$INSTALL_DIR"; then
      return 0
    fi
    warn "源码下载中断（第 ${attempt}/3 次）"
    if [[ -e "$INSTALL_DIR" ]]; then
      mv "$INSTALL_DIR" "${INSTALL_DIR}.failed-$(date +%Y%m%d-%H%M%S)-${attempt}"
    fi
    sleep $((attempt * 2))
  done
  die "源码连续 3 次下载失败。请检查服务器到 gitee.com 的网络后重新运行同一条命令"
}

prepare_source() {
  info "检查并更新项目源码"
  if [[ -d "${INSTALL_DIR}/.git" ]]; then
    (
      cd "$INSTALL_DIR"
      git remote set-url origin "$REPO_URL"
      if retry 3 3 anonymous_git fetch --depth 1 origin "$REPO_BRANCH"; then
        git checkout "$REPO_BRANCH" >/dev/null 2>&1 || true
        if ! git merge --ff-only "origin/${REPO_BRANCH}"; then
          warn "当前项目有本地代码改动，已保留现状，未强制覆盖；本次继续使用现有源码"
        fi
      else
        warn "更新代码失败，本次继续使用服务器已有源码"
      fi
    )
  elif [[ -e "$INSTALL_DIR" ]]; then
    backup_incomplete_dir "$INSTALL_DIR"
    clone_fresh
  else
    clone_fresh
  fi

  [[ -f "${INSTALL_DIR}/docker-compose.yml" ]] || die "项目文件不完整：缺少 docker-compose.yml"
  [[ -f "${INSTALL_DIR}/deploy.sh" ]] || die "项目文件不完整：缺少 deploy.sh"
  git -C "$INSTALL_DIR" remote set-url origin "$REPO_URL" >/dev/null 2>&1 || true
  ok "项目目录已就绪：$INSTALL_DIR"
}

sha256_text() {
  printf '%s' "$1" | openssl dgst -sha256 -r | awk '{print $1}'
}

prepare_license_secret() {
  info "检查授权 Client Key"
  local existing_hash=""
  if [[ -s "$LICENSE_SECRET_FILE" ]]; then
    existing_hash="$(tr -d '\r\n' < "$LICENSE_SECRET_FILE" | openssl dgst -sha256 -r | awk '{print $1}')"
  fi
  if [[ "$existing_hash" == "$EXPECTED_LICENSE_SHA256" ]]; then
    chmod 700 "$SECRET_DIR"
    chmod 600 "$LICENSE_SECRET_FILE"
    ok "已检测到有效授权凭据，继续复用"
    return 0
  fi

  [[ -r /dev/tty ]] || die "当前环境无法读取交互输入，请在服务器终端直接执行安装命令"
  local client_key=""
  local actual_hash=""
  local attempt
  for attempt in 1 2 3; do
    printf '\n请输入 Client Key（输入不会显示）：' > /dev/tty
    IFS= read -r -s client_key < /dev/tty || true
    printf '\n' > /dev/tty
    client_key="${client_key//$'\r'/}"
    client_key="${client_key//$'\n'/}"
    [[ -n "$client_key" ]] || { warn "Client Key 不能为空"; continue; }
    actual_hash="$(sha256_text "$client_key")"
    if [[ "$actual_hash" == "$EXPECTED_LICENSE_SHA256" ]]; then
      break
    fi
    client_key=""
    warn "Client Key 不匹配，请核对后重试（${attempt}/3）"
  done
  [[ -n "$client_key" ]] || die "Client Key 校验失败，安装已停止"

  mkdir -p "$SECRET_DIR"
  chmod 700 "$SECRET_DIR"
  local secret_tmp="${LICENSE_SECRET_FILE}.tmp.$$"
  umask 077
  printf '%s\n' "$client_key" > "$secret_tmp"
  chmod 600 "$secret_tmp"
  mv "$secret_tmp" "$LICENSE_SECRET_FILE"
  client_key=""
  ok "Client Key 已写入仅 root 可读的 Docker Secret 文件"
}

get_env() {
  local key="$1"
  [[ -f "$ENV_FILE" ]] || return 0
  awk -v key="$key" '
    $0 ~ "^[[:space:]]*" key "=" {
      sub("^[[:space:]]*" key "=", "", $0)
      sub("[[:space:]]*#.*$", "", $0)
      gsub(/^"|"$/, "", $0)
      gsub(/^\047|\047$/, "", $0)
      print $0
      exit
    }
  ' "$ENV_FILE"
}

set_env() {
  local key="$1"
  local value="$2"
  local tmp="${ENV_FILE}.tmp.$$"
  awk -v key="$key" -v value="$value" '
    BEGIN { updated = 0 }
    $0 ~ "^[[:space:]]*" key "=" {
      print key "=" value
      updated = 1
      next
    }
    { print }
    END { if (!updated) print key "=" value }
  ' "$ENV_FILE" > "$tmp"
  chmod 600 "$tmp"
  mv "$tmp" "$ENV_FILE"
}

value_needs_replacement() {
  local value="$1"
  case "$value" in
    ''|replace_with_*|your_*|change_me*|*_here|*example.com*) return 0 ;;
    *) return 1 ;;
  esac
}

ensure_env_value() {
  local key="$1"
  local default_value="$2"
  local current
  current="$(get_env "$key")"
  if value_needs_replacement "$current"; then
    set_env "$key" "$default_value"
  fi
}

random_hex() {
  openssl rand -hex "${1:-32}"
}

detect_public_host() {
  local host=""
  host="$(curl -4 -fsS --connect-timeout 3 --max-time 5 https://api.ipify.org 2>/dev/null || true)"
  if [[ ! "$host" =~ ^[0-9a-fA-F:.]+$ ]]; then
    host="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
  fi
  printf '%s' "${host:-127.0.0.1}"
}

prepare_environment() {
  info "生成并校验生产环境配置"
  if [[ ! -f "$ENV_FILE" ]]; then
    [[ -f "${INSTALL_DIR}/.env.example" ]] || die "缺少 .env.example"
    cp "${INSTALL_DIR}/.env.example" "$ENV_FILE"
  fi
  chmod 600 "$ENV_FILE"

  local public_host
  public_host="$(detect_public_host)"
  ensure_env_value NODE_ENV production
  local current_app_url
  current_app_url="$(get_env APP_PUBLIC_URL)"
  if value_needs_replacement "$current_app_url" || [[ "$current_app_url" == http://localhost:* || "$current_app_url" == http://127.0.0.1:* ]]; then
    set_env APP_PUBLIC_URL "http://${public_host}:8090"
  fi
  local current_cors
  current_cors="$(get_env CORS_ORIGIN)"
  if value_needs_replacement "$current_cors" || [[ "$current_cors" == http://localhost:* || "$current_cors" == http://127.0.0.1:* ]]; then
    set_env CORS_ORIGIN "$(get_env APP_PUBLIC_URL)"
  fi
  ensure_env_value SERVHUB_HTTP_PORT 8090
  ensure_env_value SERVHUB_EMBED_PROXY_PORT 8091
  ensure_env_value SERVHUB_CONTAINER_PREFIX "$PROJECT_NAME"

  ensure_env_value POSTGRES_DB servhub
  ensure_env_value POSTGRES_USER servhub
  ensure_env_value POSTGRES_PASSWORD "$(random_hex 32)"
  ensure_env_value DATABASE_CONNECTION_LIMIT 10
  ensure_env_value JWT_ACCESS_SECRET "$(random_hex 32)"
  ensure_env_value JWT_REFRESH_SECRET "$(random_hex 32)"
  ensure_env_value JWT_ACCESS_EXPIRES_IN 15m
  ensure_env_value JWT_REFRESH_EXPIRES_IN 7d

  ensure_env_value ADMIN_USERNAME admin
  if value_needs_replacement "$(get_env ADMIN_PASSWORD)"; then
    GENERATED_ADMIN_PASSWORD="$(random_hex 12)"
    set_env ADMIN_PASSWORD "$GENERATED_ADMIN_PASSWORD"
  fi
  ensure_env_value ADMIN_EMAIL admin@servhub.local
  ensure_env_value ADMIN_NAME "ServHub 管理员"

  ensure_env_value UPLOAD_DIR /app/uploads
  ensure_env_value MAX_FILE_SIZE 52428800
  ensure_env_value PRISMA_SCHEMA_SYNC true
  ensure_env_value MAIL_CONFIG_SECRET "$(random_hex 32)"
  ensure_env_value EMBED_PROXY_SECRET "$(random_hex 32)"
  ensure_env_value EMBED_PROXY_ALLOW_PRIVATE_NETWORK false
  if value_needs_replacement "$(get_env EMBED_PROXY_PUBLIC_URL)"; then
    set_env EMBED_PROXY_PUBLIC_URL ""
  fi

  set_env LICENSE_BASE_URL "$OFFICIAL_LICENSE_BASE_URL"
  set_env LICENSE_KEY_ID "$OFFICIAL_LICENSE_KEY_ID"
  set_env LICENSE_CLIENT_KEY_FILE /run/secrets/servhub_license_client_key
  set_env LICENSE_CONFIG_LOCK_MODE signed
  set_env LICENSE_CONFIG_FILE /app/default-license-config.json
  set_env LICENSE_CONFIG_AUDIT_FILE /app/data/license-config-audit.log

  ensure_env_value DOCKER_LOG_MAX_SIZE 10m
  ensure_env_value DOCKER_LOG_MAX_FILES 3
  ok "生产配置已保存：${ENV_FILE}（权限 600）"
}

detect_memory_mode() {
  local memory_kb=0
  if [[ -r /proc/meminfo ]]; then
    memory_kb="$(awk '/^MemTotal:/ {print $2}' /proc/meminfo)"
  fi
  if [[ "$memory_kb" =~ ^[0-9]+$ ]] && (( memory_kb > 0 && memory_kb <= 2359296 )); then
    LOW_MEMORY=true
    warn "检测到内存不高于约 2.25GB，将自动启用低内存 Compose 配置"
  fi
}

deploy_servhub() {
  info "校验 Compose 并部署 ServHub"
  cd "$INSTALL_DIR"
  chmod +x deploy.sh setup-wizard.sh 2>/dev/null || true
  if [[ "$LOW_MEMORY" == true ]]; then
    ./deploy.sh --low-memory
  else
    ./deploy.sh
  fi
}

print_summary() {
  local app_url admin_username
  app_url="$(get_env APP_PUBLIC_URL)"
  admin_username="$(get_env ADMIN_USERNAME)"
  printf '\n============================================================\n'
  printf ' ServHub 安装/更新完成\n'
  printf '------------------------------------------------------------\n'
  printf ' 访问地址：%s\n' "$app_url"
  printf ' 管理员账号：%s\n' "$admin_username"
  if [[ -n "$GENERATED_ADMIN_PASSWORD" ]]; then
    printf ' 管理员初始密码：%s\n' "$GENERATED_ADMIN_PASSWORD"
    printf ' 请立即保存密码，首次登录后修改。\n'
  else
    printf ' 管理员密码：沿用服务器现有配置（不会在终端回显）\n'
  fi
  printf ' 配置文件：%s\n' "$ENV_FILE"
  printf ' 授权 Secret：%s\n' "$LICENSE_SECRET_FILE"
  printf '------------------------------------------------------------\n'
  printf ' 云安全组/宝塔防火墙请放行 TCP 8090；使用嵌入代理时再放行 8091。\n'
  printf ' 查看状态：cd %s && docker compose --env-file .env.production ps\n' "$INSTALL_DIR"
  printf ' 查看日志：docker logs servhub_backend --tail 100 -f\n'
  printf '============================================================\n'
}

main() {
  require_root
  install_base_packages
  install_docker_if_needed
  prepare_source
  prepare_license_secret
  prepare_environment
  detect_memory_mode
  deploy_servhub
  print_summary
}

main "$@"
