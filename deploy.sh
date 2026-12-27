#!/usr/bin/env bash
# ServHub 通用 Docker 部署脚本
#
# 设计目标：在宝塔、普通 Linux 或云服务器上使用同一套命令完成配置校验和部署。
# 脚本只会创建/更新 .env.production，不会删除 Docker 卷，也不会执行 down -v。
#
# 仓库已公开。克隆和更新使用不含凭据的 HTTPS URL
# 凭据提示或临时内存凭据缓存，禁止把 Token 写入 remote。

set -Eeuo pipefail

ORIGINAL_ARGS=("$@")

PROJECT_ROOT="$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$PROJECT_ROOT"

ENV_FILE="${ENV_FILE:-.env.production}"
PROJECT_NAME="${COMPOSE_PROJECT_NAME:-servhub}"
BUILD=true
SETUP_ONLY=false
GITEE_OWNER="${GITEE_OWNER:-xelloss-zhanggangan}"
GITEE_REPO="${GITEE_REPO:-servhub-cloud}"
CLONE_MODE=""
CLONE_TO_DIR=""
SKIP_DEPLOY=false
GENERATED_ADMIN_PASSWORD=""
OFFICIAL_LICENSE_BASE_URL='https://cdkf.work/auth'
OFFICIAL_LICENSE_KEY_ID='182b46ccd356f553'
OFFICIAL_LICENSE_CLIENT_KEY_SHA256='7db1140da79971e1660f1e957ae4efff23a8c35306425eae7e56c5cf2e7d61e3'
OFFICIAL_LICENSE_SECRET_FILE="$PROJECT_ROOT/.secrets/license-client-key"

