#!/usr/bin/env bash
# 客策 ServHub · 一键安装（可视化向导版）
#
# 用法（服务器上以 root 执行）：
#   curl -fsSL <本脚本地址> -o install-online.sh && bash install-online.sh
# 或已克隆仓库：
#   sudo bash install-online.sh
#
# 脚本只做三件事：
#   1. 缺 Docker 就装 Docker（Ubuntu/Debian）
#   2. 缺代码就克隆仓库（私有仓库凭据只在终端输入一次）
#   3. 启动浏览器安装向导，打印访问地址
# 之后所有配置（Client Key、授权码、管理员、数据盘）都在网页里填。

set -Eeuo pipefail

INSTALL_DIR="${INSTALL_DIR:-/opt/sverhub}"
AUTO_PROXY=false
for arg in "$@"; do
  case "$arg" in
    --proxy) AUTO_PROXY=true ;;
    --port) shift; INSTALLER_PORT="${1:-}" ;;
    --help|-h) echo "用法：sudo bash install-online.sh [--proxy] [--port 8099]"; exit 0 ;;
  esac
done
INSTALLER_PORT="${INSTALLER_PORT:-}"
GITEE_OWNER="${GITEE_OWNER:-xelloss-zhanggangan}"
REPO_NAME="${REPO_NAME:-servhub-cloud}"
REPO_URL="https://gitee.com/${GITEE_OWNER}/${REPO_NAME}.git"

info() { printf '\n\033[36m[ServHub]\033[0m %s\n' "$*"; }
ok() { printf '\033[32m[完成]\033[0m %s\n' "$*"; }
warn() { printf '\033[33m[提醒]\033[0m %s\n' "$*" >&2; }
die() { printf '\033[31m[失败]\033[0m %s\n' "$*" >&2; exit 1; }

[[ ${EUID:-$(id -u)} -eq 0 ]] || die "请用 root 执行：sudo bash $0"

# ── 1. Docker ──────────────────────────────────────────────
ensure_docker() {
  if command -v docker >/dev/null 2>&1; then
    ok "Docker 已安装：$(docker --version)"
  else
    info "未检测到 Docker，开始安装"
    if command -v apt-get >/dev/null 2>&1; then
      export DEBIAN_FRONTEND=noninteractive
      apt-get update -qq
      apt-get install -y -qq ca-certificates curl gnupg git python3 >/dev/null
      curl -fsSL https://get.docker.com | sh >/dev/null
    else
      die "当前系统不是 apt 系，请先手动安装 Docker：https://docs.docker.com/engine/install/"
    fi
    systemctl enable --now docker >/dev/null 2>&1 || true
    ok "Docker 安装完成"
  fi

  docker compose version >/dev/null 2>&1 || die "缺少 docker compose v2，请升级 Docker"
  command -v python3 >/dev/null 2>&1 || die "缺少 python3（安装向导需要）"
}

# ── 2. 代码 ────────────────────────────────────────────────
ensure_source() {
  # 已在仓库目录里运行：直接用当前目录
  if [[ -f "$PWD/installer/server.py" && -f "$PWD/.env.example" ]]; then
    INSTALL_DIR="$PWD"
    ok "使用当前目录：$INSTALL_DIR"
    return
  fi

  if [[ -f "$INSTALL_DIR/installer/server.py" ]]; then
    ok "代码已存在：$INSTALL_DIR"
    return
  fi

  # 离线/内网场景：优先使用本地源码包，免去私有仓库认证
  local tarball="${SERVHUB_SRC_TARBALL:-/root/servhub-src.tar.gz}"
  if [[ -f "$tarball" ]]; then
    info "使用本地源码包：$tarball"
    mkdir -p "$INSTALL_DIR"
    tar -xzf "$tarball" -C "$(dirname "$INSTALL_DIR")"
    [[ -f "$INSTALL_DIR/installer/server.py" ]] || die "源码包内容不完整"
    ok "代码就绪（本地包解压）"
    return
  fi

  info "克隆代码到 $INSTALL_DIR（私有仓库，请在提示处输入 Gitee 用户名与令牌）"
  mkdir -p "$(dirname "$INSTALL_DIR")"
  git clone "$REPO_URL" "$INSTALL_DIR"
  ok "代码就绪"
}

# ── 3. 端口与防火墙 ───────────────────────────────────────
port_free() {
  python3 - "$1" <<'PY' 2>/dev/null
import socket, sys
port = int(sys.argv[1])
s = socket.socket()
s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
try:
    s.bind(("0.0.0.0", port))
    sys.exit(0)
except OSError:
    sys.exit(1)
finally:
    s.close()
PY
}

choose_port() {
  # 安装时系统通常还没有站点，80 端口是空的；先占 80 可避免客户额外开端口
  local candidate
  for candidate in 80 8080 8099; do
    if port_free "$candidate"; then
      INSTALLER_PORT="$candidate"
      ok "安装向导使用端口 ${INSTALLER_PORT}（优先使用 80，免去安全组放行）"
      return
    fi
  done
  die "80/8080/8099 均被占用，请用 --port 指定空闲端口（需自行放行）"
}

