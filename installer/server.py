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


def inspect_build_profile():
    """发布包必须带签名的构建产物档案，缺失或未签名会在生产环境触发配置锁"""
    path = ROOT / "config" / "build-profile.json"
    if not path.exists():
        return {"present": False, "signed": False, "fileCount": 0, "generatedAt": ""}
    try:
        document = json.loads(path.read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001
        return {"present": False, "signed": False, "fileCount": 0, "generatedAt": ""}
    return {
        "present": True,
        "signed": bool(document.get("signature")),
        "fileCount": int(document.get("fileCount") or 0),
        "generatedAt": str(document.get("generatedAt") or ""),
    }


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
        "buildProfile": inspect_build_profile(),
        "defaultPorts": {"http": 8090, "embed": 8091},
        "portsFree": {"8090": port_free(8090), "8091": port_free(8091)},
        "suggestedUrl": f"http://{lan_ip}:8090",
    }


# ─────────────────────────── 配置文件生成 ───────────────────────────


WEAK_ADMIN_PASSWORDS = {
    '12345678', '123456789', '1234567890', 'password', 'password1', 'password123',
    'admin123', 'admin1234', 'admin@123', 'admin@1234', 'admin@123456', 'qwerty123',
    'abc12345', '88888888', '11111111', 'a1234567', 'p@ssw0rd',
}


def validate_admin_password(password, username, email):
    """与后端口令策略保持一致：8-128 位、四类字符至少三类、不含用户名/邮箱前缀、无弱口令与连续重复。"""
    value = str(password or '')
    if len(value) < 8:
        return '管理员密码至少 8 位'
    if len(value) > 128:
        return '管理员密码最多 128 位'
    if re.search(r'\s', value):
        return '密码不能包含空格等空白字符'
    if value.lower() in WEAK_ADMIN_PASSWORDS:
        return '密码过于简单，请更换更复杂的密码'
    classes = sum([
        bool(re.search(r'[a-z]', value)),
        bool(re.search(r'[A-Z]', value)),
        bool(re.search(r'[0-9]', value)),
        bool(re.search(r'[^a-zA-Z0-9]', value)),
    ])
    if classes < 3:
        return '密码需至少 8 位，且包含大写字母、小写字母、数字、特殊字符中的至少三类'
    lowered = value.lower()
    account = str(username or '').strip().lower()
    if len(account) >= 3 and account in lowered:
        return '密码不能包含用户名'
    email_local = str(email or '').split('@')[0].strip().lower()
    if len(email_local) >= 3 and email_local in lowered:
        return '密码不能包含邮箱账号名'
    if re.search(r'(.)\1{3,}', value):
        return '密码不能包含连续 4 位及以上相同字符'
    return ''


ENV_SECRET_KEYS = (
    "POSTGRES_PASSWORD",
    "JWT_ACCESS_SECRET",
    "JWT_REFRESH_SECRET",
    "MAIL_CONFIG_SECRET",
    "TWO_FACTOR_SECRET",
    "CONFIG_ENCRYPTION_SECRET",
    "EMBED_PROXY_SECRET",
)
ENV_PLACEHOLDERS = {
    "",
    "replace_with_a_long_random_password",
    "replace_with_a_strong_admin_password",
    "replace_with_32_char_random_secret",
    "change_me",
}


