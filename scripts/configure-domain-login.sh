#!/usr/bin/env bash
# ServHub 域登录（AD / LDAP）配置脚本
#
# 用途：给「已经部署好」的服务器写入 / 修改域登录配置（DOMAIN_* 变量），
# 可选重启后端让配置立即生效。新服务器安装时也可以直接在安装向导里填写。
#
# 示例：
#   ./scripts/configure-domain-login.sh \
#     --host dc01.corp.example.com --security starttls \
#     --base-dn "dc=corp,dc=example,dc=com" \
#     --bind-dn "cn=svc_servhub,ou=Services,dc=corp,dc=example,dc=com" \
#     --domain CORP --auto-provision --restart
#
#   DOMAIN_LDAP_BIND_PASSWORD='***' ./scripts/configure-domain-login.sh --bind-password-from-env ...
#
# 绑定密码也可以用环境变量 DOMAIN_LDAP_BIND_PASSWORD 传入（避免写进 shell 历史）。
# 本地部署（local-deploy）请加 --env-file .env；Docker 部署默认使用 .env.production。

set -Eeuo pipefail

ROOT="$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$ROOT/.env.production"

PROVIDER=""
BUILTIN_MODE=0
HOST=""
PORT=""
SECURITY=""
BASE_DN=""
BIND_DN=""
BIND_PASSWORD="${DOMAIN_LDAP_BIND_PASSWORD:-}"
BIND_PASSWORD_SET=0
[ -n "${DOMAIN_LDAP_BIND_PASSWORD:-}" ] && BIND_PASSWORD_SET=1
FILTER=""
USER_ATTR=""
NAME_ATTR=""
MAIL_ATTR=""
DOMAIN=""
AUTO_PROVISION=""
ALLOW_LOCAL=""
TLS_INSECURE=""
TIMEOUT=""
DISABLE=0
RESTART=0
DRY_RUN=0

usage() {
  cat <<'USAGE'
用法：./scripts/configure-domain-login.sh [选项]

  --env-file FILE          环境文件（Docker 部署默认 .env.production；本地部署传 .env）
  --provider MODE          目录来源：external（默认，客户自有 AD/LDAP 域控制器）| builtin（随包内置 OpenLDAP）
                           使用 builtin 时无需 --host/--bind-password，自动生成随机绑定密码并写入 builtin-ldap profile
  --host HOST              域控制器地址（external 必填，如 dc01.corp.example.com）
  --port PORT              端口；留空由后端按连接方式取 389 / 636
  --security MODE          none（默认）| starttls | ldaps
  --base-dn DN             目录根（必填，如 dc=corp,dc=example,dc=com）
  --bind-dn DN             检索账号 DN；留空为匿名检索
  --bind-password PASS     检索账号密码；留空沿用环境文件里已保存的密码
                           （也可用环境变量 DOMAIN_LDAP_BIND_PASSWORD 传入）
  --filter FILTER          用户过滤器（默认 (sAMAccountName={{username}})）
  --user-attr ATTR         账号属性（默认 sAMAccountName）
  --name-attr ATTR         显示名属性（默认 displayName）
  --mail-attr ATTR         邮箱属性（默认 mail）
  --domain DOMAIN          默认登录域（如 CORP）
  --auto-provision         域账号首次登录自动创建本地账号（默认关闭）
  --no-auto-provision      关闭自动创建
  --allow-local            保留本地账号密码登录（默认开启）
  --no-allow-local         关闭本地账号密码登录，仅允许域登录
  --tls-insecure           信任域控制器的自签 / 过期证书（仅内网使用）
  --no-tls-insecure        校验证书（默认）
  --timeout MS             连接超时毫秒（默认 8000）
  --disable                关闭域登录（保留已有域控参数，只把开关置为 false）
  --restart                写入后重启后端（Docker：docker compose up -d backend；
                           本地部署 .env：local-deploy/stop.sh + start.sh）
  --dry-run                只显示将写入的配置（隐藏密码），不修改文件
  -h, --help               显示帮助

常用：启用并重启
  ./scripts/configure-domain-login.sh --host dc01.corp --base-dn dc=corp,dc=example,dc=com \
      --bind-dn "cn=svc,ou=Services,dc=corp,dc=example,dc=com" --bind-password '***' \
      --security ldaps --domain CORP --auto-provision --restart
关闭：
  ./scripts/configure-domain-login.sh --disable --restart
USAGE
}

