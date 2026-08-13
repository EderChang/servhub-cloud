#!/usr/bin/env python3
"""Render the ServHub installation Markdown manual as a self-contained HTML file."""

from __future__ import annotations

import html
import re
import sys
from pathlib import Path


def inline(text: str) -> str:
    escaped = html.escape(text, quote=False)
    code_parts: list[str] = []

    def save_code(match: re.Match[str]) -> str:
        code_parts.append(f"<code>{match.group(1)}</code>")
        return f"\x00CODE{len(code_parts) - 1}\x00"

    escaped = re.sub(r"`([^`]+)`", save_code, escaped)
    escaped = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", escaped)
    escaped = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", r'<a href="\2">\1</a>', escaped)
    for index, value in enumerate(code_parts):
        escaped = escaped.replace(f"\x00CODE{index}\x00", value)
    return escaped


def is_table_separator(line: str) -> bool:
    cells = [cell.strip() for cell in line.strip().strip("|").split("|")]
    return bool(cells) and all(re.fullmatch(r":?-{3,}:?", cell) for cell in cells)


def table_cells(line: str) -> list[str]:
    return [cell.strip() for cell in line.strip().strip("|").split("|")]


def render_markdown(markdown: str) -> tuple[str, list[tuple[int, str, str]]]:
    lines = markdown.splitlines()
    output: list[str] = []
    toc: list[tuple[int, str, str]] = []
    heading_ids: dict[str, int] = {}
    index = 0
    list_type: str | None = None

    def close_list() -> None:
        nonlocal list_type
        if list_type:
            output.append(f"</{list_type}>")
            list_type = None

    while index < len(lines):
        raw = lines[index]
        stripped = raw.strip()

        if not stripped:
            close_list()
            index += 1
            continue

        if stripped.startswith("```"):
            close_list()
            language = stripped[3:].strip()
            code_lines: list[str] = []
            index += 1
            while index < len(lines) and not lines[index].strip().startswith("```"):
                code_lines.append(lines[index])
                index += 1
            index += 1
            language_class = f' class="language-{html.escape(language)}"' if language else ""
            output.append(
                '<div class="code-wrap"><button class="copy-button" type="button">复制</button>'
                f"<pre><code{language_class}>{html.escape(chr(10).join(code_lines))}</code></pre></div>"
            )
            continue

        heading = re.match(r"^(#{1,6})\s+(.+)$", stripped)
        if heading:
            close_list()
            level = len(heading.group(1))
            title = heading.group(2).strip()
            base = re.sub(r"[^0-9A-Za-z\u4e00-\u9fff]+", "-", title).strip("-") or "section"
            heading_ids[base] = heading_ids.get(base, 0) + 1
            anchor = base if heading_ids[base] == 1 else f"{base}-{heading_ids[base]}"
            output.append(f'<h{level} id="{anchor}">{inline(title)}</h{level}>')
            if level <= 3:
                toc.append((level, title, anchor))
            index += 1
            continue

        if stripped == "---":
            close_list()
            output.append("<hr>")
            index += 1
            continue

        if stripped.startswith(">"):
            close_list()
            quoted: list[str] = []
            while index < len(lines) and lines[index].strip().startswith(">"):
                quoted.append(lines[index].strip()[1:].strip())
                index += 1
            output.append(f'<blockquote>{"<br>".join(inline(item) for item in quoted)}</blockquote>')
            continue

        if "|" in stripped and index + 1 < len(lines) and is_table_separator(lines[index + 1]):
            close_list()
            headers = table_cells(stripped)
            index += 2
            rows: list[list[str]] = []
            while index < len(lines) and "|" in lines[index] and lines[index].strip():
                rows.append(table_cells(lines[index]))
                index += 1
            output.append('<div class="table-scroll"><table><thead><tr>')
            output.extend(f"<th>{inline(cell)}</th>" for cell in headers)
            output.append("</tr></thead><tbody>")
            for row in rows:
                output.append("<tr>")
                for column in range(len(headers)):
                    value = row[column] if column < len(row) else ""
                    output.append(f"<td>{inline(value)}</td>")
                output.append("</tr>")
            output.append("</tbody></table></div>")
            continue

        unordered = re.match(r"^[-*]\s+(.+)$", stripped)
        ordered = re.match(r"^\d+\.\s+(.+)$", stripped)
        if unordered or ordered:
            desired = "ul" if unordered else "ol"
            if list_type != desired:
                close_list()
                output.append(f"<{desired}>")
                list_type = desired
            value = unordered.group(1) if unordered else ordered.group(1)
            output.append(f"<li>{inline(value)}</li>")
            index += 1
            continue

        close_list()
        paragraph = [stripped]
        index += 1
        while index < len(lines):
            candidate = lines[index].strip()
            if (
                not candidate
                or candidate.startswith("```")
                or candidate.startswith("#")
                or candidate.startswith(">")
                or candidate == "---"
                or re.match(r"^[-*]\s+", candidate)
                or re.match(r"^\d+\.\s+", candidate)
                or ("|" in candidate and index + 1 < len(lines) and is_table_separator(lines[index + 1]))
            ):
                break
            paragraph.append(candidate)
            index += 1
        output.append(f"<p>{inline(' '.join(paragraph))}</p>")

    close_list()
    return "\n".join(output), toc


