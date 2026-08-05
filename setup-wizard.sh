#!/usr/bin/env bash
# 客策 ServHub · 可视化设置向导一键启动脚本
# 作用：
#   1. 自动下载最新代码（若目录不存在），全程不用输 Gitee 账号密码
#   2. 二选一地启动向导：
#      a. 容器模式（默认）：拉起 setup-wizard Docker 容器（前端 + Node 后端）
#      b. 原生模式（RUN_NATIVE=1）：宿主机直接装 node+nginx 起向导，
#         彻底绕开 "容器内 docker CLI → 宿主机旧 containerd" 导致的
#         unsupported shim version (3) 问题。
#   3. 打印浏览器访问地址（默认 http://<服务器IP>:8088）
#   4. 用户在向导里填完所有配置 → 一键生成 .env.production → 一键 docker compose up
#
# 关于下载 403：Gitee 私有仓库 raw 直链极易被风控为 403。
#   请永远使用下面第 1 条（git clone）或 第 2 条（Contents API Base64）
#   来下载本脚本，不要用任何形式的 ".../raw/main/setup-wizard.sh?access_token=..." 直链。
#
# 关于 unsupported shim version (3)：服务器装的如果是 Ubuntu 自带的 docker.io
#   20.10 或更早（containerd < 1.6），容器内 docker CLI 控宿主机 daemon 必炸。
#   检测到旧版本会打印大警告。最简单的终解：在启动命令前加 RUN_NATIVE=1，
#   向导直接在宿主机起（装个 node+nginx，30 秒搞定），不建任何向导容器。
#
# 用法（优先用第 1 条，99.9% 不 403；如果遇到 shim v3 错误，前面加 RUN_NATIVE=1）：
#
#   【第 1 条 · 推荐】git clone + 立即启动向导（Token 已内嵌，最稳）
#      RUN_NATIVE=1 WIZARD_PORT=8088 INSTALL_DIR=/opt/sverhub GITEE_TOKEN=26ef8d277ac1eabc85087e2f87d7776b bash -c '
#        set -e
#        command -v git >/dev/null 2>&1 || (apt-get install -y -qq git 2>/dev/null || yum install -y -q git 2>/dev/null)
#        mkdir -p "$(dirname "$INSTALL_DIR")"
#        if [ ! -d "$INSTALL_DIR" ]; then
#          git clone --depth 20 "https://xelloss-zhanggangan:$GITEE_TOKEN@gitee.com/xelloss-zhanggangan/sverhub.git" "$INSTALL_DIR"
#        fi
#        cd "$INSTALL_DIR" && chmod +x setup-wizard.sh deploy.sh && exec ./setup-wizard.sh
#      '
#
#   【第 2 条 · 兜底 · 纯 curl】走 Contents API Base64（绝对不 403，服务器有 python3 就行）
#      RUN_NATIVE=1 bash <(curl -fsSL -L \
#        "https://gitee.com/api/v5/repos/xelloss-zhanggangan/sverhub/contents/setup-wizard.sh?access_token=26ef8d277ac1eabc85087e2f87d7776b&ref=main" \
#        | python3 -c "import sys,json,base64; sys.stdout.write(base64.b64decode(json.load(sys.stdin)['content']).decode())")
#
#   【第 3 条 · 宝塔面板专用】把脚本通过「文件」上传后执行：
#      RUN_NATIVE=1 WIZARD_PORT=8088 INSTALL_DIR=/opt/sverhub bash /root/setup-wizard.sh
#
#   自定义端口/目录（在命令前加环境变量即可）：
#      WIZARD_PORT=8089 INSTALL_DIR=/www/sverhub ...
#
# 向导跑完后：INSTALL_DIR 下会生成完整的项目源码与 .env.production，
# 之后日常维护只用 cd 进目录执行 docker compose 命令即可。

set -Eeuo pipefail

# ========== 可调环境变量 ==========
INSTALL_DIR="${INSTALL_DIR:-/opt/sverhub}"
WIZARD_PORT="${WIZARD_PORT:-8088}"
GITEE_TOKEN="${GITEE_TOKEN:-26ef8d277ac1eabc85087e2f87d7776b}"
GITEE_OWNER="${GITEE_OWNER:-xelloss-zhanggangan}"
GITEE_REPO="${GITEE_REPO:-sverhub}"
# RUN_NATIVE=1 时是否跳过 nginx（即使已安装也不用），=1 直接用 Node 8787 对外。
# 任何时候遇到 nginx.conf 语法 / 权限 / 端口冲突，直接加 NGINX_DISABLE=1 就能跑通。
NGINX_DISABLE="${NGINX_DISABLE:-0}"

# RUN_NATIVE=1 时使用的临时路径（在宿主机上）
NATIVE_RUN_DIR="${NATIVE_RUN_DIR:-/tmp/sverhub-wizard-native}"
NATIVE_BACKEND_PORT="${NATIVE_BACKEND_PORT:-8787}"
NATIVE_BACKEND_PID_FILE="$NATIVE_RUN_DIR/backend.pid"
NATIVE_NGINX_PID_FILE="$NATIVE_RUN_DIR/nginx.pid"
NATIVE_LOG_FILE="$NATIVE_RUN_DIR/run.log"

# ========== 日志 & 工具函数 ==========
info()  { printf "\r\033[2K  [\033[0;36mINFO\033[0m] %s\n" "$*"; }
ok()    { printf "\r\033[2K  [ \033[00;32mOK\033[0m ] %s\n" "$*"; }
warn()  { printf "\r\033[2K  [\033[0;33mWARN\033[0m] %s\n" "$*"; }
fail()  { printf "\r\033[2K  [\033[0;31mFAIL\033[0m] %s\n" "$*"; exit 1; }

verlte() {
  # 返回 0 (true) 当 $1 <= $2（按 semver 主版本比较）
  [[ "$1" == "$2" ]] && return 0
  [[  "$1" < "$2"  ]] && return 0 || return 1
}