die() { echo "错误：$*" >&2; exit 1; }
info() { echo "[ServHub] $*"; }
warn() { echo "[ServHub][警告] $*" >&2; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --env-file) ENV_FILE="${2:-}"; shift 2 ;;
    --provider) PROVIDER="${2:-}"; shift 2 ;;
    --host) HOST="${2:-}"; shift 2 ;;
    --port) PORT="${2:-}"; shift 2 ;;
    --security) SECURITY="${2:-}"; shift 2 ;;
    --base-dn) BASE_DN="${2:-}"; shift 2 ;;
    --bind-dn) BIND_DN="${2:-}"; shift 2 ;;
    --bind-password) BIND_PASSWORD="${2:-}"; BIND_PASSWORD_SET=1; shift 2 ;;
    --filter) FILTER="${2:-}"; shift 2 ;;
    --user-attr) USER_ATTR="${2:-}"; shift 2 ;;
    --name-attr) NAME_ATTR="${2:-}"; shift 2 ;;
    --mail-attr) MAIL_ATTR="${2:-}"; shift 2 ;;
    --domain) DOMAIN="${2:-}"; shift 2 ;;
    --auto-provision) AUTO_PROVISION=true; shift ;;
    --no-auto-provision) AUTO_PROVISION=false; shift ;;
    --allow-local) ALLOW_LOCAL=true; shift ;;
    --no-allow-local) ALLOW_LOCAL=false; shift ;;
    --tls-insecure) TLS_INSECURE=true; shift ;;
    --no-tls-insecure) TLS_INSECURE=false; shift ;;
    --timeout) TIMEOUT="${2:-}"; shift 2 ;;
    --disable) DISABLE=1; shift ;;
    --restart) RESTART=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "未知参数：$1（--help 查看用法）" ;;
  esac
done

[[ -f "$ENV_FILE" ]] || die "环境文件不存在：${ENV_FILE}（Docker 部署先执行 ./deploy.sh --setup；本地部署确认 .env 已存在）"
ENV_FILE="$(CDPATH= cd -- "$(dirname -- "$ENV_FILE")" && pwd)/$(basename -- "$ENV_FILE")"