def build_toc(toc: list[tuple[int, str, str]]) -> str:
    items = []
    for level, title, anchor in toc:
        if level == 1:
            continue
        items.append(f'<a class="toc-l{level}" href="#{anchor}">{html.escape(title)}</a>')
    return "\n".join(items)


def page_template(content: str, toc_html: str) -> str:
    return f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>客策 ServHub 私有仓库安装与故障排查手册</title>
<style>
:root{{--bg:#f5f5f7;--paper:#fff;--text:#1d1d1f;--muted:#6e6e73;--border:#d2d2d7;--soft:#e8e8ed;--blue:#0071e3;--blue-soft:#f0f7ff;--green:#16803c;--green-soft:#eef8f1;--orange:#9a6700;--orange-soft:#fff8e6;--red:#d70015;--red-soft:#fff1f2}}
*{{box-sizing:border-box}}
html{{scroll-behavior:smooth;background:var(--bg)}}
body{{margin:0;color:var(--text);background:var(--bg);font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC","Helvetica Neue",Arial,sans-serif;-webkit-font-smoothing:antialiased}}
a{{color:var(--blue);text-decoration:none}} a:hover{{text-decoration:underline}}
.toolbar{{position:fixed;right:24px;bottom:24px;z-index:20;display:flex;gap:8px}}
.toolbar button{{border:1px solid var(--border);border-radius:10px;background:#fff;color:var(--text);padding:10px 14px;box-shadow:0 8px 24px rgba(0,0,0,.08);cursor:pointer}}
.layout{{width:min(1480px,100%);margin:0 auto;display:grid;grid-template-columns:260px minmax(0,1fr);gap:28px;padding:28px}}
.sidebar{{position:sticky;top:28px;height:calc(100vh - 56px);overflow:auto;border:1px solid rgba(0,0,0,.08);border-radius:18px;background:#fff;padding:22px}}
.sidebar .logo{{width:36px;height:36px;display:grid;place-items:center;border-radius:10px;background:#1d1d1f;color:#fff;font-weight:700;margin-bottom:18px}}
.sidebar h2{{font-size:15px;margin:0 0 6px}} .sidebar p{{font-size:12px;color:var(--muted);line-height:1.6;margin:0 0 18px}}
.toc{{display:flex;flex-direction:column;gap:3px}} .toc a{{display:block;padding:7px 9px;border-radius:8px;color:var(--muted);font-size:12px;line-height:1.35}}
.toc a:hover{{background:var(--bg);color:var(--text);text-decoration:none}} .toc-l3{{padding-left:20px!important;font-size:11px!important}}
.content{{min-width:0}}
.quick-guide{{width:1120px;max-width:100%;min-height:1480px;margin:0 auto 28px;background:#fff;border:1px solid rgba(0,0,0,.08);border-radius:26px;padding:58px;box-shadow:0 18px 50px rgba(0,0,0,.08)}}
.q-brand{{display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid var(--soft);padding-bottom:28px;margin-bottom:36px}}
.q-brand-left{{display:flex;align-items:center;gap:14px}} .q-mark{{width:46px;height:46px;border-radius:13px;display:grid;place-items:center;background:#1d1d1f;color:#fff;font-size:20px;font-weight:700}}
.q-brand h1{{font-size:22px;margin:0;letter-spacing:-.02em}} .q-version{{font-size:12px;color:var(--muted)}}
.q-kicker{{color:var(--blue);font-size:14px;font-weight:600;margin-bottom:10px}}
.q-title{{font-size:48px;line-height:1.08;letter-spacing:-.045em;margin:0 0 16px;max-width:850px}}
.q-lead{{font-size:17px;color:var(--muted);line-height:1.7;max-width:850px;margin:0 0 36px}}
.q-grid{{display:grid;grid-template-columns:1.12fr .88fr;gap:18px;margin-bottom:18px}}
.q-card{{border:1px solid var(--soft);border-radius:18px;padding:24px;background:#fff}} .q-card.soft{{background:#fbfbfd}}
.q-card h3{{font-size:17px;margin:0 0 16px}} .q-steps{{display:grid;grid-template-columns:1fr 1fr;gap:12px}}
.q-step{{display:flex;gap:11px;align-items:flex-start;padding:13px;border-radius:12px;background:var(--bg)}} .q-num{{width:25px;height:25px;flex:0 0 auto;display:grid;place-items:center;border-radius:50%;background:var(--blue);color:#fff;font-size:12px;font-weight:650}}
.q-step b{{display:block;font-size:13px;margin-bottom:3px}} .q-step span{{font-size:11px;color:var(--muted);line-height:1.45}}
.q-files{{display:grid;gap:8px}} .q-file{{font-family:"SFMono-Regular",Consolas,monospace;font-size:11px;padding:10px;border:1px solid var(--soft);border-radius:9px;background:#fff;word-break:break-all}}
.q-errors{{display:grid;grid-template-columns:repeat(2,1fr);gap:10px}} .q-error{{padding:14px;border:1px solid var(--soft);border-radius:12px;background:#fff}}
.q-error code{{display:block;color:var(--red);font-size:11px;margin-bottom:6px}} .q-error span{{font-size:11px;color:var(--muted);line-height:1.45}}
.q-danger{{border-color:#efc7cb;background:var(--red-soft)}} .q-danger ul{{margin:0;padding-left:18px;columns:2;column-gap:30px}} .q-danger li{{font-size:12px;margin:8px 0;break-inside:avoid}}
.q-footer{{display:flex;justify-content:space-between;align-items:center;margin-top:26px;padding-top:20px;border-top:1px solid var(--soft);color:var(--muted);font-size:11px}}
.manual{{background:#fff;border:1px solid rgba(0,0,0,.08);border-radius:22px;padding:54px 64px;box-shadow:0 18px 50px rgba(0,0,0,.06)}}
.manual h1{{font-size:38px;line-height:1.15;letter-spacing:-.035em;margin:0 0 20px}}
.manual h2{{font-size:27px;letter-spacing:-.025em;margin:58px 0 20px;padding-top:18px;border-top:1px solid var(--soft)}}
.manual h3{{font-size:20px;margin:36px 0 14px}} .manual h4{{font-size:16px;margin:26px 0 12px}}
.manual p,.manual li{{font-size:14px;line-height:1.8}} .manual p{{margin:12px 0}} .manual ul,.manual ol{{padding-left:24px;margin:12px 0 20px}}
.manual li{{margin:5px 0}}
.manual blockquote{{margin:18px 0;padding:14px 16px;border-left:3px solid var(--blue);border-radius:0 10px 10px 0;background:var(--blue-soft);color:#315b80;font-size:13px;line-height:1.7}}
.manual hr{{border:0;border-top:1px solid var(--soft);margin:50px 0}}
.manual code{{font-family:"SFMono-Regular",Consolas,monospace;background:#f2f2f7;border-radius:5px;padding:2px 5px;font-size:.9em}}
.code-wrap{{position:relative;margin:14px 0 22px}} pre{{margin:0;padding:18px;overflow:auto;border:1px solid #303034;border-radius:12px;background:#1d1d1f;color:#e8e8ed;font:12px/1.65 "SFMono-Regular",Consolas,monospace;white-space:pre-wrap;word-break:break-word}}
.manual pre code{{display:block;padding:0;background:transparent;color:#e8e8ed;border-radius:0;font-size:inherit}} .copy-button{{position:absolute;right:9px;top:9px;border:1px solid #4b4b50;border-radius:7px;background:#2c2c2e;color:#d2d2d7;padding:5px 9px;font-size:11px;cursor:pointer}}
.table-scroll{{overflow:auto;margin:16px 0 24px;border:1px solid var(--soft);border-radius:12px}} table{{width:100%;border-collapse:collapse;font-size:13px}} th,td{{padding:12px 14px;text-align:left;border-bottom:1px solid var(--soft);vertical-align:top;line-height:1.55}} th{{background:#f5f5f7;font-weight:600}} tr:last-child td{{border-bottom:0}}
@media(max-width:980px){{.layout{{display:block;padding:0}}.sidebar{{display:none}}.quick-guide{{border-radius:0;min-height:auto;padding:28px}}.q-title{{font-size:34px}}.q-grid,.q-steps,.q-errors{{grid-template-columns:1fr}}.manual{{border-radius:0;padding:32px 22px}}.toolbar{{right:12px;bottom:12px}}}}
@media print{{body{{background:#fff}}.toolbar,.sidebar{{display:none!important}}.layout{{display:block;padding:0;width:100%}}.quick-guide,.manual{{box-shadow:none;border:0;border-radius:0}}.quick-guide{{page-break-after:always;min-height:auto}}.manual{{padding:20px 36px}}.copy-button{{display:none}}}}
html.export-quick,html.export-quick body{{width:1120px!important;min-width:1120px!important;margin:0!important;padding:0!important;overflow:visible!important;background:#fff!important;scrollbar-width:none!important;scroll-behavior:auto!important}}
html.export-quick::-webkit-scrollbar,html.export-quick body::-webkit-scrollbar{{display:none!important;width:0!important;height:0!important}}
.export-quick .toolbar,.export-quick .sidebar,.export-quick .manual{{display:none!important}}
.export-quick .layout{{display:block!important;width:1120px!important;margin:0!important;padding:0!important}}
.export-quick .content{{width:1120px!important}}
.export-quick .quick-guide{{width:1120px!important;max-width:none!important;margin:0!important;border:0!important;border-radius:0!important;box-shadow:none!important;zoom:.84}}
</style>
</head>
<body>
<div class="toolbar"><button onclick="window.print()">打印 / 保存 PDF</button><button onclick="window.scrollTo({{top:0,behavior:'smooth'}})">回到顶部</button></div>
<div class="layout">
  <aside class="sidebar"><div class="logo">S</div><h2>客策 ServHub</h2><p>私有仓库安装与故障排查手册<br>2026-08-05</p><nav class="toc">{toc_html}</nav></aside>
  <main class="content">
    <section class="quick-guide" id="quick-guide">
      <div class="q-brand"><div class="q-brand-left"><div class="q-mark">S</div><h1>客策 ServHub</h1></div><div class="q-version">安装速查 · 2026-08-05</div></div>
      <div class="q-kicker">PRIVATE REPOSITORY DEPLOYMENT</div>
      <h2 class="q-title">私有仓库安装与<br>故障排查速查图</h2>
      <p class="q-lead">先用 Git HTTPS 临时认证克隆，再运行一键安装器。Token 不进入 URL，Client Key 只保存为权限 600 的 Docker Secret。</p>
      <div class="q-grid">
        <div class="q-card"><h3>新服务器安装 · 6 步</h3><div class="q-steps">
          <div class="q-step"><div class="q-num">1</div><div><b>root 登录</b><span>确认服务器系统和 SSH 端口</span></div></div>
          <div class="q-step"><div class="q-num">2</div><div><b>安装 Git</b><span>安装 git、curl、证书和 OpenSSL</span></div></div>
          <div class="q-step"><div class="q-num">3</div><div><b>临时认证</b><span>credential cache 仅在内存保留 30 分钟</span></div></div>
          <div class="q-step"><div class="q-num">4</div><div><b>浅克隆</b><span>HTTP/1.1 + depth 1，减少 TLS 中断</span></div></div>
          <div class="q-step"><div class="q-num">5</div><div><b>运行安装器</b><span>自动安装 Docker、生成生产配置</span></div></div>
          <div class="q-step"><div class="q-num">6</div><div><b>输入 Client Key</b><span>保存管理员密码，访问 8090</span></div></div>
        </div></div>
        <div class="q-card soft"><h3>必须永久保存</h3><div class="q-files">
          <div class="q-file">/opt/sverhub/.env.production</div>
          <div class="q-file">/opt/sverhub/.secrets/license-client-key</div>
          <div class="q-file">/opt/sverhub/config/license-config.json</div>
          <div class="q-file">PostgreSQL 与上传文件 Docker 数据卷</div>
        </div><h3 style="margin-top:22px">默认访问</h3><div class="q-files"><div class="q-file">http://服务器IP:8090/</div><div class="q-file">管理员账号：admin</div></div></div>
      </div>
      <div class="q-card" style="margin-bottom:18px"><h3>高频错误速查</h3><div class="q-errors">
        <div class="q-error"><code>curl 403</code><span>私有仓库 raw 未认证；改用 Git HTTPS 提示输入 Token。</span></div>
        <div class="q-error"><code>GnuTLS / early EOF</code><span>使用 HTTP/1.1、depth 1，并换新临时目录重试。</span></div>
        <div class="q-error"><code>invalid character '&lt;'</code><span>镜像源返回 HTML；备份 daemon.json 后移除失效 mirror。</span></div>
        <div class="q-error"><code>license-client-key missing</code><span>重新运行安装器输入 Client Key，确保 Secret 权限为 600。</span></div>
        <div class="q-error"><code>embed-proxy no build context</code><span>低内存覆盖文件必须与基础 Compose 文件一起加载。</span></div>
        <div class="q-error"><code>405 /auth · 404 · 502</code><span>/auth 必须转发授权系统，主站 / 才转发 ServHub 8090。</span></div>
      </div></div>
      <div class="q-card q-danger"><h3>禁止操作</h3><ul><li>Token 拼进仓库 URL</li><li>credential.helper store</li><li>docker compose down -v</li><li>删除 /var/lib/docker</li><li>git reset --hard</li><li>覆盖 .env.production</li><li>把 Client Key 提交到 Git</li><li>把 SSH 私钥发送到聊天</li></ul></div>
      <div class="q-footer"><span>完整命令、备份、更新和 19 类错误处理请查看下方正文</span><span>客策 ServHub 客服一体化平台</span></div>
    </section>
    <article class="manual">{content}</article>
  </main>
</div>
<script>
if(new URLSearchParams(window.location.search).get('export')==='quick'){{document.documentElement.classList.add('export-quick')}}
document.querySelectorAll('.copy-button').forEach(function(button){{button.addEventListener('click',function(){{var code=button.parentElement.querySelector('code').innerText;navigator.clipboard.writeText(code).then(function(){{button.textContent='已复制';setTimeout(function(){{button.textContent='复制'}},1200)}})}})}});
</script>
</body>
</html>"""


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit("usage: render_install_manual.py INPUT.md OUTPUT.html")
    source = Path(sys.argv[1])
    destination = Path(sys.argv[2])
    content, toc = render_markdown(source.read_text(encoding="utf-8"))
    destination.write_text(page_template(content, build_toc(toc)), encoding="utf-8")
    print(destination)


if __name__ == "__main__":
    main()