# ── 域登录（AD / LDAP）：安装向导可选配置，写入 .env.production 的同名 DOMAIN_* 变量 ──
DOMAIN_ENV_KEYS = (
    "DOMAIN_LOGIN_ENABLED",
    "DOMAIN_LOGIN_PROVIDER",
    "DOMAIN_BUILTIN_BASE_DN",
    "DOMAIN_BUILTIN_BIND_DN",
    "DOMAIN_BUILTIN_BIND_PASSWORD",
    "DOMAIN_BUILTIN_USERS_OU",
    "DOMAIN_LDAP_HOST",
    "DOMAIN_LDAP_PORT",
    "DOMAIN_LDAP_SECURITY",
    "DOMAIN_LDAP_BASE_DN",
    "DOMAIN_LDAP_BIND_DN",
    "DOMAIN_LDAP_BIND_PASSWORD",
    "DOMAIN_LDAP_USER_FILTER",
    "DOMAIN_LDAP_ATTR_USERNAME",
    "DOMAIN_LDAP_ATTR_DISPLAY_NAME",
    "DOMAIN_LDAP_ATTR_EMAIL",
    "DOMAIN_LOGIN_DOMAIN",
    "DOMAIN_LOGIN_AUTO_PROVISION",
    "DOMAIN_LOGIN_ALLOW_LOCAL",
    "DOMAIN_LDAP_TLS_INSECURE",
    "DOMAIN_LDAP_TIMEOUT_MS",
)
DOMAIN_ENV_DEFAULTS = {
    "DOMAIN_LDAP_SECURITY": "none",
    "DOMAIN_LDAP_USER_FILTER": "(sAMAccountName={{username}})",
    "DOMAIN_LDAP_ATTR_USERNAME": "sAMAccountName",
    "DOMAIN_LDAP_ATTR_DISPLAY_NAME": "displayName",
    "DOMAIN_LDAP_ATTR_EMAIL": "mail",
    "DOMAIN_LOGIN_AUTO_PROVISION": "false",
    "DOMAIN_LOGIN_ALLOW_LOCAL": "true",
    "DOMAIN_LDAP_TLS_INSECURE": "false",
    "DOMAIN_LDAP_TIMEOUT_MS": "8000",
}


def truthy(value):
    if isinstance(value, bool):
        return value
    return str(value or "").strip().lower() in ("1", "true", "yes", "on")


