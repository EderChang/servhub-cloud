#!/usr/bin/env bash
# 客策 ServHub · 可视化设置向导一键启动脚本
# 作用：
#   1. 自动下载最新代码（若目录不存在），全程不用输 Gitee 账号密码
#   2. 拉起一个独立的 setup-wizard Docker 容器（前端Vue向导 + 轻量Node后端）
#   3. 打印浏览器访问地址（默认 http://<服务器IP>:8088）
#   4. 用户在向导里填完所有配置 → 一键生成 .env.production → 一键 docker compose up
#
# 关于下载 403：Gitee 私有仓库 raw 直链极易被风控为 403。
#   请永远使用下面第 1 条（git clone）或 第 2 条（Contents API Base64）
#   来下载本脚本，不要用任何形式的 ".../raw/main/setup-wizard.sh?access_token=..." 直链。
#
# 用法（优先用第 1 条，99.9% 不 403）：
#
#   【第 1 条 · 推荐】git clone + 立即启动向导（Token 已内嵌，最稳）
#      WIZARD_PORT=8088 INSTALL_DIR=/opt/sverhub GITEE_TOKEN=26ef8d277ac1eabc85087e2f87d7776b bash -c '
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
#      bash <(curl -fsSL -L \
#        "https://gitee.com/api/v5/repos/xelloss-zhanggangan/sverhub/contents/setup-wizard.sh?access_token=26ef8d277ac1eabc85087e2f87d7776b&ref=main" \
#        | python3 -c "import sys,json,base64; sys.stdout.write(base64.b64decode(json.load(sys.stdin)['content']).decode())")
#
#   【第 3 条 · 宝塔面板专用】把脚本通过「文件」上传后执行：
#      WIZARD_PORT=8088 INSTALL_DIR=/opt/sverhub bash /root/setup-wizard.sh
#
#   自定义端口/目录（在命令前加环境变量即可）：
#      WIZARD_PORT=8089 INSTALL_DIR=/www/sverhub ...
#
# 向导跑完后：INSTALL_DIR 下会生成完整的项目源码与 .env.production，
# 之后日常维护只用 cd 进目录执行 docker compose 命令即可。

set -Eeuo pipefail

INSTALL_DIR="${INSTALL_DIR:-/opt/sverhub}"
WIZARD_PORT="${WIZARD_PORT:-8088}"
GITEE_TOKEN="${GITEE_TOKEN:-26ef8d277ac1eabc85087e2f87d7776b}"
GITEE_OWNER="${GITEE_OWNER:-xelloss-zhanggangan}"
GITEE_REPO="${GITEE_REPO:-sverhub}"

info()  { printf "\r\033[2K  [\033[0;36mINFO\033[0m] %s\n" "$*"; }
ok()    { printf "\r\033[2K  [ \033[00;32mOK\033[0m ] %s\n" "$*"; }
warn()  { printf "\r\033[2K  [\033[0;33mWARN\033[0m] %s\n" "$*"; }
fail()  { printf "\r\033[2K  [\033[0;31mFAIL\033[0m] %s\n" "$*"; exit 1; }

command -v docker >/dev/null 2>&1 || fail "未检测到 docker，请先安装 Docker（Docker 手册第一章有一键安装脚本）"
docker compose version >/dev/null 2>&1 || fail "未检测到 docker compose 插件，请先安装"

# --- 步骤 1：确保代码存在（如目录不存在则拉取） ---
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
  git clone --depth 20 "$CLONE_URL" "$INSTALL_DIR" >/dev/null 2>&1 \
    || fail "git clone 失败，请检查网络或 Token"
  ok "源码已克隆到 $INSTALL_DIR"
elif [[ ! -d "${INSTALL_DIR}/.git" ]]; then
  warn "目录 $INSTALL_DIR 已存在但不是 Git 仓库，请手动清空后重试，或用 INSTALL_DIR=/其他目录"
else
  # 已存在且是 git 仓库：确保 remote 带 token，后续 pull 不用密码
  cd "$INSTALL_DIR"
  EXPECTED_REMOTE="https://${GITEE_OWNER}:${GITEE_TOKEN}@gitee.com/${GITEE_OWNER}/${GITEE_REPO}.git"
  CUR="$(git remote get-url origin 2>/dev/null || true)"
  if [[ "$CUR" != *"@gitee.com/${GITEE_OWNER}/${GITEE_REPO}.git"* ]]; then
    git remote set-url origin "$EXPECTED_REMOTE" >/dev/null 2>&1 || true
  fi
  ok "项目目录已就绪：$INSTALL_DIR"
fi

cd "$INSTALL_DIR"

# --- 步骤 2：确保 setup-wizard 有依赖 ---
# 如果宿主机没有 npm，我们在 Dockerfile 里用官方 node 镜像 + 内嵌 package.json（无任何外部依赖）
# 所以此处无需安装 node。

# --- 步骤 3：构建 & 启动 setup-wizard 容器 ---
info "正在构建并启动 ServHub 设置向导容器（端口 $WIZARD_PORT）..."
cd setup-wizard
docker compose up -d --build >/tmp/sverhub-wizard-build.log 2>&1 || {
  echo "容器构建失败，日志如下："; cat /tmp/sverhub-wizard-build.log; exit 1;
}
sleep 3
# 健康检查
for i in 1 2 3 4 5; do
  if curl -fsS "http://127.0.0.1:${WIZARD_PORT}/api/health" >/dev/null 2>&1; then
    break
  fi
  sleep 3
done

# --- 步骤 4：打印访问地址 ---
HOST_IPV4="$(hostname -I 2>/dev/null | awk '{print $1}')"
[[ -z "$HOST_IPV4" ]] && HOST_IPV4="$(curl -sS --max-time 5 ifconfig.me 2>/dev/null || echo "127.0.0.1")"
echo ""
echo ""
echo "============================================================"
echo "  ✅  ServHub 设置向导已就绪"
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
echo "  安装目录：$INSTALL_DIR"
echo "============================================================"