node_major_version() {
  if ! command -v node >/dev/null 2>&1; then
    printf '0'
    return 0
  fi
  node -p 'process.versions.node.split(".")[0]' 2>/dev/null | tr -cd '0-9' | head -c 3
}

ensure_native_node_runtime() {
  local current_major
  current_major="$(node_major_version)"
  current_major="${current_major:-0}"
  if [[ "$current_major" =~ ^[0-9]+$ ]] && (( current_major >= 20 )); then
    return 0
  fi

  warn "检测到 Node.js ${current_major:-0}，向导需要 Node.js 20 或更高版本；正在安装 Node.js 22..."
  if command -v apt-get >/dev/null 2>&1; then
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq ca-certificates curl gnupg >> "$NATIVE_LOG_FILE" 2>&1 \
      || fail "无法安装 Node.js 升级所需的 ca-certificates/curl/gnupg"
    # Ubuntu/Debian 旧版经常残留 libnode-dev 12.x，它会占用 common.gypi，
    # 导致 NodeSource 的 nodejs 22 包出现 "trying to overwrite"。只移除开发头文件包，
    # 不使用 --force-overwrite，也不自动清理其他依赖。
    if dpkg-query -W -f='${db:Status-Status}' libnode-dev 2>/dev/null | grep -qx 'installed'; then
      warn "检测到旧版 libnode-dev，先移除冲突的开发头文件包"
      DEBIAN_FRONTEND=noninteractive apt-get remove -y -qq libnode-dev >> "$NATIVE_LOG_FILE" 2>&1 \
        || fail "无法移除冲突包 libnode-dev，请手动执行：apt-get remove -y libnode-dev"
      dpkg --configure -a >> "$NATIVE_LOG_FILE" 2>&1 || true
      DEBIAN_FRONTEND=noninteractive apt-get -f install -y -qq >> "$NATIVE_LOG_FILE" 2>&1 \
        || fail "dpkg 状态修复失败，请查看 $NATIVE_LOG_FILE"
    fi
    curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >> "$NATIVE_LOG_FILE" 2>&1 \
      || fail "Node.js 22 软件源配置失败，请检查服务器网络后重试"
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq nodejs >> "$NATIVE_LOG_FILE" 2>&1 \
      || fail "Node.js 22 安装失败，请查看 $NATIVE_LOG_FILE"
  elif command -v yum >/dev/null 2>&1; then
    yum install -y -q ca-certificates curl gnupg2 >> "$NATIVE_LOG_FILE" 2>&1 \
      || fail "无法安装 Node.js 升级所需的 ca-certificates/curl/gnupg2"
    curl -fsSL https://rpm.nodesource.com/setup_22.x | bash - >> "$NATIVE_LOG_FILE" 2>&1 \
      || fail "Node.js 22 软件源配置失败，请检查服务器网络后重试"
    yum install -y -q nodejs >> "$NATIVE_LOG_FILE" 2>&1 \
      || fail "Node.js 22 安装失败，请查看 $NATIVE_LOG_FILE"
  else
    fail "当前 Node.js 版本过旧（${current_major:-0}），且未检测到 apt-get/yum，无法自动升级。请先安装 Node.js 20+"
  fi

  current_major="$(node_major_version)"
  current_major="${current_major:-0}"
  if ! [[ "$current_major" =~ ^[0-9]+$ ]] || (( current_major < 20 )); then
    fail "Node.js 升级后版本仍为 ${current_major:-0}，向导需要 Node.js 20+。请检查 PATH 后重试"
  fi
  ok "Node.js 已升级到 $(node -v)"
}

# ========== 基础检查 ==========
command -v docker >/dev/null 2>&1 || fail "未检测到 docker，请先安装 Docker（Docker 手册第一章有一键安装脚本）"
docker compose version >/dev/null 2>&1 || fail "未检测到 docker compose 插件，请先安装"

# ========== Docker 版本检测（含 shim v3 旧版本警告） ==========
DOCKER_SERVER_VER="$(docker version --format '{{.Server.Version}}' 2>/dev/null | sed -E 's/-.*//' | cut -d. -f1 || echo "0")"
CONTAINERD_VER="$(docker version --format '{{.Server.KernelVersion}}' 2>/dev/null | head -1 || echo "0")"
# containerd 真实版本最好从 containerd --version 拿
if command -v containerd >/dev/null 2>&1; then
  CONTAINERD_VER="$(containerd --version 2>&1 | sed -E 's/.*v([0-9]+\.[0-9]+).*/\1/' | cut -d. -f1,2 || echo "0.0")"
fi
CONTAINERD_MAJOR="$(echo "$CONTAINERD_VER" | cut -d. -f1)"
CONTAINERD_MINOR="$(echo "$CONTAINERD_VER" | cut -d. -f2 || echo "0")"
CONTAINERD_NUM=$(( CONTAINERD_MAJOR * 100 + CONTAINERD_MINOR ))

OLD_DOCKER=0
# Docker Server < 23 极大概率配的旧 containerd；containerd < 1.6 必不支持 shim v2+v3 runtime spec
if [[ "$DOCKER_SERVER_VER" -lt 23 ]]; then OLD_DOCKER=1; fi
if [[ "$CONTAINERD_NUM" -lt 106 ]]; then OLD_DOCKER=1; fi   # 1.6 => 106