def domain_env_overrides(values, existing=None):
    """把安装向导里的域登录选项转成 .env.production 的 DOMAIN_* 键值。

    目录来源（domainProvider）：
      - external：客户自有 AD/LDAP 域控制器，使用 DOMAIN_LDAP_* 参数；
      - builtin ：随安装包内置的 OpenLDAP 目录服务（写入随机绑定密码并开启 builtin-ldap compose profile）。
    关闭域登录时保留已有参数（只把开关写为 false），避免覆盖安装后丢失配置。
    绑定密码留空时沿用已有值；不会写入日志或结果。
    """
    existing = existing or {}
    provider = "builtin" if str(values.get("domainProvider") or "").strip().lower() == "builtin" else "external"
    if not truthy(values.get("domainEnabled")):
        out = {"DOMAIN_LOGIN_ENABLED": "false"}
        for key in DOMAIN_ENV_KEYS[1:]:
            previous = str(existing.get(key) or "").strip()
            if previous:
                out[key] = previous
        previous_profiles = str(existing.get("COMPOSE_PROFILES") or "").strip()
        if previous_profiles:
            out["COMPOSE_PROFILES"] = previous_profiles
        return out

    timeout_raw = str(values.get("domainTimeoutMs") or "").strip()
    if not timeout_raw.isdigit():
        timeout_raw = "8000"
    common = {
        "DOMAIN_LOGIN_ENABLED": "true",
        "DOMAIN_LOGIN_PROVIDER": provider,
        "DOMAIN_LDAP_USER_FILTER": DOMAIN_ENV_DEFAULTS["DOMAIN_LDAP_USER_FILTER"],
        "DOMAIN_LDAP_ATTR_USERNAME": DOMAIN_ENV_DEFAULTS["DOMAIN_LDAP_ATTR_USERNAME"],
        "DOMAIN_LDAP_ATTR_DISPLAY_NAME": DOMAIN_ENV_DEFAULTS["DOMAIN_LDAP_ATTR_DISPLAY_NAME"],
        "DOMAIN_LDAP_ATTR_EMAIL": DOMAIN_ENV_DEFAULTS["DOMAIN_LDAP_ATTR_EMAIL"],
        "DOMAIN_LOGIN_DOMAIN": str(values.get("domainDefaultDomain") or "").strip(),
        "DOMAIN_LOGIN_AUTO_PROVISION": "true" if truthy(values.get("domainAutoProvision")) else "false",
        "DOMAIN_LOGIN_ALLOW_LOCAL": "true" if truthy(values.get("domainAllowLocal", True)) else "false",
        "DOMAIN_LDAP_TIMEOUT_MS": timeout_raw,
    }

    if provider == "builtin":
        base_dn = str(existing.get("DOMAIN_BUILTIN_BASE_DN") or "").strip() or "dc=servhub,dc=local"
        bind_dn = str(existing.get("DOMAIN_BUILTIN_BIND_DN") or "").strip() or ("cn=servhub," + base_dn)
        bind_password = str(existing.get("DOMAIN_BUILTIN_BIND_PASSWORD") or "").strip() or secrets.token_hex(24)
        out = dict(common)
        out.update(
            {
                "DOMAIN_LDAP_USER_FILTER": "(uid={{username}})",
                "DOMAIN_LDAP_ATTR_USERNAME": "uid",
                "DOMAIN_LDAP_ATTR_DISPLAY_NAME": "cn",
                "DOMAIN_LDAP_ATTR_EMAIL": "mail",
                "DOMAIN_BUILTIN_BASE_DN": base_dn,
                "DOMAIN_BUILTIN_BIND_DN": bind_dn,
                "DOMAIN_BUILTIN_BIND_PASSWORD": bind_password,
                "DOMAIN_BUILTIN_USERS_OU": str(existing.get("DOMAIN_BUILTIN_USERS_OU") or "").strip() or "ou=users",
                "COMPOSE_PROFILES": "builtin-ldap",
            }
        )
        # 保留已有外部域控配置，便于安装后在后台切回外部 AD/LDAP
        for key in (
            "DOMAIN_LDAP_HOST",
            "DOMAIN_LDAP_PORT",
            "DOMAIN_LDAP_SECURITY",
            "DOMAIN_LDAP_BASE_DN",
            "DOMAIN_LDAP_BIND_DN",
            "DOMAIN_LDAP_BIND_PASSWORD",
            "DOMAIN_LDAP_TLS_INSECURE",
        ):
            previous = str(existing.get(key) or "").strip()
            if previous:
                out[key] = previous
        return out

    # external：客户自有 AD/LDAP
    security = str(values.get("domainSecurity") or "none").strip().lower()
    if security not in ("none", "starttls", "ldaps"):
        security = "none"
    bind_password = str(values.get("domainBindPassword") or "")
    if not bind_password.strip():
        bind_password = str(existing.get("DOMAIN_LDAP_BIND_PASSWORD") or "")
    out = dict(common)
    out.update(
        {
            "DOMAIN_LOGIN_PROVIDER": "external",
            "DOMAIN_LDAP_HOST": str(values.get("domainHost") or "").strip(),
            "DOMAIN_LDAP_PORT": str(values.get("domainPort") or "").strip(),
            "DOMAIN_LDAP_SECURITY": security,
            "DOMAIN_LDAP_BASE_DN": str(values.get("domainBaseDn") or "").strip(),
            "DOMAIN_LDAP_BIND_DN": str(values.get("domainBindDn") or "").strip(),
            "DOMAIN_LDAP_BIND_PASSWORD": bind_password,
            "DOMAIN_LDAP_USER_FILTER": str(values.get("domainUserFilter") or "").strip()
            or DOMAIN_ENV_DEFAULTS["DOMAIN_LDAP_USER_FILTER"],
            "DOMAIN_LDAP_ATTR_USERNAME": str(existing.get("DOMAIN_LDAP_ATTR_USERNAME") or "").strip()
            or DOMAIN_ENV_DEFAULTS["DOMAIN_LDAP_ATTR_USERNAME"],
            "DOMAIN_LDAP_ATTR_DISPLAY_NAME": str(existing.get("DOMAIN_LDAP_ATTR_DISPLAY_NAME") or "").strip()
            or DOMAIN_ENV_DEFAULTS["DOMAIN_LDAP_ATTR_DISPLAY_NAME"],
            "DOMAIN_LDAP_ATTR_EMAIL": str(existing.get("DOMAIN_LDAP_ATTR_EMAIL") or "").strip()
            or DOMAIN_ENV_DEFAULTS["DOMAIN_LDAP_ATTR_EMAIL"],
            "DOMAIN_LDAP_TLS_INSECURE": "true" if truthy(values.get("domainTlsInsecure")) else "false",
        }
    )
    previous_profiles = str(existing.get("COMPOSE_PROFILES") or "").strip()
    out["COMPOSE_PROFILES"] = "" if previous_profiles == "builtin-ldap" else previous_profiles
    # 保留已有内置目录参数，后续切到内置目录无需重新生成
    for key in (
        "DOMAIN_BUILTIN_BASE_DN",
        "DOMAIN_BUILTIN_BIND_DN",
        "DOMAIN_BUILTIN_BIND_PASSWORD",
        "DOMAIN_BUILTIN_USERS_OU",
    ):
        previous = str(existing.get(key) or "").strip()
        if previous:
            out[key] = previous
    return out


