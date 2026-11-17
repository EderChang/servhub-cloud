#!/usr/bin/env python3
"""
客策 ServHub · 可视化安装向导

零依赖（Python 3 标准库）：
  python3 installer/server.py --port 8099

在浏览器里完成：环境检查 → 填写 Client Key 与授权码 → 管理员账号 →
选择数据盘 → 一键安装（构建镜像、启动容器、自动激活）→ 完成页。

安全：
  - 启动时生成一次性 token，写在打印的访问地址里；管理接口必须带该 token
  - 只监听安装期间，安装完成后可 Ctrl+C 关闭，容器继续运行
"""

import argparse
import json
import os
import random
import re
import secrets
import shutil
import socket
import string
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PUBLIC_DIR = Path(__file__).resolve().parent / "public"
ENV_FILE = ROOT / ".env.production"
ENV_TEMPLATE = ROOT / ".env.example"
SECRET_FILE = ROOT / ".secrets" / "license-client-key"

LICENSE_BASE_URL = os.environ.get("SERVHUB_LICENSE_BASE_URL", "https://cdkf.work/auth")
LICENSE_KEY_ID = os.environ.get("SERVHUB_LICENSE_KEY_ID", "182b46ccd356f553")

state = {
    "status": "idle",  # idle | running | done | failed
    "step": "",
    "logs": [],
    "result": None,
    "started_at": None,
    "finished_at": None,
}
lock = threading.Lock()
TOKEN = secrets.token_urlsafe(18)


def log(message):
    line = f"[{time.strftime('%H:%M:%S')}] {message}"
    with lock:
        state["logs"].append(line)
        if len(state["logs"]) > 2000:
            state["logs"] = state["logs"][-1500:]
    print(line, flush=True)