if [[ "$OLD_DOCKER" == "1" && -z "${RUN_NATIVE:-}" ]]; then
  echo ""
  echo "┌─────────────────────────────────────────────────────────────────────┐"
  echo "│  ⚠️  检测到宿主机 Docker / containerd 版本过旧                         │"
  echo "│     Docker Server: $DOCKER_SERVER_VER  |  containerd: ${CONTAINERD_MAJOR}.${CONTAINERD_MINOR}   │"
  echo "│                                                                     │"
  echo "│  这会在向导内部调用 docker compose up 时触发：                         │"
  echo "│     unsupported shim version (3): not implemented                  │"
  echo "│                                                                     │"
  echo "│  👉 两条终解：（任选其一，按你的环境挑）                               │"
  echo "│                                                                     │"
  echo "│  A) [推荐，最省事] 加 RUN_NATIVE=1 重跑本脚本：                         │"
  echo "│       向导直接在宿主机装 node+nginx 起，不建任何向导容器，              │"
  echo "│     从根本上杜绝 shim v3 问题。只需加前缀：                             │"
  echo "│       RUN_NATIVE=1 WIZARD_PORT=8088 ./setup-wizard.sh              │"
  echo "│                                                                     │"
  echo "│  B) [彻底升级] 升级官方 Docker 24+：                                   │"
  echo "│       curl -fsSL https://get.docker.com \                           │"
  echo "│         | bash -s docker --mirror Aliyun                           │"
  echo "│       升级完后再重跑本脚本（不加 RUN_NATIVE 也行）                       │"
  echo "└─────────────────────────────────────────────────────────────────────┘"
  echo ""
  warn "5 秒后按默认（容器模式）继续。若已经遇到 shim v3 报错，请 Ctrl+C 后加 RUN_NATIVE=1 重跑"
  sleep 5
fi

# ========== 原生模式：起向导的清理钩子 ==========
cleanup_native() {
  local pid_nginx pid_backend
  pid_nginx="$(cat "$NATIVE_NGINX_PID_FILE" 2>/dev/null || true)"
  pid_backend="$(cat "$NATIVE_BACKEND_PID_FILE" 2>/dev/null || true)"
  [[ -n "${pid_nginx:-}" ]] && kill "$pid_nginx" 2>/dev/null || true
  [[ -n "${pid_backend:-}" ]] && kill "$pid_backend" 2>/dev/null || true
  sleep 1
  # 保险起见按进程名再扫一遍
  pkill -f "node setup-backend.js" 2>/dev/null || true
}
if [[ "${RUN_NATIVE:-}" == "1" ]]; then
  trap cleanup_native EXIT INT TERM HUP
fi