usage() {
  cat <<'USAGE'
用法：
  【新服务器首次：先准备 Git 临时凭据缓存，再克隆 + 生成密钥 + 部署】
    ./deploy.sh --clone
    ./deploy.sh --clone --clone-to /opt/servhub

  【已进入项目目录（已 clone 过），仅部署】
    ./deploy.sh                         首次生成配置并部署
    ./deploy.sh --setup                 只生成 .env.production，不启动容器
    ./deploy.sh --no-build              使用现有镜像重启（更新代码通常不要用此选项）
    ./deploy.sh --env-file FILE         使用指定环境文件
    ./deploy.sh --project-name NAME     设置 Compose 项目名，适合同机多实例
    ./deploy.sh --help

首次运行会从 .env.example 创建 .env.production，并自动生成随机密钥。
官方授权服务器、Key ID 和 Client Key 由部署程序自动写入，安装人员无需配置。

仓库 URL 不包含凭据。若你使用私有镜像，认证请使用 Git 提示或临时内存缓存，
不要把令牌写进 git remote、~/.netrc 或明文凭据存储。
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

unset_env() {
  local key="$1"
  [[ -f "$ENV_FILE" ]] || return 0
  local tmp="${ENV_FILE}.tmp.$$"
  awk -v key="$key" '$0 !~ "^[[:space:]]*" key "=" { print }' "$ENV_FILE" > "$tmp"
  chmod 600 "$tmp"
  mv "$tmp" "$ENV_FILE"
}

random_hex() {
  openssl rand -hex 32
}

prompt_default() {
  local message="$1"
  local default_value="$2"
  local answer=""
  read -r -p "$message [$default_value]: " answer || true
  printf '%s' "${answer:-$default_value}"
}

prompt_required() {
  local message="$1"
  local answer=""
  while [[ -z "$answer" ]]; do
    read -r -p "$message: " answer || true
    [[ -n "$answer" ]] || echo "该项不能为空。" >&2
  done
  printf '%s' "$answer"
}

prompt_secret() {
  local message="$1"
  local answer=""
  read -r -s -p "$message（输入不会回显）: " answer || true
  printf '\n' >&2
  printf '%s' "$answer"
}

run_setup_wizard() {
  local generated_admin_password="$1"
  if [[ ! -t 0 || ! -t 1 ]]; then
    info "当前不是交互终端，已生成配置模板；请编辑 $ENV_FILE 后再次运行。"
    SETUP_ONLY=true
    return
  fi

  echo >&2
  echo "ServHub 首次安装设置向导" >&2
  echo "只需填写管理员和站点信息；官方授权服务已安全内置。" >&2
  echo >&2

  local http_port embed_port public_url admin_username admin_password admin_email
  http_port="$(prompt_default '主站端口' "$(get_env SERVHUB_HTTP_PORT)")"
  embed_port="$(prompt_default '嵌入代理端口' "$(get_env SERVHUB_EMBED_PROXY_PORT)")"
  public_url="$(prompt_default '主站访问地址（可填域名，直接 IP 访问可保持默认）' "http://localhost:${http_port}")"
  admin_username="$(prompt_default '管理员账号' "$(get_env ADMIN_USERNAME)")"
  admin_password="$(prompt_secret '管理员密码（留空将使用自动生成密码）')"
  admin_password="${admin_password:-$generated_admin_password}"
  admin_email="$(prompt_default '管理员邮箱' "$(get_env ADMIN_EMAIL)")"

  local embed_enabled embed_url
  embed_enabled="$(prompt_default '是否启用第三方嵌入代理？输入 y 启用' 'n')"
  if [[ "$embed_enabled" =~ ^[Yy]$ ]]; then
    embed_url="$(prompt_required '嵌入代理 HTTPS 地址，例如 https://embed.example.com')"
  else
    embed_url=""
  fi

  set_env SERVHUB_HTTP_PORT "$http_port"
  set_env SERVHUB_EMBED_PROXY_PORT "$embed_port"
  set_env APP_PUBLIC_URL "$public_url"
  set_env CORS_ORIGIN "$public_url"
  set_env ADMIN_USERNAME "$admin_username"
  set_env ADMIN_PASSWORD "$admin_password"
  set_env ADMIN_EMAIL "$admin_email"
  set_env EMBED_PROXY_PUBLIC_URL "$embed_url"
  GENERATED_ADMIN_PASSWORD="$admin_password"

  info "设置向导已完成。"
  info "管理员账号：$admin_username"
  info "管理员密码已写入 $ENV_FILE，本次部署摘要会显示一次"
}

prepare_official_license_secret() {
  [[ -f "$OFFICIAL_LICENSE_SECRET_FILE" ]] && return 0

  # 升级旧版实例：旧版本可能把 Client Key 留在 .env.production。
  # 只在本地迁移到 600 权限的 Secret 文件，后续立即从 env 删除。
  local legacy_client_key="${SERVHUB_LICENSE_CLIENT_KEY:-}"
  if [[ -z "$legacy_client_key" ]]; then
    legacy_client_key="$(get_env LICENSE_CLIENT_KEY)"
  fi
  case "$legacy_client_key" in
    ''|officially_managed|your_client_key_here|replace_with_license_client_key)
      legacy_client_key=""
      ;;
  esac

  if [[ -n "$legacy_client_key" ]]; then
    mkdir -p "$(dirname -- "$OFFICIAL_LICENSE_SECRET_FILE")"
    chmod 700 "$(dirname -- "$OFFICIAL_LICENSE_SECRET_FILE")"
    printf '%s\n' "$legacy_client_key" > "$OFFICIAL_LICENSE_SECRET_FILE"
    chmod 600 "$OFFICIAL_LICENSE_SECRET_FILE"
    info "已将旧版授权密钥迁移为 Docker Secret 文件（不会继续写入 env）"
  fi
}