def random_hex(length=32):
    return secrets.token_hex(length // 2)


def random_password(length=14):
    alphabet = string.ascii_letters + string.digits
    # 避免 shell/URL 里需要转义的字符
    return "".join(random.choice(alphabet) for _ in range(length))


# ─────────────────────────── 环境探测 ───────────────────────────


def run(cmd, timeout=20):
    try:
        proc = subprocess.run(
            cmd, cwd=str(ROOT), capture_output=True, text=True, timeout=timeout
        )
        return proc.returncode, (proc.stdout or "") + (proc.stderr or "")
    except Exception as error:  # noqa: BLE001
        return 1, str(error)


def port_free(port):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            sock.bind(("0.0.0.0", int(port)))
            return True
        except OSError:
            return False


def detect_lan_ip():
    """优先返回公网 IP，取不到再回落内网 IP（安装向导要给出可访问地址）"""
    configured = (os.environ.get("SERVHUB_PUBLIC_IP") or "").strip()
    if configured:
        return configured

    try:
        with urllib.request.urlopen("https://api.ipify.org", timeout=4) as response:
            public_ip = response.read().decode("utf-8").strip()
            if re.match(r"^\d{1,3}(\.\d{1,3}){3}$", public_ip):
                return public_ip
    except Exception:  # noqa: BLE001
        pass

    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            sock.connect(("8.8.8.8", 80))
            return sock.getsockname()[0]
    except OSError:
        return "127.0.0.1"


def detect_disks():
    """列出可作为数据目录的独立磁盘（ext4/xfs/btrfs，剩余空间达标）

    阈值与 deploy.sh 保持一致：默认剩余 10G，可用 SERVHUB_MIN_DATA_FREE_GB 调整。
    """
    disks = []
    seen = set()
    min_free_gb = int(os.environ.get("SERVHUB_MIN_DATA_FREE_GB", "10"))
    min_free_bytes = min_free_gb * 1024**3
    try:
        with open("/proc/mounts", "r", encoding="utf-8") as handle:
            lines = handle.readlines()
    except OSError:
        return disks

    for line in lines:
        parts = line.split()
        if len(parts) < 3:
            continue
        source, mount_point, fs_type = parts[0], parts[1], parts[2]
        mount_point = mount_point.replace("\\040", " ")
        if fs_type not in ("ext4", "ext3", "xfs", "btrfs"):
            continue
        if mount_point in seen or mount_point == "/":
            continue
        if re.match(r"^/(boot|dev|proc|sys|run|snap|var/lib/docker)", mount_point):
            continue
        try:
            usage = shutil.disk_usage(mount_point)
        except OSError:
            continue
        if usage.free < min_free_bytes:
            continue
        seen.add(mount_point)
        disks.append(
            {
                "path": mount_point,
                "total": usage.total,
                "free": usage.free,
                "fs": fs_type,
                "device": source,
                "target": os.path.join(mount_point, "servhub-data"),
            }
        )
    disks.sort(key=lambda item: item["free"], reverse=True)
    return disks[:6]


def has_database_volume():
    """已存在数据库卷时，首次启动的种子不会重跑，管理员账号不会被覆盖"""
    code, output = run(["docker", "volume", "ls", "--format", "{{.Name}}"], timeout=15)
    if code != 0:
        return False
    return any("servhub" in line and "db_data" in line for line in output.splitlines())


def check_environment():
    docker_ok = shutil.which("docker") is not None
    code, docker_version = run(["docker", "--version"]) if docker_ok else (1, "未安装")
    compose_version = ""
    if docker_ok:
        _, compose_version = run(["docker", "compose", "version"], timeout=15)
        compose_version = compose_version.strip().splitlines()[0] if compose_version.strip() else ""

    lan_ip = detect_lan_ip()
    return {
        "docker": docker_ok,
        "dockerVersion": docker_version.strip() if docker_ok else "",
        "composeVersion": compose_version,
        "installed": ENV_FILE.exists(),
        "hasDatabase": has_database_volume(),
        "root": str(ROOT),
        "lanIp": lan_ip,
        "disks": detect_disks(),
        "defaultPorts": {"http": 8090, "embed": 8091},
        "portsFree": {"8090": port_free(8090), "8091": port_free(8091)},
        "suggestedUrl": f"http://{lan_ip}:8090",
    }


# ─────────────────────────── 配置文件生成 ───────────────────────────


def write_env(values):
    """基于 .env.example 生成 .env.production，保留注释与未覆盖项"""
    if not ENV_TEMPLATE.exists():
        raise RuntimeError("缺少 .env.example，请确认项目文件完整")

    overrides = {
        "NODE_ENV": "production",
        "DEPLOY_MODE": values.get("deployMode") or "single",
        "APP_PUBLIC_URL": values["publicUrl"],
        "CORS_ORIGIN": values["publicUrl"],
        "SERVHUB_HTTP_PORT": str(values["httpPort"]),
        "SERVHUB_EMBED_PROXY_PORT": str(values["embedPort"]),
        "POSTGRES_PASSWORD": random_hex(32),
        "JWT_ACCESS_SECRET": random_hex(32),
        "JWT_REFRESH_SECRET": random_hex(32),
        "MAIL_CONFIG_SECRET": random_hex(32),
        "EMBED_PROXY_SECRET": random_hex(32),
        "ADMIN_USERNAME": values["adminUsername"],
        "ADMIN_PASSWORD": values["adminPassword"],
        "ADMIN_EMAIL": values["adminEmail"],
        "EMBED_PROXY_PUBLIC_URL": values["publicUrl"].rstrip("/") + "/embed",
        "LICENSE_BASE_URL": LICENSE_BASE_URL,
        "LICENSE_KEY_ID": LICENSE_KEY_ID,
        "LICENSE_CLIENT_KEY_FILE": "/run/secrets/servhub_license_client_key",
        "LICENSE_CONFIG_FILE": "/app/default-license-config.json",
        "LICENSE_CONFIG_AUDIT_FILE": "/app/data/license-config-audit.log",
        "LICENSE_CONFIG_LOCK_MODE": "signed",
    }
    if values.get("dataRoot"):
        overrides["DATA_ROOT"] = values["dataRoot"]

    output = []
    applied = set()
    for line in ENV_TEMPLATE.read_text(encoding="utf-8").splitlines():
        match = re.match(r"^([A-Z][A-Z0-9_]*)=", line)
        if match and match.group(1) in overrides:
            key = match.group(1)
            output.append(f"{key}={overrides[key]}")
            applied.add(key)
        else:
            output.append(line)

    for key, value in overrides.items():
        if key not in applied:
            output.append(f"{key}={value}")

    ENV_FILE.write_text("\n".join(output) + "\n", encoding="utf-8")
    os.chmod(ENV_FILE, 0o600)


def write_license_secret(client_key):
    SECRET_FILE.parent.mkdir(parents=True, exist_ok=True)
    SECRET_FILE.write_text(client_key.strip(), encoding="utf-8")
    os.chmod(SECRET_FILE, 0o600)


# ─────────────────────────── 安装流程 ───────────────────────────


def compose(args, timeout=None):
    """在项目目录执行 docker compose，输出实时写入日志"""
    cmd = [
        "docker",
        "compose",
        "--project-name",
        "servhub",
        "--env-file",
        ".env.production",
    ] + args
    log("$ " + " ".join(cmd))
    process = subprocess.Popen(
        cmd,
        cwd=str(ROOT),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        bufsize=1,
    )
    for line in process.stdout:  # type: ignore[union-attr]
        text = line.rstrip()
        if text:
            log("  " + text)
    code = process.wait(timeout=timeout) if timeout else process.wait()
    if code != 0:
        raise RuntimeError(f"命令执行失败（退出码 {code}）：{' '.join(args)}")


def wait_health(port, deadline_seconds=240):
    url = f"http://127.0.0.1:{port}/api/health"
    start = time.time()
    log(f"等待服务就绪：{url}")
    while time.time() - start < deadline_seconds:
        try:
            with urllib.request.urlopen(url, timeout=3) as response:
                if response.status == 200:
                    log("服务已就绪")
                    return True
        except Exception:  # noqa: BLE001
            pass
        time.sleep(4)
    raise RuntimeError("服务启动超时（超过 4 分钟），请查看日志排查")


def activate_license(port, code):
    url = f"http://127.0.0.1:{port}/api/license/activate"
    payload = json.dumps({"code": code}).encode("utf-8")
    request = urllib.request.Request(
        url,
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    log("调用激活接口…")
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            body = json.loads(response.read().decode("utf-8") or "{}")
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", errors="ignore")
        try:
            message = json.loads(detail).get("message") or detail
        except Exception:  # noqa: BLE001
            message = detail
        raise RuntimeError(f"激活失败：{message}") from error
    except Exception as error:  # noqa: BLE001
        raise RuntimeError(f"激活请求异常：{error}") from error

    data = body.get("data", body)
    if data.get("success") is False:
        raise RuntimeError(f"激活失败：{data.get('message') or '授权服务器拒绝了该激活码'}")
    expires = data.get("expiresAt") or ""
    seats = data.get("seatsLimit")
    log(f"激活成功：席位 {seats}，到期 {expires or '长期'}")
    return {"seatsLimit": seats, "expiresAt": expires, "codeType": data.get("codeType")}


def do_install(values):
    try:
        state["status"] = "running"
        state["started_at"] = time.strftime("%Y-%m-%d %H:%M:%S")

        state["step"] = "写入授权凭据"
        log("① 写入 Client Key（仅本机可读）")
        write_license_secret(values["clientKey"])

        state["step"] = "生成配置"
        log("② 生成 .env.production（数据库密码、JWT 密钥自动随机生成）")
        write_env(values)

        if values.get("dataRoot"):
            state["step"] = "准备数据目录"
            target = Path(values["dataRoot"])
            log(f"③ 准备数据目录：{target}")
            target.mkdir(parents=True, exist_ok=True)
            os.chmod(target, 0o755)
            probe = target / ".write-test"
            probe.write_text("ok", encoding="utf-8")
            probe.unlink()

        state["step"] = "构建镜像"
        log("④ 构建镜像（首次约 3-8 分钟）")
        compose(["build"], timeout=3600)

        state["step"] = "启动服务"
        log("⑤ 启动容器")
        compose(["up", "-d"], timeout=900)

        state["step"] = "等待就绪"
        wait_health(values["httpPort"])

        state["step"] = "激活授权"
        activation = {}
        try:
            activation = activate_license(values["httpPort"], values["licenseCode"])
        except RuntimeError as error:
            # 激活失败不阻断安装：容器已跑起来，可在系统设置里重试
            log(str(error))
            log("安装已完成，但授权未激活；可登录后在「设置 → 授权管理」重新激活")
            activation = {"error": str(error)}

        state["result"] = {
            "url": values["publicUrl"],
            "adminUsername": values["adminUsername"],
            "adminPassword": values["adminPassword"],
            "dataRoot": values.get("dataRoot") or "",
            "activation": activation,
        }
        state["step"] = "完成"
        state["status"] = "done"
        state["finished_at"] = time.strftime("%Y-%m-%d %H:%M:%S")
        log("全部完成")
    except Exception as error:  # noqa: BLE001
        state["status"] = "failed"
        state["step"] = "失败"
        state["finished_at"] = time.strftime("%Y-%m-%d %H:%M:%S")
        log(f"安装失败：{error}")


# ─────────────────────────── HTTP 服务 ───────────────────────────


class Handler(BaseHTTPRequestHandler):
    server_version = "ServHubInstaller/1.0"

    def log_message(self, *_args):  # 静默访问日志，避免刷屏
        return

    def _send(self, status, payload, content_type="application/json; charset=utf-8"):
        body = payload if isinstance(payload, bytes) else json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _authorized(self):
        token = self.headers.get("X-Install-Token", "")
        return secrets.compare_digest(token, TOKEN)

    def do_GET(self):  # noqa: N802
        path = self.path.split("?")[0]
        if path in ("/", "/index.html"):
            index = PUBLIC_DIR / "index.html"
            if not index.exists():
                return self._send(500, {"message": "缺少安装界面文件"})
            return self._send(200, index.read_bytes(), "text/html; charset=utf-8")
        if path == "/api/check":
            return self._send(200, check_environment())
        if path == "/api/state":
            with lock:
                return self._send(
                    200,
                    {
                        "status": state["status"],
                        "step": state["step"],
                        "logs": state["logs"][-400:],
                        "result": state["result"],
                        "startedAt": state["started_at"],
                        "finishedAt": state["finished_at"],
                    },
                )
        return self._send(404, {"message": "接口不存在"})

    def do_POST(self):  # noqa: N802
        path = self.path.split("?")[0]
        if not self._authorized():
            return self._send(401, {"message": "安装令牌无效，请使用终端打印的完整地址打开"})
        if path != "/api/install":
            return self._send(404, {"message": "接口不存在"})

        length = int(self.headers.get("Content-Length") or 0)
        try:
            payload = json.loads(self.rfile.read(length) or b"{}")
        except json.JSONDecodeError:
            return self._send(400, {"message": "请求格式错误"})

        if state["status"] == "running":
            return self._send(409, {"message": "安装正在进行，请稍候"})
        if ENV_FILE.exists() and not payload.get("overwrite"):
            return self._send(409, {"message": "检测到已安装实例（存在 .env.production），请先备份或确认覆盖"})

        required = ["clientKey", "licenseCode", "adminUsername", "adminPassword", "adminEmail", "httpPort", "embedPort", "publicUrl"]
        missing = [key for key in required if not str(payload.get(key) or "").strip()]
        if missing:
            return self._send(400, {"message": f"缺少必填项：{', '.join(missing)}"})
        if len(payload["adminPassword"]) < 8:
            return self._send(400, {"message": "管理员密码至少 8 位"})
        if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", payload["adminEmail"]):
            return self._send(400, {"message": "管理员邮箱格式不正确"})
        if not port_free(int(payload["httpPort"])):
            return self._send(400, {"message": f"端口 {payload['httpPort']} 已被占用，请换一个"})
        if not port_free(int(payload["embedPort"])):
            return self._send(400, {"message": f"嵌入代理端口 {payload['embedPort']} 已被占用，请换一个"})

        with lock:
            state.update(
                status="running",
                step="准备开始",
                logs=[],
                result=None,
                started_at=None,
                finished_at=None,
            )
        threading.Thread(target=do_install, args=(payload,), daemon=True).start()
        return self._send(202, {"message": "已开始安装"})


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=int(os.environ.get("INSTALLER_PORT", "8099")))
    parser.add_argument("--host", default="0.0.0.0")
    args = parser.parse_args()

    if not ENV_TEMPLATE.exists():
        print(f"[错误] 找不到 {ENV_TEMPLATE}，请在项目根目录运行", file=sys.stderr)
        sys.exit(1)

    server = ThreadingHTTPServer((args.host, args.port), Handler)
    lan_ip = detect_lan_ip()
    print("=" * 64)
    print("  客策 ServHub · 可视化安装向导已启动")
    suffix = "" if args.port == 80 else f":{args.port}"
    print(f"  请在浏览器打开： http://{lan_ip}{suffix}/?token={TOKEN}")
    print(f"  本机访问：       http://127.0.0.1{suffix}/?token={TOKEN}")
    print("  安装完成后按 Ctrl+C 关闭向导（容器会继续运行）")
    print("=" * 64)
    sys.stdout.flush()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已关闭安装向导")
        server.shutdown()


if __name__ == "__main__":
    main()