open_firewall() {
  local port="$1"
  local opened=false
  if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
    ufw allow "${port}/tcp" >/dev/null 2>&1 && opened=true
  fi
  if command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1; then
    firewall-cmd --add-port="${port}/tcp" --permanent >/dev/null 2>&1
    firewall-cmd --reload >/dev/null 2>&1 && opened=true
  fi
  # 宝塔/裸 iptables：INPUT 常为 DROP，直接在链首放行（重启后失效，够安装用）
  if command -v iptables >/dev/null 2>&1; then
    if ! iptables -C INPUT -p tcp --dport "$port" -j ACCEPT >/dev/null 2>&1; then
      iptables -I INPUT 1 -p tcp --dport "$port" -j ACCEPT >/dev/null 2>&1 && opened=true
    else
      opened=true
    fi
  fi
  if [[ "$opened" == true ]]; then
    ok "已尝试在主机防火墙上放行 ${port}/tcp（云安全组仍需确认）"
  fi
}

# ── 4. 已有站点：自动挂载到 nginx 的 /install/ ──────────────
setup_nginx_proxy() {
  local port="$1"
  local vhost_dir="/www/server/panel/vhost/nginx"
  [[ -d "$vhost_dir" ]] || return 1
  python3 - "$vhost_dir" "$port" <<'PY'
import glob, re, sys
vhost_dir, port = sys.argv[1], sys.argv[2]
for path in sorted(glob.glob(f"{vhost_dir}/*.conf")):
    text = open(path, encoding="utf-8", errors="ignore").read()
    if "server_name" not in text or "listen       80" not in text and "listen 80" not in text:
        continue
    if "/install/" in text:
        print(path)
        raise SystemExit(0)
    block = f"""
    # 安装向导（安装完成后可删除本段）
    location ^~ /install/ {{
        proxy_pass http://127.0.0.1:{port}/;
        proxy_set_header Host $http_host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }}

"""
    idx = text.find("location / {")
    if idx < 0:
        continue
    open(path, "w", encoding="utf-8").write(text[:idx] + block + text[idx:])
    print(path)
    raise SystemExit(0)
raise SystemExit(1)
PY
}

# ── 5. 启动向导 ────────────────────────────────────────────
start_wizard() {
  cd "$INSTALL_DIR"
  if [[ -n "${INSTALLER_PORT}" ]]; then
    ok "安装向导使用指定端口 ${INSTALLER_PORT}"
  else
    choose_port
  fi
  open_firewall "$INSTALLER_PORT"
  # 清理可能残留的旧向导
  pkill -f "installer/server.py" >/dev/null 2>&1 || true
  info "启动可视化安装向导，端口 $INSTALLER_PORT"
  setsid nohup python3 installer/server.py --port "$INSTALLER_PORT" >/tmp/servhub-installer.log 2>&1 < /dev/null &
  local pid=$!
  sleep 2
  if ! kill -0 "$pid" 2>/dev/null; then
    tail -20 /tmp/servhub-installer.log >&2 || true
    die "安装向导启动失败"
  fi

  local ip
  ip="$(python3 -c '
import os, re, socket, urllib.request
configured = (os.environ.get("SERVHUB_PUBLIC_IP") or "").strip()
if configured:
    print(configured); raise SystemExit
try:
    with urllib.request.urlopen("https://api.ipify.org", timeout=4) as r:
        ip = r.read().decode().strip()
        if re.match(r"^\d{1,3}(\.\d{1,3}){3}$", ip):
            print(ip); raise SystemExit
except Exception:
    pass
try:
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.connect(("8.8.8.8", 80))
    print(s.getsockname()[0])
except Exception:
    print("127.0.0.1")
')"
  local token
  token="$(grep -oE 'token=[A-Za-z0-9_-]+' /tmp/servhub-installer.log | head -1 | cut -d= -f2 || true)"

  echo
  echo "════════════════════════════════════════════════════════════"
  echo "  安装向导已启动"
  if [[ "$INSTALLER_PORT" == "80" ]]; then
    echo "  请在浏览器打开： http://${ip}/?token=${token}"
  else
    echo "  请在浏览器打开： http://${ip}:${INSTALLER_PORT}/?token=${token}"
  fi
  echo
  if [[ "$AUTO_PROXY" == true ]]; then
    local vhost
    if vhost="$(setup_nginx_proxy "$INSTALLER_PORT")"; then
      nginx -t >/dev/null 2>&1 && nginx -s reload >/dev/null 2>&1
      echo "  已挂到现有站点： https://<你的域名>/install/?token=${token}"
      echo "  （配置文件：${vhost}，安装完成后可删除该 location）"
      echo
    else
      warn "未找到可用的 nginx 站点，--proxy 未生效"
    fi
  fi

  echo "  若该地址打不开（云安全组/主机防火墙未放行），可让运维在 nginx 站点配置里加："
  echo "    location ^~ /install/ { proxy_pass http://127.0.0.1:${INSTALLER_PORT}/; }"
  echo "  之后访问 https://<域名>/install/ 即可"
  echo
  echo "  向导里需要填写：Client Key、授权码、管理员账号、数据位置"
  echo "  安装过程可实时查看日志，完成后页面会给出访问地址"
  echo "  查看日志： tail -f /tmp/servhub-installer.log"
  echo "  停止向导： pkill -f installer/server.py"
  echo "════════════════════════════════════════════════════════════"
}

ensure_docker
ensure_source
start_wizard