def read_env_file(path=None):
    """读取已有 .env.production 键值（忽略注释与空行）"""
    target = path or ENV_FILE
    result = {}
    if not target.exists():
        return result
    try:
        for line in target.read_text(encoding="utf-8").splitlines():
            text = line.strip()
            if not text or text.startswith("#") or "=" not in text:
                continue
            key, value = text.split("=", 1)
            key = key.strip()
            if re.match(r"^[A-Z][A-Z0-9_]*$", key):
                result[key] = value.strip()
    except OSError:
        return {}
    return result


def write_env(values, existing=None):
    """基于 .env.example 生成 .env.production，保留注释与未覆盖项。

    覆盖已有安装时：数据库密码、JWT、两步验证、凭据加密与嵌入代理密钥沿用旧值，
    避免 .env.production 重建后数据库密码 / 登录会话 / 加密数据全部失效；
    其他已有自定义项（不在模板覆盖列表中的）也会保留。
    """
    if not ENV_TEMPLATE.exists():
        raise RuntimeError("缺少 .env.example，请确认项目文件完整")
    existing = existing or {}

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
        "TWO_FACTOR_SECRET": random_hex(32),
        "CONFIG_ENCRYPTION_SECRET": random_hex(32),
        "EMBED_PROXY_SECRET": random_hex(32),
        "PASSWORD_EXPIRY_DAYS": "90",
        "DOCKER_LOG_MAX_SIZE": "100m",
        "DOCKER_LOG_MAX_FILES": "20",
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
    elif existing.get("DATA_ROOT"):
        overrides["DATA_ROOT"] = existing["DATA_ROOT"]

    # 覆盖已有安装：关键密钥沿用旧值（仅在旧值有效时），否则重新生成
    for key in ENV_SECRET_KEYS:
        previous = str(existing.get(key) or "").strip()
        if previous and previous not in ENV_PLACEHOLDERS and len(previous) >= 16:
            overrides[key] = previous

    # 域登录（AD / LDAP）配置：未启用时也会写回已有值，防止覆盖安装丢失域控参数
    overrides.update(domain_env_overrides(values, existing))

    output = []
    applied = set()
    template_keys = set()
    for line in ENV_TEMPLATE.read_text(encoding="utf-8").splitlines():
        match = re.match(r"^([A-Z][A-Z0-9_]*)=", line)
        if match:
            key = match.group(1)
            template_keys.add(key)
        if match and match.group(1) in overrides:
            key = match.group(1)
            output.append(f"{key}={overrides[key]}")
            applied.add(key)
        else:
            output.append(line)

    for key, value in overrides.items():
        if key not in applied:
            output.append(f"{key}={value}")

    # 保留已有环境文件里模板之外的自定义配置项（例如 SMTP、遥测开关、日志参数）
    for key, value in existing.items():
        if key in template_keys or key in overrides or key == "LICENSE_CLIENT_KEY":
            continue
        if not re.match(r"^[A-Z][A-Z0-9_]*$", key):
            continue
        if not value or value in ENV_PLACEHOLDERS:
            continue
        output.append(f"{key}={value}")

    ENV_FILE.write_text("\n".join(output) + "\n", encoding="utf-8")
    os.chmod(ENV_FILE, 0o600)


def write_license_secret(client_key):
    SECRET_FILE.parent.mkdir(parents=True, exist_ok=True)
    os.chmod(SECRET_FILE.parent, 0o700)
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