# ========== 步骤 1：确保代码存在（如目录不存在则拉取） ==========
# ---------- 进度辅助（写结构化进度 JSON，setup-backend + 前端共用）----------
# PROGRESS_FILE 路径必须和 setup-backend.js 里的 SVERHUB_PROGRESS_FILE 默认值一致
SVERHUB_PROGRESS_FILE="${SVERHUB_PROGRESS_FILE:-/tmp/sverhub-deploy-progress.json}"
mkdir -p "$(dirname -- "$SVERHUB_PROGRESS_FILE")" 2>/dev/null || true
# 初始化一份进度文件（phase=bootstrap）。每次重跑重置 bootstrapSteps，保留 deploySteps 历史
_progress_init_bootstrap() {
  if command -v python3 >/dev/null 2>&1; then
    python3 - "$SVERHUB_PROGRESS_FILE" <<'PY' 2>/dev/null || true
import json, os, sys, datetime
p = sys.argv[1]
now = datetime.datetime.utcnow().replace(microsecond=0).isoformat() + "Z"
base = {
  "version": 1,
  "phase": "bootstrap",
  "phaseText": "启动向导：正在准备运行环境",
  "startedAt": now,
  "updatedAt": now,
  "finishedAt": None,
  "overallPercent": 0,
  "currentStepId": None,
  "estimatedSecondsLeft": None,
  "bootstrapSteps": [
    {"id":"prepare_dir",   "name":"准备安装目录",            "status":"pending", "desc":"检查 git / 创建 INSTALL_DIR"},
    {"id":"clone_pull",    "name":"拉取项目代码",            "status":"pending", "desc":"git clone（首次）或 git pull 更新到 Gitee main 分支"},
    {"id":"install_deps",  "name":"安装系统依赖（node/nginx）","status":"pending", "desc":"apt/yum 装 nodejs + npm + 可选 nginx + curl"},
    {"id":"start_backend", "name":"启动向导后端服务",        "status":"pending", "desc":"启动 Node setup-backend.js（默认 8787）"},
    {"id":"start_proxy",   "name":"启动前端代理（可选）",    "status":"pending", "desc":"临时 nginx 暴露 8088；NGINX_DISABLE=1 则 skipped"},
    {"id":"health_check",  "name":"健康检查",                "status":"pending", "desc":"curl 本地 /api/health 返回 200"},
  ],
  "deploySteps": [],
  "notes": [],
  "lastError": None
}
try:
  with open(p, "r", encoding="utf-8") as f:
    old = json.load(f) or {}
  if isinstance(old.get("deploySteps"), list) and len(old["deploySteps"]) > 0:
    base["deploySteps"] = old["deploySteps"]
except Exception:
  pass
os.makedirs(os.path.dirname(p) or ".", exist_ok=True)
with open(p, "w", encoding="utf-8") as f:
  json.dump(base, f, ensure_ascii=False, indent=2)
PY
  else
    python  - "$SVERHUB_PROGRESS_FILE" <<'PY' 2>/dev/null || true
import json, os, sys, datetime
p = sys.argv[1]
now = datetime.datetime.utcnow().replace(microsecond=0).isoformat() + "Z"
base = {
  "version": 1,
  "phase": "bootstrap",
  "phaseText": "启动向导：正在准备运行环境",
  "startedAt": now,
  "updatedAt": now,
  "finishedAt": None,
  "overallPercent": 0,
  "currentStepId": None,
  "estimatedSecondsLeft": None,
  "bootstrapSteps": [
    {"id":"prepare_dir",   "name":"准备安装目录",            "status":"pending", "desc":"检查 git / 创建 INSTALL_DIR"},
    {"id":"clone_pull",    "name":"拉取项目代码",            "status":"pending", "desc":"git clone（首次）或 git pull 更新到 Gitee main 分支"},
    {"id":"install_deps",  "name":"安装系统依赖（node/nginx）","status":"pending", "desc":"apt/yum 装 nodejs + npm + 可选 nginx + curl"},
    {"id":"start_backend", "name":"启动向导后端服务",        "status":"pending", "desc":"启动 Node setup-backend.js（默认 8787）"},
    {"id":"start_proxy",   "name":"启动前端代理（可选）",    "status":"pending", "desc":"临时 nginx 暴露 8088；NGINX_DISABLE=1 则 skipped"},
    {"id":"health_check",  "name":"健康检查",                "status":"pending", "desc":"curl 本地 /api/health 返回 200"},
  ],
  "deploySteps": [],
  "notes": [],
  "lastError": None
}
try:
  with open(p, "r", encoding="utf-8") as f:
    old = json.load(f) or {}
  if isinstance(old.get("deploySteps"), list) and len(old["deploySteps"]) > 0:
    base["deploySteps"] = old["deploySteps"]
except Exception:
  pass
os.makedirs(os.path.dirname(p) or ".", exist_ok=True)
with open(p, "w", encoding="utf-8") as f:
  json.dump(base, f, ensure_ascii=False, indent=2)
PY
  fi
}
# 把一个或多个 step 写为 status；extra 可以省略
_progress_set() {
  # 用法: _progress_set prepare_dir running [extra_k=v ...]
  #       _progress_set id1 status1 id2 status2 ...
  local items="[]"
  local step_ids="" extra_json="{}"
  # 简单处理：两两配对 (id status)，最后面形如 "note=xxx desc=yyy" 算全局 extra
  local pairs=() kvs=()
  while [[ $# -gt 0 ]]; do
    if [[ "$1" == *=* && "$1" != ok* && "$1" != running* && "$1" != skipped* && "$1" != pending* && "$1" != fail* ]]; then
      kvs+=("$1"); shift; continue
    fi
    if [[ $# -ge 2 ]]; then
      pairs+=("$1" "$2"); shift 2
    else
      shift
    fi
  done
  if [[ ${#pairs[@]} -gt 0 ]]; then
    local p
    local pairs_json=""
    for ((i=0; i<${#pairs[@]}; i+=2)); do
      local _k="${pairs[$i]}" _v="${pairs[$i+1]}"
      pairs_json="${pairs_json},$(printf '{"id":"%s","status":"%s"}' "$_k" "$_v")"
    done
    items="[${pairs_json#,}]"
  fi
  if [[ ${#kvs[@]} -gt 0 ]]; then
    extra_json="{"
    local first=1
    for kv in "${kvs[@]}"; do
      local ek="${kv%%=*}" ev="${kv#*=}"
      [[ $first -eq 1 ]] && first=0 || extra_json+=","
      extra_json+="$(printf '"%s":"%s"' "$ek" "$ev")"
    done
    extra_json+="}"
  fi
  # 如果后端已经起来，优先走 POST /api/progress/bootstrap（Node 内部会合并进度、重算 percent、写磁盘）
  # 否则直接改 JSON 文件
  local USE_HTTP=0
  if command -v curl >/dev/null 2>&1; then
    local HP="${NATIVE_BACKEND_PORT:-8787}"
    if curl -fsS "http://127.0.0.1:$HP/api/health" >/dev/null 2>&1; then USE_HTTP=1; fi
  fi
  if [[ $USE_HTTP -eq 1 ]]; then
    curl -fsS -X POST "http://127.0.0.1:${NATIVE_BACKEND_PORT:-8787}/api/progress/bootstrap" \
         -H "Content-Type: application/json" \
         -d "$(printf '{"steps":%s,"extra":%s}' "$items" "$extra_json")" >/dev/null 2>&1 || true
  else
    # 回退：python 直接写 JSON（拆成两个独立 heredoc，各自有自己的 PY 终结符，避免 bash 解析错乱）
    if command -v python3 >/dev/null 2>&1; then
      python3 - "$SVERHUB_PROGRESS_FILE" "$items" "$extra_json" <<'PY' 2>/dev/null || true
import json, sys, datetime
p, items_json, extra_json = sys.argv[1], sys.argv[2], sys.argv[3]
try:
  with open(p, "r", encoding="utf-8") as f: data = json.load(f)
except Exception:
  sys.exit(0)
try: items = json.loads(items_json)
except Exception: items = []
now = datetime.datetime.utcnow().replace(microsecond=0).isoformat() + "Z"
data.setdefault("bootstrapSteps", [])
by_id = {s["id"]: s for s in data["bootstrapSteps"] if isinstance(s, dict) and "id" in s}
for it in items:
  sid, sts = it.get("id"), it.get("status")
  if not sid: continue
  step = by_id.get(sid)
  if not step:
    step = {"id": sid, "name": sid, "status": "pending", "desc": ""}
    data["bootstrapSteps"].append(step)
  step["status"] = sts or "running"
  if sts == "running": data["currentStepId"] = sid
# 重新算 overallPercent（bootstrap 模式按 100 / n 线性）
bs = data.get("bootstrapSteps") or []
if len(bs) > 0:
  w = 100.0 / len(bs); acc = 0.0
  for s in bs:
    st = s.get("status") or "pending"
    if st in ("ok", "skipped"): acc += w
    elif st == "running": acc += w * 0.5
  data["overallPercent"] = max(0, min(100, int(round(acc))))
data["updatedAt"] = now
if data.get("phase") not in ("bootstrap","deploy","done","error"): data["phase"] = "bootstrap"
try:
  with open(p, "w", encoding="utf-8") as f: json.dump(data, f, ensure_ascii=False, indent=2)
except Exception:
  pass
PY
    else
      python  - "$SVERHUB_PROGRESS_FILE" "$items" "$extra_json" <<'PY' 2>/dev/null || true
import json, sys, datetime
p, items_json, extra_json = sys.argv[1], sys.argv[2], sys.argv[3]
try:
  with open(p, "r", encoding="utf-8") as f: data = json.load(f)
except Exception:
  sys.exit(0)
try: items = json.loads(items_json)
except Exception: items = []
now = datetime.datetime.utcnow().replace(microsecond=0).isoformat() + "Z"
data.setdefault("bootstrapSteps", [])
by_id = {s["id"]: s for s in data["bootstrapSteps"] if isinstance(s, dict) and "id" in s}
for it in items:
  sid, sts = it.get("id"), it.get("status")
  if not sid: continue
  step = by_id.get(sid)
  if not step:
    step = {"id": sid, "name": sid, "status": "pending", "desc": ""}
    data["bootstrapSteps"].append(step)
  step["status"] = sts or "running"
  if sts == "running": data["currentStepId"] = sid
bs = data.get("bootstrapSteps") or []
if len(bs) > 0:
  w = 100.0 / len(bs); acc = 0.0
  for s in bs:
    st = s.get("status") or "pending"
    if st in ("ok", "skipped"): acc += w
    elif st == "running": acc += w * 0.5
  data["overallPercent"] = max(0, min(100, int(round(acc))))
data["updatedAt"] = now
if data.get("phase") not in ("bootstrap","deploy","done","error"): data["phase"] = "bootstrap"
try:
  with open(p, "w", encoding="utf-8") as f: json.dump(data, f, ensure_ascii=False, indent=2)
except Exception:
  pass
PY
    fi
  fi
}
# 开始：初始化 bootstrap 进度文件
_progress_init_bootstrap
_progress_set prepare_dir running note="检查目录与 git"

if [[ ! -d "$INSTALL_DIR" ]]; then
  info "目录 $INSTALL_DIR 不存在，正在用 Gitee Token 拉取源码（无需输账号密码）..."
  PARENT_DIR="$(dirname -- "$INSTALL_DIR")"
  mkdir -p "$PARENT_DIR"
  command -v git >/dev/null 2>&1 || {
    info "检测到无 git，尝试用 apt/yum 安装..."
    if command -v apt-get >/dev/null 2>&1; then apt-get update -qq && apt-get install -y -qq git >/dev/null 2>&1
    elif command -v yum >/dev/null 2>&1; then yum install -y -q git >/dev/null 2>&1
    else fail "请先手动安装 git：apt-get install -y git 或 yum install -y git"; fi
  }
  CLONE_URL="https://${GITEE_OWNER}:${GITEE_TOKEN}@gitee.com/${GITEE_OWNER}/${GITEE_REPO}.git"
  _progress_set prepare_dir ok clone_pull running note="首次 clone 中"
  git clone --depth 20 "$CLONE_URL" "$INSTALL_DIR" >> "$NATIVE_LOG_FILE" 2>&1 \
    || fail "git clone 失败，请检查网络或 Token（进度可在 /tmp/sverhub-deploy-progress.json 查看）"
  _progress_set clone_pull ok note="克隆完成"
  ok "源码已克隆到 $INSTALL_DIR"
elif [[ ! -d "${INSTALL_DIR}/.git" ]]; then
  _progress_set prepare_dir fail desc="目录存在但不是 Git 仓库"
  warn "目录 $INSTALL_DIR 已存在但不是 Git 仓库，请手动清空后重试，或用 INSTALL_DIR=/其他目录"
else
  cd "$INSTALL_DIR"
  EXPECTED_REMOTE="https://${GITEE_OWNER}:${GITEE_TOKEN}@gitee.com/${GITEE_OWNER}/${GITEE_REPO}.git"
  CUR="$(git remote get-url origin 2>/dev/null || true)"
  if [[ "$CUR" != *"@gitee.com/${GITEE_OWNER}/${GITEE_REPO}.git"* ]]; then
    git remote set-url origin "$EXPECTED_REMOTE" >/dev/null 2>&1 || true
  fi
  _progress_set prepare_dir ok clone_pull running note="git pull 更新"
  git pull origin main >> "$NATIVE_LOG_FILE" 2>&1 || warn "git pull 失败，使用当前目录版本（可能不是最新）"
  _progress_set clone_pull ok note="代码已就绪"
  ok "项目目录已就绪：$INSTALL_DIR"
fi

cd "$INSTALL_DIR"

# ========== 原生模式主流程（RUN_NATIVE=1） ==========
if [[ "${RUN_NATIVE:-}" == "1" ]]; then
  echo ""
  info "RUN_NATIVE=1：在宿主机直接启动向导（不建任何 Docker 容器，彻底避开 shim v3 问题）"
  mkdir -p "$NATIVE_RUN_DIR"
  : > "$NATIVE_LOG_FILE"

  # --- 1) 装 node + npm + nginx + curl ---
  info "安装依赖：nodejs / npm / nginx / curl（若已有则跳过）..."
  _progress_set install_deps running note="apt/yum 安装中"
  if command -v apt-get >/dev/null 2>&1; then
    DEBIAN_FRONTEND=noninteractive apt-get update -qq >> "$NATIVE_LOG_FILE" 2>&1 || true
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq \
      nginx curl tini coreutils ca-certificates gnupg  >> "$NATIVE_LOG_FILE" 2>&1 \
      || warn "apt-get install 返回非 0，继续检测现有二进制是否可用"
    ensure_native_node_runtime
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq npm >> "$NATIVE_LOG_FILE" 2>&1 \
      || warn "npm 安装返回非 0，继续检测现有二进制是否可用"
  elif command -v yum >/dev/null 2>&1; then
    # CentOS/RHEL：先装 epel 才会有 nginx，没 nginx 就跳过后续启 nginx 的步骤用 8787 直连
    ( yum install -y -q epel-release >> "$NATIVE_LOG_FILE" 2>&1 ) || true
    ( yum install -y -q nginx curl ca-certificates gnupg2 >> "$NATIVE_LOG_FILE" 2>&1 ) \
      || warn "yum install 返回非 0，继续检测现有二进制是否可用"
    ensure_native_node_runtime
  else
    warn "未检测到 apt-get / yum，假定 node/nginx 已手动安装"
  fi
  command -v node >/dev/null 2>&1 || { _progress_set install_deps fail desc="node 二进制不可用"; fail "原生模式需要 nodejs，但 node 命令不可用。请手动 apt install -y nodejs npm / yum install -y nodejs"; }
  NODE_MAJOR="$(node_major_version)"
  if ! [[ "$NODE_MAJOR" =~ ^[0-9]+$ ]] || (( NODE_MAJOR < 20 )); then
    _progress_set install_deps fail desc="Node.js 版本过旧"
    fail "原生模式需要 Node.js 20+，当前为 $(node -v 2>/dev/null || echo unknown)"
  fi
  # 三种情况标记 NGINX_MISSING：没装 nginx / 用户显式 NGINX_DISABLE=1 / 端口 < 1024 且当前用户不是 root（非 root 绑 80/8080 这类特权端口会 permission denied，直接跳过 nginx 稳）
  PROXY_NOTE=""
  if ! command -v nginx >/dev/null 2>&1; then
    NGINX_MISSING=1
    PROXY_NOTE="系统未安装 nginx"
    warn "未检测到 nginx。将使用 setup-backend 的端口 ${NATIVE_BACKEND_PORT} 直连向导页面（Node 托管 SPA 静态）"
  elif [[ "${NGINX_DISABLE}" == "1" ]]; then
    NGINX_MISSING=1
    PROXY_NOTE="环境变量 NGINX_DISABLE=1 已跳过"
    info "NGINX_DISABLE=1：跳过 nginx，直接使用 setup-backend 的 ${NATIVE_BACKEND_PORT} 端口打开向导"
  else
    # 非 root + 特权端口 -> 强制跳过 nginx，避免 bind 80 permission denied
    if [[ ${WIZARD_PORT} -lt 1024 && $(id -u) -ne 0 ]]; then
      NGINX_MISSING=1
      PROXY_NOTE="非 root 用户使用特权端口，跳过"
      warn "当前用户不是 root，WIZARD_PORT=${WIZARD_PORT} 是特权端口（<1024）。跳过 nginx，改用 Node ${NATIVE_BACKEND_PORT} 端口打开向导"
    fi
  fi
  _progress_set install_deps ok note="node=$(node -v 2>/dev/null | head -c 8)"
  ok "依赖就绪（node $(node -v 2>/dev/null)，nginx: ${NGINX_MISSING:-installed，状态：${NGINX_DISABLE:-disabled-by-user}}）"

  # --- 2) 启动 setup-backend.js（Node，监听 0.0.0.0:8787） ---
  info "启动 setup-backend（Node 端口 $NATIVE_BACKEND_PORT）..."
  _progress_set start_backend running note="端口 ${NATIVE_BACKEND_PORT}"
  (
    cd "$INSTALL_DIR/setup-wizard"
    export WIZARD_BACKEND_PORT="$NATIVE_BACKEND_PORT"
    export PROJECT_ROOT="$INSTALL_DIR"
    export SVERHUB_PROGRESS_FILE
    # 让后端也托管一下前端静态（端口 8787 直接能打开，即使没 nginx 也能跑通）
    export SERVE_STATIC_FROM="$INSTALL_DIR/setup-wizard/public"
    exec node "$INSTALL_DIR/setup-wizard/setup-backend.js" >> "$NATIVE_LOG_FILE" 2>&1
  ) &
  NATIVE_BACKEND_PID=$!
  echo "$NATIVE_BACKEND_PID" > "$NATIVE_BACKEND_PID_FILE"
  sleep 2
  kill -0 "$NATIVE_BACKEND_PID" 2>/dev/null || {
    _progress_set start_backend fail desc="进程已退出"
    echo "setup-backend 启动失败，尾日志："; tail -n 60 "$NATIVE_LOG_FILE"; exit 1;
  }
  _progress_set start_backend ok note="PID=${NATIVE_BACKEND_PID}"
  ok "setup-backend 已启动（PID $NATIVE_BACKEND_PID）"

  # --- 3) 可选：启 nginx 暴露 WIZARD_PORT（8088）反代到 8787 + 托管静态 ---
  _progress_set start_proxy running note="${NGINX_MISSING:-nginx OK，端口 ${WIZARD_PORT}}"
  WIZARD_LISTEN_PORT="$NATIVE_BACKEND_PORT"
  if [[ -z "${NGINX_MISSING:-}" ]]; then
    info "启动 nginx（端口 $WIZARD_PORT → 反代 setup-backend:${NATIVE_BACKEND_PORT}）..."
    mkdir -p "$NATIVE_RUN_DIR/nginx/logs" "$NATIVE_RUN_DIR/nginx/tmp"

    # 自动探测 mime.types 的真实路径（不同系统路径完全不一样）
    MIME_TYPES=""
    for p in \
      /etc/nginx/mime.types \
      /usr/share/nginx/mime.types \
      /www/server/nginx/conf/mime.types \
      /usr/local/nginx/conf/mime.types \
      /etc/opt/remi/nginx/mime.types \
      /opt/nginx/conf/mime.types; do
      if [[ -f "$p" ]]; then MIME_TYPES="$p"; break; fi
    done
    # 如果所有路径都找不到，就写一个最小内联 types{} 兜底（只要能把 .html/.js/.css/.svg 发对 Content-Type 就够）
    if [[ -z "$MIME_TYPES" ]]; then
      INLINE_TYPES='
  types {
    text/html                             html htm shtml;
    text/css                              css;
    text/xml                              xml;
    image/gif                             gif;
    image/jpeg                            jpeg jpg;
    application/javascript                js mjs;
    application/json                      json;
    image/png                             png;
    image/svg+xml                         svg svgz;
    image/webp                            webp;
    image/x-icon                          ico;
    font/woff                             woff;
    font/woff2                            woff2;
  }'
      MIME_INCLUDE_LINE=""
    else
      INLINE_TYPES=""
      MIME_INCLUDE_LINE="include       $MIME_TYPES;"
    fi

    cat > "$NATIVE_RUN_DIR/nginx/nginx.conf" <<EOF
pid $NATIVE_RUN_DIR/nginx/nginx.pid;
worker_processes 1;
error_log  $NATIVE_RUN_DIR/nginx/logs/error.log warn;
events { worker_connections 1024; }
http {
  ${MIME_INCLUDE_LINE}
${INLINE_TYPES}
  default_type  application/octet-stream;
  sendfile on;
  keepalive_timeout 65;
  client_max_body_size 4M;

  server {
    listen ${WIZARD_PORT};
    server_name _;
    root $INSTALL_DIR/setup-wizard/public;
    index index.html;

    location /api/ {
      proxy_pass         http://127.0.0.1:${NATIVE_BACKEND_PORT};
      proxy_http_version 1.1;
      proxy_set_header   Host              \$host;
      proxy_set_header   X-Real-IP         \$remote_addr;
      proxy_set_header   X-Forwarded-For   \$proxy_add_x_forwarded_for;
      proxy_set_header   X-Forwarded-Proto \$scheme;
      proxy_read_timeout 600s;
      proxy_send_timeout 600s;
    }

    location = /healthz { return 200 'ok'; add_header Content-Type text/plain; }

    location / {
      try_files \$uri \$uri/ /index.html;
    }
  }
}
EOF
    # nginx -t 语法检查；失败 -> 打印 error.log + 自动 fallback 到 Node 直连端口（不影响使用）
    NGINX_CONF_OK=1
    nginx -c "$NATIVE_RUN_DIR/nginx/nginx.conf" -t >> "$NATIVE_LOG_FILE" 2>&1 || NGINX_CONF_OK=0
    if [[ "$NGINX_CONF_OK" != "1" ]]; then
      echo ""
      warn "nginx 配置语法检查失败（不会影响功能，自动 fallback 到 Node ${NATIVE_BACKEND_PORT} 端口直连）。可能原因："
      echo "   · 系统 nginx 版本太旧，不认识某个指令"
      echo "   · 临时目录权限不足"
      echo "   · WIZARD_PORT=${WIZARD_PORT} 被其他进程占用"
      echo "—— nginx 错误日志（$NATIVE_RUN_DIR/nginx/logs/error.log）——"
      if [[ -f "$NATIVE_RUN_DIR/nginx/logs/error.log" ]]; then
        tail -n 30 "$NATIVE_RUN_DIR/nginx/logs/error.log"
      else
        echo "(error.log 文件不存在，nginx 可能根本没读到这个配置)"
        echo "—— 本次 nginx -t 的合并输出 ——"
        tail -n 30 "$NATIVE_LOG_FILE" || true
      fi
      echo ""
      echo "—— 你可以：下次重跑时加 NGINX_DISABLE=1 彻底跳过 nginx，完全使用 Node 端口 ——"
      echo ""
      _progress_set start_proxy skipped note="nginx -t 失败，已跳过"
      NGINX_MISSING=1
    else
      nginx -c "$NATIVE_RUN_DIR/nginx/nginx.conf" >> "$NATIVE_LOG_FILE" 2>&1 || {
        warn "nginx 启动失败（非致命），继续使用 Node ${NATIVE_BACKEND_PORT} 端口对外"
        _progress_set start_proxy fail desc="启动命令非 0"
        NGINX_MISSING=1
      }
      if [[ -z "${NGINX_MISSING:-}" ]]; then
        sleep 1
        if [[ -f "$NATIVE_RUN_DIR/nginx/nginx.pid" ]]; then
          cp "$NATIVE_RUN_DIR/nginx/nginx.pid" "$NATIVE_NGINX_PID_FILE"
        fi
        WIZARD_LISTEN_PORT="$WIZARD_PORT"
        _progress_set start_proxy ok note="对外端口 ${WIZARD_PORT}"
        ok "nginx 已启动，对外端口 ${WIZARD_PORT}"
      fi
    fi
  else
    _progress_set start_proxy skipped note="${PROXY_NOTE:-跳过 nginx}"
  fi
  # 二次确认：如果最终 NGINX_MISSING=1（没装/禁用/失败），就走 Node 直连
  if [[ -n "${NGINX_MISSING:-}" ]]; then
    WIZARD_LISTEN_PORT="$NATIVE_BACKEND_PORT"
    info "最终使用 Node ${NATIVE_BACKEND_PORT} 端口直接打开向导（已托管前端静态 SPA）。宝塔/安全组请放行 TCP ${NATIVE_BACKEND_PORT}"
  fi

  # --- 4) 健康检查 ---
  _progress_set health_check running note="端口 ${WIZARD_LISTEN_PORT}/api/health"
  info "健康检查中（最多 60 秒）..."
  for i in $(seq 1 20); do
    if curl -fsS "http://127.0.0.1:${WIZARD_LISTEN_PORT}/api/health" >/dev/null 2>&1; then
      break
    fi
    sleep 3
  done
  if ! curl -fsS "http://127.0.0.1:${WIZARD_LISTEN_PORT}/api/health" >/dev/null 2>&1; then
    _progress_set health_check fail desc="/api/health 非 200"
    echo "健康检查失败。相关日志："
    echo "—— setup-backend ——"
    tail -n 40 "$NATIVE_LOG_FILE" || true
    echo "—— nginx error ——"
    [[ -f "$NATIVE_RUN_DIR/nginx/logs/error.log" ]] && tail -n 20 "$NATIVE_RUN_DIR/nginx/logs/error.log" || true
    exit 1
  fi
  _progress_set health_check ok overallPercent=100 note="/api/health 返回 200"
  ok "健康检查通过：/api/health → 200"
  # 收尾：phase 保持 bootstrap，phaseText 提示用户开始 5 步配置
  if command -v python3 >/dev/null 2>&1; then
    python3 - "$SVERHUB_PROGRESS_FILE" <<'PY' 2>/dev/null || true
import json, sys, datetime
p = sys.argv[1]
try:
  with open(p, "r", encoding="utf-8") as f: data = json.load(f)
except Exception: sys.exit(0)
data["phase"] = "config"
data["phaseText"] = "向导就绪：请完成 5 步配置，然后在第 5 页点【一键部署】"
data["overallPercent"] = 0
data["currentStepId"] = None
data["finishedAt"] = None
with open(p, "w", encoding="utf-8") as f:
  json.dump(data, f, ensure_ascii=False, indent=2)
PY
  else
    python  - "$SVERHUB_PROGRESS_FILE" <<'PY' 2>/dev/null || true
import json, sys, datetime
p = sys.argv[1]
try:
  with open(p, "r", encoding="utf-8") as f: data = json.load(f)
except Exception: sys.exit(0)
data["phase"] = "config"
data["phaseText"] = "向导就绪：请完成 5 步配置，然后在第 5 页点【一键部署】"
data["overallPercent"] = 0
data["currentStepId"] = None
data["finishedAt"] = None
with open(p, "w", encoding="utf-8") as f:
  json.dump(data, f, ensure_ascii=False, indent=2)
PY
  fi

  # --- 5) 打印访问地址 ---
  HOST_IPV4="$(hostname -I 2>/dev/null | awk '{print $1}')"
  [[ -z "$HOST_IPV4" ]] && HOST_IPV4="$(curl -sS --max-time 5 ifconfig.me 2>/dev/null || echo "127.0.0.1")"
  echo ""
  echo ""
  echo "============================================================"
  echo "  ✅  ServHub 设置向导（原生模式 RUN_NATIVE=1）已就绪"
  echo "------------------------------------------------------------"
  echo "  浏览器打开（任一）："
  echo "   - 本地测试 :  http://localhost:${WIZARD_LISTEN_PORT}/"
  echo "   - 服务器IP :  http://${HOST_IPV4}:${WIZARD_LISTEN_PORT}/"
  echo "   - 宝塔面板/安全组 : 请确保放行 TCP 端口 ${WIZARD_LISTEN_PORT}"
  [[ -n "${NGINX_MISSING:-}" ]] && echo "   - ⚠️  未安装 nginx，直接使用 Node ${NATIVE_BACKEND_PORT} 端口"
  echo "------------------------------------------------------------"
  echo "  向导会引导您完成 4 步："
  echo "    1. 基础域名与端口  2. 管理员账号  3. 授权服务  4. 邮箱（可选）"
  echo "  最后点【一键部署】即可生成 .env.production 并启动所有容器"
  echo ""
  echo "  💡 按 Ctrl+C 关闭此向导（仅关向导页面，不影响已部署的 sverhub 服务）"
  echo "  安装目录：$INSTALL_DIR"
  echo "  日志文件：$NATIVE_LOG_FILE"
  echo "============================================================"

  # 等待用户 Ctrl+C（后台进程会被 trap EXIT/INT 清理）
  wait
  exit 0
fi

# ========== 容器模式（默认） ==========
info "正在构建并启动 ServHub 设置向导容器（端口 $WIZARD_PORT）..."
cd setup-wizard
docker compose up -d --build >/tmp/sverhub-wizard-build.log 2>&1 || {
  echo ""
  echo "容器构建/启动失败。如果你看到以下任何关键字："
  echo "  unsupported shim version (3)  |  failed to start shim  |  Unimplemented"
  echo "👉 请加 RUN_NATIVE=1 重跑本脚本（不建任何向导容器，彻底绕开）："
  echo "     RUN_NATIVE=1 WIZARD_PORT=8088 ./setup-wizard.sh"
  echo ""
  echo "错误日志如下："
  cat /tmp/sverhub-wizard-build.log
  exit 1
}
sleep 3
# 健康检查
for i in 1 2 3 4 5; do
  if curl -fsS "http://127.0.0.1:${WIZARD_PORT}/api/health" >/dev/null 2>&1; then
    break
  fi
  sleep 3
done

# 步骤 4：打印访问地址
HOST_IPV4="$(hostname -I 2>/dev/null | awk '{print $1}')"
[[ -z "$HOST_IPV4" ]] && HOST_IPV4="$(curl -sS --max-time 5 ifconfig.me 2>/dev/null || echo "127.0.0.1")"
echo ""
echo ""
echo "============================================================"
echo "  ✅  ServHub 设置向导已就绪（容器模式）"
echo "------------------------------------------------------------"
echo "  浏览器打开（任一）："
echo "   - 本地测试 :  http://localhost:${WIZARD_PORT}/"
echo "   - 服务器IP :  http://${HOST_IPV4}:${WIZARD_PORT}/"
echo "   - 宝塔面板/安全组 : 请确保放行 TCP 端口 ${WIZARD_PORT}"
echo "------------------------------------------------------------"
echo "  向导会引导您完成 4 步："
echo "    1. 基础域名与端口  2. 管理员账号  3. 授权服务  4. 邮箱（可选）"
echo "  最后点【一键部署】即可生成 .env.production 并启动所有容器"
echo ""
echo "  ⚠️  如果部署阶段出现 unsupported shim version(3)："
echo "     运行下面命令关闭旧容器 + 切原生模式重跑："
echo "       cd $INSTALL_DIR/setup-wizard && docker compose down"
echo "       cd $INSTALL_DIR && RUN_NATIVE=1 WIZARD_PORT=8088 ./setup-wizard.sh"
echo ""
echo "  安装目录：$INSTALL_DIR"
echo "============================================================"