apply_official_license_config() {
  prepare_official_license_secret
  [[ -f "$OFFICIAL_LICENSE_SECRET_FILE" ]] || die "缺少官方授权凭据包：$OFFICIAL_LICENSE_SECRET_FILE。请先放置供应商提供的 Secret 文件，或使用 SERVHUB_LICENSE_CLIENT_KEY 临时注入后重试"
  local actual_sha256
  # 后端读取 Secret 时会 trim 首尾空白；部署前使用同样的规范化规则计算指纹，
  # 避免 Secret 文件末尾换行导致安装向导、deploy.sh 与后端判断不一致。
  actual_sha256="$(tr -d '\r\n' < "$OFFICIAL_LICENSE_SECRET_FILE" | openssl dgst -sha256 -r | awk '{print $1}')"
  [[ "$actual_sha256" == "$OFFICIAL_LICENSE_CLIENT_KEY_SHA256" ]] || die "官方授权凭据包与当前签名配置不匹配"
  chmod 600 "$OFFICIAL_LICENSE_SECRET_FILE"
  set_env LICENSE_BASE_URL "$OFFICIAL_LICENSE_BASE_URL"
  set_env LICENSE_KEY_ID "$OFFICIAL_LICENSE_KEY_ID"
  unset_env LICENSE_CLIENT_KEY
  set_env LICENSE_CLIENT_KEY_FILE "/run/secrets/servhub_license_client_key"
  set_env LICENSE_CONFIG_LOCK_MODE "signed"
  set_env LICENSE_CONFIG_FILE "/app/default-license-config.json"
  set_env LICENSE_CONFIG_AUDIT_FILE "/app/data/license-config-audit.log"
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
  GENERATED_ADMIN_PASSWORD="$generated_admin_password"
  set_env POSTGRES_PASSWORD "$(random_hex)"
  set_env JWT_ACCESS_SECRET "$(random_hex)"
  set_env JWT_REFRESH_SECRET "$(random_hex)"
  set_env MAIL_CONFIG_SECRET "$(random_hex)"
  set_env TWO_FACTOR_SECRET "$(random_hex)"
  set_env CONFIG_ENCRYPTION_SECRET "$(random_hex)"
  set_env EMBED_PROXY_SECRET "$(random_hex)"
  set_env PASSWORD_EXPIRY_DAYS 90
  set_env ADMIN_PASSWORD "$generated_admin_password"

  run_setup_wizard "$generated_admin_password"
}


# ───────────────────────────── 数据盘自动识别 ─────────────────────────────
# 客户服务器常带独立数据盘（/www、/data、/mnt/xxx 等挂载点各不相同）。
# 安装时自动挑「剩余空间最大的独立磁盘」，在其下建 servhub-data 目录并写入
# DATA_ROOT，界面里就会出现「服务器数据目录」卡片，客户点选即可，无需人工配置。
DATA_DIR_MIN_FREE_GB="${SERVHUB_MIN_DATA_FREE_GB:-10}"

detect_best_data_mount() {
  local min_kb=$(( DATA_DIR_MIN_FREE_GB * 1024 * 1024 ))

  if command -v findmnt >/dev/null 2>&1; then
    findmnt -rno TARGET,FSTYPE,AVAIL 2>/dev/null | awk -v min="$min_kb" '
      $2 !~ /^(ext4|ext3|xfs|btrfs)$/ { next }
      $1 == "/" { next }
      $1 ~ /^\/(boot|dev|proc|sys|run|snap)/ { next }
      {
        avail = $3
        if (avail ~ /[A-Za-z]$/) {
          num = substr(avail, 1, length(avail) - 1) + 0
          unit = substr(avail, length(avail), 1)
          mult = (unit == "T") ? 1073741824 : (unit == "G") ? 1048576 : (unit == "M") ? 1024 : 1
          kb = num * mult
        } else {
          kb = avail + 0
        }
        if (kb >= min && kb > best) { best = kb; path = $1 }
      }
      END { if (path != "") print path }
    '
    return 0
  fi

  # 兜底：没有 findmnt 时用 df -Pk（块大小 1K，第 4 列为可用块）
  df -Pk 2>/dev/null | awk -v min="$min_kb" '
    NR == 1 { next }
    $1 == "/" { next }
    $6 ~ /^\/(boot|dev|proc|sys|run|snap)/ { next }
    $4 >= min && $4 > best { best = $4; path = $6 }
    END { if (path != "") print path }
  '
}

prepare_data_dir() {
  local current mount target free
  current="$(get_env DATA_ROOT)"

  if [[ -n "$current" ]]; then
    info "数据目录已配置：$current"
    return
  fi

  mount="$(detect_best_data_mount)"
  if [[ -z "$mount" ]]; then
    info "未发现剩余空间 ${DATA_DIR_MIN_FREE_GB}G 以上的独立数据盘，文件将使用系统盘默认目录"
    return
  fi

  target="${mount%/}/servhub-data"
  if ! mkdir -p "$target" 2>/dev/null; then
    info "无法创建数据目录 $target（权限不足），跳过自动配置"
    return
  fi
  chmod 755 "$target" 2>/dev/null || true
  free="$(df -h "$target" 2>/dev/null | awk 'NR==2 { print $4 }')"
  set_env DATA_ROOT "$target"
  info "已自动选择数据盘：$target（剩余 ${free:-未知}）"
}