def apply_language_setting(language):
    """把安装时选择的界面语言写入实例设置（site.language），供前端默认语言读取。"""
    value = "en-US" if language == "en-US" else "zh-CN"
    script = (
        "const {PrismaClient}=require('@prisma/client');"
        "const p=new PrismaClient();"
        "(async()=>{await p.setting.upsert({"
        "where:{tenantId_key:{tenantId:'_default',key:'site.language'}},"
        "create:{tenantId:'_default',key:'site.language',value:process.env.SERVHUB_DEFAULT_LANGUAGE,type:'string'},"
        "update:{value:process.env.SERVHUB_DEFAULT_LANGUAGE,type:'string'}"
        "});await p.$disconnect();})().catch(e=>{console.error(e);process.exit(1);});"
    )
    log(f"设置系统默认界面语言：{value}")
    compose(
        ["exec", "-T", "-e", f"SERVHUB_DEFAULT_LANGUAGE={value}", "backend", "node", "-e", script],
        timeout=60,
    )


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


def write_release_marker():
    """在 data 卷写入权利人发布标记：后端启动校验产物时若发现档案不一致，凭此标记放行一次。
    标记内容为写入时间戳（毫秒），后端校验时要求不超过 10 分钟，过期或不存在则按篡改锁定。"""
    script = (
        "const fs=require('fs');"
        "const dir='/app/data';"
        "fs.mkdirSync(dir,{recursive:true});"
        "fs.writeFileSync(dir+'/license-release-marker',String(Date.now()),{mode:0o600});"
    )
    compose(["run", "--rm", "--no-deps", "-e", "PRISMA_SCHEMA_SYNC=off", "backend", "node", "-e", script], timeout=120)
    log("已写入权利人发布标记，本次启动产物变化不触发配置锁")


def verify_build_profile(port):
    """核对镜像内构建产物与签名档案是否一致：不一致时生产环境会进入配置锁"""
    url = f"http://127.0.0.1:{port}/api/license/status"
    try:
        with urllib.request.urlopen(url, timeout=10) as response:
            body = json.loads(response.read().decode("utf-8") or "{}")
    except Exception as error:  # noqa: BLE001
        return {"status": "unknown", "message": str(error)}
    data = body.get("data", body)
    status = str(data.get("status") or "")
    if status == "config_locked":
        log("警告：服务已进入授权配置锁，构建产物与 config/build-profile.json 档案不一致")
        log("请重新执行 npm run build 后用 scripts/sync-build-profile.cjs 重签档案再安装")
        return {"status": "config_locked"}
    return {"status": status or "ok"}


