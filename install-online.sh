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
INSTALLER_PORT="${INSTALLER_PORT:-8099}"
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

  info "克隆代码到 $INSTALL_DIR（私有仓库，请在提示处输入 Gitee 用户名与令牌）"
  mkdir -p "$(dirname "$INSTALL_DIR")"
  git clone "$REPO_URL" "$INSTALL_DIR"
  ok "代码就绪"
}

# ── 3. 启动向导 ────────────────────────────────────────────
start_wizard() {
  cd "$INSTALL_DIR"
  # 清理可能残留的旧向导
  pkill -f "installer/server.py" >/dev/null 2>&1 || true
  info "启动可视化安装向导，端口 $INSTALLER_PORT"
  nohup python3 installer/server.py --port "$INSTALLER_PORT" >/tmp/servhub-installer.log 2>&1 &
  local pid=$!
  sleep 2
  if ! kill -0 "$pid" 2>/dev/null; then
    tail -20 /tmp/servhub-installer.log >&2 || true
    die "安装向导启动失败"
  fi

  local ip
  ip="$(python3 - <<'PY'
import socket
try:
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.connect(("8.8.8.8", 80))
    print(s.getsockname()[0])
except Exception:
    print("127.0.0.1")
PY
)"
  local token
  token="$(grep -oE 'token=[A-Za-z0-9_-]+' /tmp/servhub-installer.log | head -1 | cut -d= -f2 || true)"

  echo
  echo "════════════════════════════════════════════════════════════"
  echo "  安装向导已启动"
  echo "  请在浏览器打开： http://${ip}:${INSTALLER_PORT}/?token=${token}"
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