validate_env() {
  local key value
  # 旧版 .env 升级兼容：补齐新增安全密钥（已有配置一律不覆盖）
  if [[ -z "$(get_env TWO_FACTOR_SECRET)" ]]; then
    local legacy_tf
    legacy_tf="$(get_env JWT_ACCESS_SECRET)"
    set_env TWO_FACTOR_SECRET "${legacy_tf:-$(random_hex)}"
    warn "检测到旧版 .env 缺少 TWO_FACTOR_SECRET，已沿用 JWT 密钥派生的兼容值以保留既有两步验证绑定"
  fi
  if [[ -z "$(get_env CONFIG_ENCRYPTION_SECRET)" ]]; then
    local legacy_ce
    legacy_ce="$(get_env MAIL_CONFIG_SECRET)"
    set_env CONFIG_ENCRYPTION_SECRET "${legacy_ce:-$(random_hex)}"
  fi
  if [[ -z "$(get_env PASSWORD_EXPIRY_DAYS)" ]]; then
    set_env PASSWORD_EXPIRY_DAYS 90
  fi
  local required=(
    POSTGRES_DB POSTGRES_USER POSTGRES_PASSWORD
    JWT_ACCESS_SECRET JWT_REFRESH_SECRET
    ADMIN_USERNAME ADMIN_PASSWORD ADMIN_EMAIL
    MAIL_CONFIG_SECRET TWO_FACTOR_SECRET CONFIG_ENCRYPTION_SECRET EMBED_PROXY_SECRET
    LICENSE_KEY_ID LICENSE_CLIENT_KEY_FILE LICENSE_BASE_URL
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

print_summary() {
  local app_url admin_username
  app_url="$(get_env APP_PUBLIC_URL)"
  admin_username="$(get_env ADMIN_USERNAME)"
  local http_port="${SERVHUB_HTTP_PORT:-$(get_env SERVHUB_HTTP_PORT)}"
  local embed_port="${SERVHUB_EMBED_PROXY_PORT:-$(get_env SERVHUB_EMBED_PROXY_PORT)}"
  echo ""
  echo "============================================================"
  echo " ServHub 部署完成"
  echo "------------------------------------------------------------"
  echo " 访问地址：${app_url}"
  echo " 管理员账号：${admin_username}"
  if [[ -n "$GENERATED_ADMIN_PASSWORD" ]]; then
    echo " 管理员初始密码：${GENERATED_ADMIN_PASSWORD}"
    echo " ⚠️  本次首次安装新生成，仅显示这一次；请立即保存并尽快修改。"
  else
    echo " 管理员密码：沿用现有配置（为安全起见不在更新日志中显示）"
  fi
  echo " 配置文件：${ENV_FILE}"
  echo "------------------------------------------------------------"
  echo " 宝塔面板/云安全组请放行以下 TCP 端口："
  echo "   · 主站：${http_port:-8090}"
  echo "   · 嵌入代理：${embed_port:-8091}（未使用可忽略）"
  echo " 查看状态：cd ${PROJECT_ROOT} && docker compose --env-file ${ENV_FILE} ps"
  echo " 查看日志：docker logs ${PROJECT_NAME:-servhub}_backend --tail 100 -f"
  echo "============================================================"
  echo ""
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
  else
    # 默认总是重建前端镜像，避免 vite 与 docker layer 缓存导致前端代码未更新
    info "清理前端构建缓存（避免 vite/node_modules/.vite 导致代码未更新）..."
    local frontend_dir="${PROJECT_ROOT}/packages/frontend"
    if [[ -d "$frontend_dir" ]]; then
      rm -rf "$frontend_dir/node_modules/.vite" "$frontend_dir/dist"
    fi
    info "重建前端镜像..."
    "${COMPOSE_ARGS[@]}" build --no-cache frontend || warn "前端镜像重建失败，将回退到 --build 方式"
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


ensure_git_remote_anonymous() {
  command -v git >/dev/null 2>&1 || return 0
  [[ -d .git ]] || return 0
  local expected_url="https://gitee.com/${GITEE_OWNER}/${GITEE_REPO}.git"
  local current_url
  current_url="$(git remote get-url origin 2>/dev/null || true)"
  if [[ -z "$current_url" ]]; then
    git remote add origin "$expected_url" >/dev/null 2>&1 || true
    return 0
  fi
  if [[ "$current_url" == "$expected_url" ]]; then
    return 0
  fi
  git remote set-url origin "$expected_url" >/dev/null 2>&1 || true
}

do_clone_and_exec() {
  local target_dir="${1:-/opt/servhub}"
  command -v git >/dev/null 2>&1 || die "--clone 需要 git，先执行:  apt-get install -y git 或  yum install -y git"

  local clone_url="https://gitee.com/${GITEE_OWNER}/${GITEE_REPO}.git"

  # 目录不存在就直接克隆
  if [[ ! -d "$target_dir" ]]; then
    local parent
    parent="$(dirname -- "$target_dir")"
    mkdir -p "$parent"
    info "从 Gitee 克隆源码到 $target_dir（公开仓库，无需凭据）..."
    git clone --depth 20 "$clone_url" "$target_dir" \
      || die "git clone 失败，请检查服务器网络（错误码 $?）"
  # 目录存在且是 git 仓库 -> 切换为匿名 remote 后安全快进更新
  elif [[ -d "${target_dir}/.git" ]]; then
    info "目录已存在且是 Git 仓库，更新 remote 并拉取最新代码..."
    (
      cd "$target_dir"
      git remote set-url origin "$clone_url" >/dev/null 2>&1 || true
      git fetch --depth 20 origin main || die "git fetch 失败"
      git -c advice.detachedHead=false checkout main
      git merge --ff-only origin/main || die "本地代码有改动，无法安全快进更新；未覆盖任何文件"
    )
  else
    die "目录 $target_dir 已存在但不是 Git 仓库；请手动删除后重试，或改用 --clone-to <其他目录>"
  fi

  info "代码已就绪：$target_dir"
  export GITEE_OWNER GITEE_REPO
  # 不再执行后续当前目录的流程，切换到新目录重新执行 deploy.sh（去掉 clone 参数）
  local shift_vars=()
  local skip_next=0
  for arg in "$@"; do
    if [[ "$skip_next" == "1" ]]; then
      skip_next=0
      continue
    fi
    case "$arg" in
      --clone) ;;
      --clone-with-token|--clone-to|--gitee-token) skip_next=1 ;;
      *) shift_vars+=("$arg") ;;
    esac
  done
  exec bash "${target_dir}/deploy.sh" "${shift_vars[@]}"
}