def do_install(values):
    try:
        state["status"] = "running"
        state["started_at"] = time.strftime("%Y-%m-%d %H:%M:%S")
        had_env_file = ENV_FILE.exists()
        existing_env = read_env_file()
        existing_database = has_database_volume()

        state["step"] = "写入授权凭据"
        client_key = str(values.get("clientKey") or "").strip()
        license_code = str(values.get("licenseCode") or "").strip()
        if client_key:
            log("① 写入 Client Key（仅本机可读）")
            write_license_secret(client_key)
        else:
            # 开源免费版：仍写入占位密钥保证 compose 密钥挂载可用，后端检测不匹配时按免费版（10 账号）运行
            log("① 未填写 Client Key：以开源免费版运行（10 个有效账号以内永久免费，不支持 OEM 贴牌、协议与版权文本修改，每账号同时在线设备数固定 1 台）")
            write_license_secret("SERVHUB-FREE-EDITION")
        values["clientKey"] = client_key
        values["licenseCode"] = license_code

        state["step"] = "生成配置"
        profile = inspect_build_profile()
        if not profile.get("present") or not profile.get("signed"):
            log("警告：缺少已签名的 config/build-profile.json，生产环境会触发授权配置锁")
        log(
            "② 生成 .env.production（数据库密码、JWT、2FA 与凭据加密密钥自动随机生成；覆盖已有安装时保留原密钥）"
            if had_env_file
            else "② 生成 .env.production（数据库密码、JWT、2FA 与凭据加密密钥自动随机生成）"
        )
        write_env(values, existing_env if had_env_file else None)
        if truthy(values.get("domainEnabled")):
            if str(values.get("domainProvider") or "external") == "builtin":
                log(
                    "   域登录已启用：内置 OpenLDAP 目录服务（容器内网 ldap:389），默认登录域 %s；"
                    "可在系统设置 → 域登录中添加目录用户或切换为外部 AD/LDAP"
                    % (str(values.get("domainDefaultDomain") or "").strip() or "未设置")
                )
            else:
                log(
                    "   域登录已启用：域控制器 %s（%s），默认登录域 %s；检索账号密码已写入配置，不在此显示"
                    % (
                        str(values.get("domainHost") or "").strip(),
                        str(values.get("domainSecurity") or "none").strip(),
                        str(values.get("domainDefaultDomain") or "").strip() or "未设置",
                    )
                )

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

        state["step"] = "写入发布标记"
        write_release_marker()

        state["step"] = "启动服务"
        log("⑤ 启动容器")
        compose(["up", "-d"], timeout=900)

        state["step"] = "等待就绪"
        wait_health(values["httpPort"])

        state["step"] = "核对构建产物档案"
        profile_status = verify_build_profile(values["httpPort"])
        log(f"构建产物档案核对：{profile_status.get('status')}")

        state["step"] = "应用界面语言"
        try:
            apply_language_setting(values.get("language") or "zh-CN")
        except Exception as error:  # noqa: BLE001
            log(f"警告：界面语言设置写入失败（默认仍为简体中文）：{error}")

        state["step"] = "激活授权"
        activation = {}
        if license_code and client_key:
            try:
                activation = activate_license(values["httpPort"], license_code)
            except RuntimeError as error:
                # 激活失败不阻断安装：容器已跑起来，可在系统设置里重试
                log(str(error))
                log("安装已完成，但商业授权未激活；可登录后在「设置 → 授权管理」重新激活")
                activation = {"error": str(error)}
        else:
            activation = {"mode": "free", "seatsLimit": 10}
            log("未填写授权码：已按开源免费版完成安装（10 个有效账号以内永久免费，不支持 OEM 贴牌、协议与版权文本修改，每账号同时在线设备数固定 1 台）")

        state["result"] = {
            "url": values["publicUrl"],
            "adminUsername": values.get("adminUsername") or "",
            "adminPassword": values.get("adminPassword") or "",
            "dataRoot": values.get("dataRoot") or "",
            "existingDatabase": existing_database,
            "activation": activation,
            "buildProfile": profile_status,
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

        # 授权信息为可选项：两项都留空时按开源免费版安装（10 个有效账号以内永久免费）
        required = ["adminUsername", "adminPassword", "adminEmail", "httpPort", "embedPort", "publicUrl"]
        missing = [key for key in required if not str(payload.get(key) or "").strip()]
        if missing:
            return self._send(400, {"message": f"缺少必填项：{', '.join(missing)}"})
        client_key_value = str(payload.get("clientKey") or "").strip()
        license_code_value = str(payload.get("licenseCode") or "").strip()
        if bool(client_key_value) != bool(license_code_value):
            return self._send(400, {"message": "激活商业授权需要同时填写 Client Key 与授权码；仅使用免费版请两项都留空"})
        if client_key_value and len(client_key_value) < 8:
            return self._send(400, {"message": "Client Key 看起来不完整"})
        if license_code_value and len(license_code_value) > 200:
            return self._send(400, {"message": "授权码长度不正确"})
        admin_username = str(payload.get("adminUsername") or "").strip()
        if len(admin_username) < 2 or len(admin_username) > 50 or re.search(r"\s", admin_username):
            return self._send(400, {"message": "管理员账号需为 2-50 位且不能包含空格"})
        password_error = validate_admin_password(
            payload.get("adminPassword"),
            admin_username,
            payload.get("adminEmail"),
        )
        if password_error:
            return self._send(400, {"message": password_error})
        admin_email = str(payload.get("adminEmail") or "").strip()
        if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", admin_email):
            return self._send(400, {"message": "管理员邮箱格式不正确"})
        public_url = str(payload.get("publicUrl") or "").strip().rstrip("/")
        if not re.match(r"^https?://[^\s/]+(?:[/?#][^\s]*)?$", public_url):
            return self._send(400, {"message": "访问地址需以 http:// 或 https:// 开头，例如 https://example.com"})
        try:
            http_port = int(str(payload.get("httpPort")).strip())
            embed_port = int(str(payload.get("embedPort")).strip())
        except (TypeError, ValueError):
            return self._send(400, {"message": "端口必须是数字"})
        if not (1 <= http_port <= 65535) or not (1 <= embed_port <= 65535):
            return self._send(400, {"message": "端口范围应为 1-65535"})
        if http_port == embed_port:
            return self._send(400, {"message": "网站端口与嵌入代理端口不能相同"})
        if not port_free(http_port):
            return self._send(400, {"message": f"端口 {http_port} 已被占用，请换一个"})
        if not port_free(embed_port):
            return self._send(400, {"message": f"嵌入代理端口 {embed_port} 已被占用，请换一个"})
        data_root = str(payload.get("dataRoot") or "").strip()
        if data_root:
            if not data_root.startswith("/") or data_root in ("/", "/opt", "/root", "/etc", "/usr", "/var", "/tmp"):
                return self._send(400, {"message": "数据目录必须是独立目录的绝对路径（如 /data/servhub-data）"})
            if not os.path.isdir(data_root):
                try:
                    os.makedirs(data_root, exist_ok=True)
                except OSError as error:
                    return self._send(400, {"message": f"无法创建数据目录：{error}"})
            if not os.access(data_root, os.W_OK):
                return self._send(400, {"message": f"数据目录不可写：{data_root}"})
        language = str(payload.get("language") or "zh-CN").strip()
        if language not in ("zh-CN", "en-US"):
            return self._send(400, {"message": "语言设置不合法，仅支持 zh-CN / en-US"})
        payload["language"] = language
        if truthy(payload.get("domainEnabled")):
            domain_provider = str(payload.get("domainProvider") or "external").strip().lower()
            if domain_provider not in ("external", "builtin"):
                domain_provider = "external"
            payload["domainProvider"] = domain_provider
            domain_timeout_raw = str(payload.get("domainTimeoutMs") or "").strip()
            if domain_timeout_raw and (not domain_timeout_raw.isdigit() or not (1000 <= int(domain_timeout_raw) <= 60000)):
                return self._send(400, {"message": "域控超时时间应为 1000-60000 毫秒"})
            payload["domainTimeoutMs"] = domain_timeout_raw or "8000"
            payload["domainDefaultDomain"] = str(payload.get("domainDefaultDomain") or "").strip()
            if domain_provider == "builtin":
                # 内置 OpenLDAP：连接参数由安装器自动生成，无需填写外部域控字段
                payload["domainEnabled"] = True
            else:
                domain_host = str(payload.get("domainHost") or "").strip()
                domain_base_dn = str(payload.get("domainBaseDn") or "").strip()
                domain_security = str(payload.get("domainSecurity") or "none").strip().lower()
                if not domain_host:
                    return self._send(400, {"message": "启用域登录时必须填写域控制器地址"})
                if not domain_base_dn:
                    return self._send(400, {"message": "启用域登录时必须填写 Base DN（如 dc=corp,dc=example,dc=com）"})
                if domain_security not in ("none", "starttls", "ldaps"):
                    return self._send(400, {"message": "域登录连接方式仅支持 none / starttls / ldaps"})
                domain_port_raw = str(payload.get("domainPort") or "").strip()
                if domain_port_raw and (not domain_port_raw.isdigit() or not (1 <= int(domain_port_raw) <= 65535)):
                    return self._send(400, {"message": "域控制器端口应为 1-65535 的数字"})
                domain_bind_dn = str(payload.get("domainBindDn") or "").strip()
                domain_bind_password = str(payload.get("domainBindPassword") or "")
                existing_bind_password = str(read_env_file().get("DOMAIN_LDAP_BIND_PASSWORD") or "")
                if domain_bind_dn and not domain_bind_password.strip() and not existing_bind_password:
                    return self._send(400, {"message": "填写了域检索账号时需同时填写检索密码"})
                payload["domainEnabled"] = True
                payload["domainHost"] = domain_host
                payload["domainBaseDn"] = domain_base_dn
                payload["domainSecurity"] = domain_security
                payload["domainPort"] = domain_port_raw
                payload["domainBindDn"] = domain_bind_dn
                payload["domainBindPassword"] = domain_bind_password if domain_bind_password.strip() else existing_bind_password
        else:
            payload["domainEnabled"] = False
        payload["adminUsername"] = admin_username
        payload["adminEmail"] = admin_email
        payload["publicUrl"] = public_url
        payload["httpPort"] = http_port
        payload["embedPort"] = embed_port
        payload["dataRoot"] = data_root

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