get_env() {
  local key="$1"
  KEY="$key" awk '
    BEGIN { key = ENVIRON["KEY"] }
    $0 ~ "^[[:space:]]*" key "=" {
      line = $0
      sub("^[[:space:]]*" key "=", "", line)
      gsub(/^[[:space:]]+|[[:space:]]+$/, "", line)
      # 带引号的值原样取出（密码里的 # 不当注释）；未加引号才去掉行尾注释
      if (line ~ /^\047.*\047$/) {
        line = substr(line, 2, length(line) - 2)
      } else if (line ~ /^".*"$/) {
        line = substr(line, 2, length(line) - 2)
      } else {
        sub(/[[:space:]]*#.*$/, "", line)
      }
      print line
      exit
    }
  ' "$ENV_FILE"
}

set_env() {
  local key="$1" value="$2"
  local tmp="${ENV_FILE}.tmp.$$"
  KEY="$key" VAL="$value" awk '
    BEGIN { key = ENVIRON["KEY"]; val = ENVIRON["VAL"]; updated = 0 }
    $0 ~ "^[[:space:]]*" key "=" { print key "=" val; updated = 1; next }
    { print }
    END { if (!updated) print key "=" val }
  ' "$ENV_FILE" > "$tmp"
  chmod 600 "$tmp"
  mv "$tmp" "$ENV_FILE"
}

# 密码含 $ / 空格 / # 时用单引号包住，避免 compose --env-file / shell source 误解析
quote_secret() {
  local value="$1"
  [[ -z "$value" ]] && { printf ''; return; }
  if [[ "$value" == *'$'* || "$value" == *' '* || "$value" == *'#'* ]]; then
    [[ "$value" == *"'"* ]] && warn "检索密码同时包含单引号和 \$ / 空格 / #，请确认环境文件中的引号处理"
    printf "'%s'" "$(printf '%s' "$value" | sed "s/'/'\\\\''/g")"
    return
  fi
  printf '%s' "$value"
}

no_newline() {
  local name="$1" value="$2"
  [[ "$value" == *$'\n'* || "$value" == *$'\r'* ]] && die "$name 不能包含换行"
  return 0
}

EXISTING_PASSWORD="$(get_env DOMAIN_LDAP_BIND_PASSWORD)"
PASSWORD_FOR_SUMMARY="$EXISTING_PASSWORD"

if [[ "$DISABLE" -eq 1 ]]; then
  info "关闭域登录（保留已有域控参数）"
  if [[ "$DRY_RUN" -eq 1 ]]; then
    echo "DOMAIN_LOGIN_ENABLED=false"
    exit 0
  fi
  set_env DOMAIN_LOGIN_ENABLED false
elif [[ "${PROVIDER:-external}" == "builtin" ]]; then
  BUILTIN_MODE=1
  BASE_DN="${BASE_DN:-$(get_env DOMAIN_BUILTIN_BASE_DN)}"
  BASE_DN="${BASE_DN:-dc=servhub,dc=local}"
  if [[ -z "$BIND_DN" ]]; then BIND_DN="$(get_env DOMAIN_BUILTIN_BIND_DN)"; fi
  if [[ -z "$BIND_DN" ]]; then BIND_DN="cn=servhub,${BASE_DN}"; fi
  EXISTING_BUILTIN_PW="$(get_env DOMAIN_BUILTIN_BIND_PASSWORD)"
  BUILTIN_PW="${EXISTING_BUILTIN_PW:-$(openssl rand -hex 24)}"
  USERS_OU="$(get_env DOMAIN_BUILTIN_USERS_OU)"; USERS_OU="${USERS_OU:-ou=users}"
  if [[ -z "$DOMAIN" ]]; then DOMAIN="$(get_env DOMAIN_LOGIN_DOMAIN)"; fi
  if [[ -z "$AUTO_PROVISION" ]]; then AUTO_PROVISION="$(get_env DOMAIN_LOGIN_AUTO_PROVISION)"; fi
  AUTO_PROVISION="${AUTO_PROVISION:-false}"
  if [[ -z "$ALLOW_LOCAL" ]]; then ALLOW_LOCAL="$(get_env DOMAIN_LOGIN_ALLOW_LOCAL)"; fi
  ALLOW_LOCAL="${ALLOW_LOCAL:-true}"
  TIMEOUT="${TIMEOUT:-$(get_env DOMAIN_LDAP_TIMEOUT_MS)}"; TIMEOUT="${TIMEOUT:-8000}"
  if [[ -n "$TIMEOUT" ]]; then
    [[ "$TIMEOUT" =~ ^[0-9]+$ ]] && (( TIMEOUT >= 1000 && TIMEOUT <= 60000 )) || die "--timeout 应为 1000-60000 的毫秒数"
  fi
  no_newline "Base DN" "$BASE_DN"
  no_newline "绑定账号 DN" "$BIND_DN"
  no_newline "默认登录域" "$DOMAIN"
  if [[ "$DRY_RUN" -eq 1 ]]; then
    cat <<EOF
将写入 ${ENV_FILE}（内置 OpenLDAP 目录服务）：
DOMAIN_LOGIN_ENABLED=true
DOMAIN_LOGIN_PROVIDER=builtin
DOMAIN_LDAP_USER_FILTER=(uid={{username}})
DOMAIN_LDAP_ATTR_USERNAME=uid
DOMAIN_LDAP_ATTR_DISPLAY_NAME=cn
DOMAIN_LDAP_ATTR_EMAIL=mail
DOMAIN_LOGIN_DOMAIN=$DOMAIN
DOMAIN_LOGIN_AUTO_PROVISION=$AUTO_PROVISION
DOMAIN_LOGIN_ALLOW_LOCAL=$ALLOW_LOCAL
DOMAIN_LDAP_TIMEOUT_MS=$TIMEOUT
DOMAIN_BUILTIN_BASE_DN=$BASE_DN
DOMAIN_BUILTIN_BIND_DN=$BIND_DN
DOMAIN_BUILTIN_BIND_PASSWORD=$([ -n "$EXISTING_BUILTIN_PW" ] && echo '（沿用已有密码）' || echo '（将生成随机密码）')
DOMAIN_BUILTIN_USERS_OU=$USERS_OU
COMPOSE_PROFILES=builtin-ldap
EOF
    exit 0
  fi
  set_env DOMAIN_LOGIN_ENABLED true
  set_env DOMAIN_LOGIN_PROVIDER builtin
  set_env DOMAIN_LDAP_USER_FILTER "(uid={{username}})"
  set_env DOMAIN_LDAP_ATTR_USERNAME uid
  set_env DOMAIN_LDAP_ATTR_DISPLAY_NAME cn
  set_env DOMAIN_LDAP_ATTR_EMAIL mail
  set_env DOMAIN_LOGIN_DOMAIN "$DOMAIN"
  set_env DOMAIN_LOGIN_AUTO_PROVISION "$AUTO_PROVISION"
  set_env DOMAIN_LOGIN_ALLOW_LOCAL "$ALLOW_LOCAL"
  set_env DOMAIN_LDAP_TIMEOUT_MS "$TIMEOUT"
  set_env DOMAIN_BUILTIN_BASE_DN "$BASE_DN"
  set_env DOMAIN_BUILTIN_BIND_DN "$BIND_DN"
  set_env DOMAIN_BUILTIN_BIND_PASSWORD "$(quote_secret "$BUILTIN_PW")"
  set_env DOMAIN_BUILTIN_USERS_OU "$USERS_OU"
  set_env COMPOSE_PROFILES builtin-ldap
else
  case "${PROVIDER:-external}" in
    external|"") ;;
    *) die "--provider 仅支持 external / builtin" ;;
  esac
  [[ -n "$HOST" ]] || die "缺少 --host（域控制器地址）；仅关闭域登录请用 --disable；内置目录请用 --provider builtin"
  [[ -n "$BASE_DN" ]] || die "缺少 --base-dn（如 dc=corp,dc=example,dc=com）"
  [[ -n "$BASE_DN" ]] || die "缺少 --base-dn（如 dc=corp,dc=example,dc=com）"
  SECURITY="${SECURITY:-none}"
  case "$SECURITY" in none|starttls|ldaps) ;; *) die "--security 仅支持 none / starttls / ldaps" ;; esac
  if [[ -n "$PORT" ]]; then
    [[ "$PORT" =~ ^[0-9]+$ ]] && (( PORT >= 1 && PORT <= 65535 )) || die "--port 应为 1-65535 的数字"
  fi
  if [[ -n "$TIMEOUT" ]]; then
    [[ "$TIMEOUT" =~ ^[0-9]+$ ]] && (( TIMEOUT >= 1000 && TIMEOUT <= 60000 )) || die "--timeout 应为 1000-60000 的毫秒数"
  fi
  no_newline "域控制器地址" "$HOST"
  no_newline "Base DN" "$BASE_DN"
  no_newline "检索账号 DN" "$BIND_DN"
  no_newline "用户过滤器" "$FILTER"
  no_newline "默认登录域" "$DOMAIN"

  # 检索密码：显式传入优先；未传时沿用环境文件里已有密码
  if [[ "$BIND_PASSWORD_SET" -eq 0 && -n "$EXISTING_PASSWORD" ]]; then
    BIND_PASSWORD="$EXISTING_PASSWORD"
  fi
  if [[ -n "$BIND_DN" && -z "$BIND_PASSWORD" ]]; then
    die "填写了 --bind-dn 时必须提供 --bind-password（或先在环境文件中保存过密码）；匿名检索请把 --bind-dn 留空"
  fi
  no_newline "检索密码" "$BIND_PASSWORD"

  FILTER="${FILTER:-$(get_env DOMAIN_LDAP_USER_FILTER)}"
  FILTER="${FILTER:-"(sAMAccountName={{username}})"}"
  USER_ATTR="${USER_ATTR:-$(get_env DOMAIN_LDAP_ATTR_USERNAME)}"; USER_ATTR="${USER_ATTR:-sAMAccountName}"
  NAME_ATTR="${NAME_ATTR:-$(get_env DOMAIN_LDAP_ATTR_DISPLAY_NAME)}"; NAME_ATTR="${NAME_ATTR:-displayName}"
  MAIL_ATTR="${MAIL_ATTR:-$(get_env DOMAIN_LDAP_ATTR_EMAIL)}"; MAIL_ATTR="${MAIL_ATTR:-mail}"
  if [[ -z "$DOMAIN" ]]; then DOMAIN="$(get_env DOMAIN_LOGIN_DOMAIN)"; fi
  if [[ -z "$AUTO_PROVISION" ]]; then AUTO_PROVISION="$(get_env DOMAIN_LOGIN_AUTO_PROVISION)"; fi
  AUTO_PROVISION="${AUTO_PROVISION:-false}"
  if [[ -z "$ALLOW_LOCAL" ]]; then ALLOW_LOCAL="$(get_env DOMAIN_LOGIN_ALLOW_LOCAL)"; fi
  ALLOW_LOCAL="${ALLOW_LOCAL:-true}"
  if [[ -z "$TLS_INSECURE" ]]; then TLS_INSECURE="$(get_env DOMAIN_LDAP_TLS_INSECURE)"; fi
  TLS_INSECURE="${TLS_INSECURE:-false}"
  TIMEOUT="${TIMEOUT:-$(get_env DOMAIN_LDAP_TIMEOUT_MS)}"; TIMEOUT="${TIMEOUT:-8000}"
  PASSWORD_FOR_SUMMARY="$BIND_PASSWORD"

  if [[ "$DRY_RUN" -eq 1 ]]; then
    cat <<EOF