while [[ $# -gt 0 ]]; do
  case "$1" in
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
    --clone-with-token)
      [[ $# -ge 2 ]] || die "--clone-with-token 需要令牌"
      info "--clone-with-token 已弃用：传入的令牌不会保存或使用，请改用 Git 凭据提示或内存缓存"
      CLONE_MODE="clone"
      shift 2
      ;;
    --clone)
      CLONE_MODE="clone"
      shift
      ;;
    --clone-to)
      [[ $# -ge 2 ]] || die "--clone-to 需要目录路径"
      CLONE_TO_DIR="$2"
      shift 2
      ;;
    --gitee-token)
      [[ $# -ge 2 ]] || die "--gitee-token 需要令牌"
      info "--gitee-token 已弃用：传入的令牌不会保存或使用"
      shift 2
      ;;
    --help|-h) usage; exit 0 ;;
    *) die "未知参数：$1（使用 --help 查看帮助）" ;;
  esac
done

# ---- CLONE 模式：先拉代码再跳到新目录里执行 deploy，剩余逻辑不再执行 ----
if [[ "$CLONE_MODE" == "clone" ]]; then
  do_clone_and_exec "${CLONE_TO_DIR:-/opt/servhub}" "${ORIGINAL_ARGS[@]}"
  # 正常情况下 do_clone_and_exec 里已经 exec 不会到这里；防止意外
  exit 0
fi

# ---- 任何模式下：确保 remote 使用不含凭据的公开 HTTPS 地址 ----
ensure_git_remote_anonymous

create_env_if_missing
apply_official_license_config
prepare_data_dir
if [[ "$SETUP_ONLY" == true ]]; then
  print_summary
  exit 0
fi
check_tools
validate_env
preflight
start_services
wait_for_health
print_summary
