#!/usr/bin/env bash
# ServHub 通用 Docker 部署脚本
#
# 设计目标：在宝塔、普通 Linux 或云服务器上使用同一套命令完成配置校验和部署。
# 脚本只会创建/更新 .env.production，不会删除 Docker 卷，也不会执行 down -v。

set -Eeuo pipefail

PROJECT_ROOT="$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$PROJECT_ROOT"

ENV_FILE="${ENV_FILE:-.env.production}"
PROJECT_NAME="${COMPOSE_PROJECT_NAME:-servhub}"
LOW_MEMORY=false
BUILD=true
SETUP_ONLY=false

usage() {
  cat <<'USAGE'
用法：
  ./deploy.sh                         首次生成配置并部署
  ./deploy.sh --low-memory            1GB-2GB 内存主机部署
  ./deploy.sh --setup                 只生成 .env.production，不启动容器
  ./deploy.sh --no-build               使用现有镜像重启（更新代码通常不要用此选项）
  ./deploy.sh --env-file FILE         使用指定环境文件
  ./deploy.sh --project-name NAME     设置 Compose 项目名，适合同机多实例
  ./deploy.sh --help

首次运行会从 .env.example 创建 .env.production，并自动生成随机密钥。
请在再次运行前填写 LICENSE_KEY_ID 和 LICENSE_CLIENT_KEY。
USAGE
}

die() {
  echo "错误：$*" >&2
  exit 1
}

info() {
  echo "[ServHub] $*"
}

get_env() {
  local key="$1"
  if [[ ! -f "$ENV_FILE" ]]; then
    return 0
  fi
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
    END {
      if (!updated) print key "=" value
    }
  ' "$ENV_FILE" > "$tmp"
  chmod 600 "$tmp"
  mv "$tmp" "$ENV_FILE"
}

random_hex() {
  openssl rand -hex 32
}

create_env_if_missing() {
  if [[ -f "$ENV_FILE" ]]; then
    chmod 600 "$ENV_FILE"
    return
  fi

  [[ -f .env.example ]] || die "找不到 .env.example"
  command -v openssl >/dev/null 2>&1 || die "首次生成密钥需要 openssl"

  cp .env.example "$ENV_FILE"
  chmod 600 "$ENV_FILE"

  local generated_admin_password
  generated_admin_password="$(openssl rand -hex 12)"
  set_env POSTGRES_PASSWORD "$(random_hex)"
  set_env JWT_ACCESS_SECRET "$(random_hex)"
  set_env JWT_REFRESH_SECRET "$(random_hex)"
  set_env MAIL_CONFIG_SECRET "$(random_hex)"
  set_env EMBED_PROXY_SECRET "$(random_hex)"
  set_env ADMIN_PASSWORD "$generated_admin_password"

  info "已创建 $ENV_FILE 并生成随机密钥。"
  info "本次自动生成的管理员密码：$generated_admin_password"
  info "请先编辑 $ENV_FILE 填写授权系统密钥和实际域名，再重新运行本脚本。"
  SETUP_ONLY=true
}

validate_env() {
  local key value
  local required=(
    POSTGRES_DB POSTGRES_USER POSTGRES_PASSWORD
    JWT_ACCESS_SECRET JWT_REFRESH_SECRET
    ADMIN_USERNAME ADMIN_PASSWORD ADMIN_EMAIL
    MAIL_CONFIG_SECRET EMBED_PROXY_SECRET
    LICENSE_KEY_ID LICENSE_CLIENT_KEY LICENSE_BASE_URL
  )

  for key in "${required[@]}"; do
    value="$(get_env "$key")"
    [[ -n "$value" ]] || die "$ENV_FILE 缺少 $key"
    case "$value" in
      replace_with_*|your_*|change_me*|*_here|*example.com*)
        die "$ENV_FILE 中的 $key 仍是示例值，请替换后再部署"
        ;;
    esac
  done

  local base_url
  base_url="$(get_env LICENSE_BASE_URL)"
  case "$base_url" in
    http://*|https://*) ;;
    *) die "LICENSE_BASE_URL 必须以 http:// 或 https:// 开头" ;;
  esac

  local http_port embed_port
  http_port="$(get_env SERVHUB_HTTP_PORT)"
  embed_port="$(get_env SERVHUB_EMBED_PROXY_PORT)"
  [[ -z "$http_port" || "$http_port" =~ ^[0-9]+$ ]] || die "SERVHUB_HTTP_PORT 必须是数字"
  [[ -z "$embed_port" || "$embed_port" =~ ^[0-9]+$ ]] || die "SERVHUB_EMBED_PROXY_PORT 必须是数字"

  if [[ "$(get_env EMBED_PROXY_PUBLIC_URL)" == *example.com* ]]; then
    info "警告：EMBED_PROXY_PUBLIC_URL 仍是示例域名，第三方嵌入功能不会可用；不用该功能时可留空。"
  fi
}

check_tools() {
  command -v docker >/dev/null 2>&1 || die "未找到 Docker，请先在宝塔软件商店安装 Docker"
  docker compose version >/dev/null 2>&1 || die "未找到 Docker Compose，请安装 Docker Compose 插件"
}

compose_args() {
  local prefix
  prefix="${SERVHUB_CONTAINER_PREFIX:-$(get_env SERVHUB_CONTAINER_PREFIX)}"
  export SERVHUB_CONTAINER_PREFIX="${prefix:-$PROJECT_NAME}"
  COMPOSE_ARGS=(
    docker compose
    --project-name "$PROJECT_NAME"
    --env-file "$ENV_FILE"
    -f docker-compose.yml
  )
  if [[ "$LOW_MEMORY" == true ]]; then
    COMPOSE_ARGS+=( -f docker-compose.low-memory.yml )
  fi
}

preflight() {
  compose_args
  info "校验 Compose 配置..."
  "${COMPOSE_ARGS[@]}" config --quiet
}

start_services() {
  compose_args
  local up_args=(up -d)
  if [[ "$BUILD" == true ]]; then
    up_args+=(--build)
  fi
  info "启动 ServHub 容器..."
  "${COMPOSE_ARGS[@]}" "${up_args[@]}"
  "${COMPOSE_ARGS[@]}" ps
}

wait_for_health() {
  command -v curl >/dev/null 2>&1 || return 0
  local port
  port="$(get_env SERVHUB_HTTP_PORT)"
  port="${port:-8090}"
  info "等待 API 健康检查（最多 120 秒）..."
  local i
  for i in $(seq 1 60); do
    if curl -fsS "http://127.0.0.1:${port}/api/health" >/dev/null 2>&1; then
      info "部署完成：http://127.0.0.1:${port}"
      return 0
    fi
    sleep 2
  done
  info "容器已启动，但健康检查尚未通过；请执行以下命令查看日志："
  echo "  docker compose --project-name $PROJECT_NAME --env-file $ENV_FILE logs --tail=100 backend"
  return 0
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --low-memory) LOW_MEMORY=true; shift ;;
    --setup) SETUP_ONLY=true; shift ;;
    --no-build) BUILD=false; shift ;;
    --env-file)
      [[ $# -ge 2 ]] || die "--env-file 需要路径"
      ENV_FILE="$2"
      shift 2
      ;;
    --project-name)
      [[ $# -ge 2 ]] || die "--project-name 需要名称"
      PROJECT_NAME="$2"
      shift 2
      ;;
    --help|-h) usage; exit 0 ;;
    *) die "未知参数：$1（使用 --help 查看帮助）" ;;
  esac
done

create_env_if_missing
[[ "$SETUP_ONLY" == true ]] && exit 0
check_tools
validate_env
preflight
start_services
wait_for_health