将写入 ${ENV_FILE}：
DOMAIN_LOGIN_ENABLED=true
DOMAIN_LDAP_HOST=$HOST
DOMAIN_LDAP_PORT=$PORT
DOMAIN_LDAP_SECURITY=$SECURITY
DOMAIN_LDAP_BASE_DN=$BASE_DN
DOMAIN_LDAP_BIND_DN=$BIND_DN
DOMAIN_LDAP_BIND_PASSWORD=$([ -n "$BIND_PASSWORD" ] && echo '******' || echo '')
DOMAIN_LDAP_USER_FILTER=$FILTER
DOMAIN_LDAP_ATTR_USERNAME=$USER_ATTR
DOMAIN_LDAP_ATTR_DISPLAY_NAME=$NAME_ATTR
DOMAIN_LDAP_ATTR_EMAIL=$MAIL_ATTR
DOMAIN_LOGIN_DOMAIN=$DOMAIN
DOMAIN_LOGIN_AUTO_PROVISION=$AUTO_PROVISION
DOMAIN_LOGIN_ALLOW_LOCAL=$ALLOW_LOCAL
DOMAIN_LDAP_TLS_INSECURE=$TLS_INSECURE
DOMAIN_LDAP_TIMEOUT_MS=$TIMEOUT
EOF
    exit 0
  fi

  set_env DOMAIN_LOGIN_ENABLED true
  set_env DOMAIN_LOGIN_PROVIDER external
  if [[ "$(get_env COMPOSE_PROFILES)" == "builtin-ldap" ]]; then set_env COMPOSE_PROFILES ""; fi
  set_env DOMAIN_LDAP_HOST "$HOST"
  set_env DOMAIN_LDAP_PORT "$PORT"
  set_env DOMAIN_LDAP_SECURITY "$SECURITY"
  set_env DOMAIN_LDAP_BASE_DN "$BASE_DN"
  set_env DOMAIN_LDAP_BIND_DN "$BIND_DN"
  set_env DOMAIN_LDAP_BIND_PASSWORD "$(quote_secret "$BIND_PASSWORD")"
  set_env DOMAIN_LDAP_USER_FILTER "$FILTER"
  set_env DOMAIN_LDAP_ATTR_USERNAME "$USER_ATTR"
  set_env DOMAIN_LDAP_ATTR_DISPLAY_NAME "$NAME_ATTR"
  set_env DOMAIN_LDAP_ATTR_EMAIL "$MAIL_ATTR"
  set_env DOMAIN_LOGIN_DOMAIN "$DOMAIN"
  set_env DOMAIN_LOGIN_AUTO_PROVISION "$AUTO_PROVISION"
  set_env DOMAIN_LOGIN_ALLOW_LOCAL "$ALLOW_LOCAL"
  set_env DOMAIN_LDAP_TLS_INSECURE "$TLS_INSECURE"
  set_env DOMAIN_LDAP_TIMEOUT_MS "$TIMEOUT"
fi

info "已写入域登录配置：$ENV_FILE"
if [[ "$BUILTIN_MODE" -eq 1 ]]; then
  info "目录来源：内置 OpenLDAP（容器内网 ldap:389）  Base DN：$BASE_DN  默认域：${DOMAIN:-未设置}  自动建号：$AUTO_PROVISION  本地登录：$ALLOW_LOCAL"
  if [[ -n "$EXISTING_BUILTIN_PW" ]]; then
    info "绑定账号：${BIND_DN}；绑定密码：沿用已有密码（不显示）"
  else
    info "绑定账号：${BIND_DN}；绑定密码：已生成随机密码并写入配置（不显示）"
  fi
elif [[ "$DISABLE" -eq 0 ]]; then
  info "域控制器：$HOST:$([ -n "$PORT" ] && echo "$PORT" || ([ "$SECURITY" = "ldaps" ] && echo 636 || echo 389))（${SECURITY}）  默认域：${DOMAIN:-未设置}  自动建号：$AUTO_PROVISION  本地登录：$ALLOW_LOCAL"
  [[ -n "$PASSWORD_FOR_SUMMARY" ]] && info "检索账号：${BIND_DN:-匿名}；检索密码：已保存（不显示）" || info "检索账号：匿名检索"
fi

if [[ "$RESTART" -eq 1 ]]; then
  if [[ "$ENV_FILE" == "$ROOT/.env" && -f "$ROOT/local-deploy/start.sh" ]]; then
    info "重启本地服务…"
    bash "$ROOT/local-deploy/stop.sh" >/dev/null 2>&1 || true
    bash "$ROOT/local-deploy/start.sh"
  elif command -v docker >/dev/null 2>&1; then
    if [[ "$BUILTIN_MODE" -eq 1 ]]; then
      info "构建并重启内置目录与后端容器（docker compose up -d --build ldap backend）…"
      ( cd "$ROOT" && docker compose --env-file "$ENV_FILE" up -d --build ldap backend )
    else
      info "重启后端容器（docker compose up -d backend）…"
      ( cd "$ROOT" && docker compose --env-file "$ENV_FILE" up -d backend )
    fi
  else
    warn "未找到 docker，未能自动重启；请手动重启后端使配置生效"
  fi
  info "重启完成。验证：curl -s http://127.0.0.1:\${SERVHUB_HTTP_PORT:-8090}/api/auth/domain-config"
else
  info "配置将在后端重启后生效（可加 --restart，或 Docker：docker compose --env-file \"$ENV_FILE\" up -d backend；本地：bash local-deploy/stop.sh && bash local-deploy/start.sh）"
fi
