#!/usr/bin/env node
/**
 * 将 docs/ 下的全部分册合并生成单文件电子书：docs/ServHub-全套手册.html
 * 零外部依赖；重新生成只需执行：node scripts/build-handbook.cjs
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DOCS = path.join(ROOT, 'docs');
const OUT_FILE = path.join(DOCS, 'ServHub-全套手册.html');
const VERSION_DATE = '2026-12-27';

function read(file) {
  return fs.readFileSync(path.join(DOCS, file), 'utf8');
}
function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
function escapeAttr(text) {
  return escapeHtml(text).replace(/"/g, '&quot;');
}
function stripTags(html) {
  return String(html ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
}
function joinText(a, b) {
  if (!a) return b;
  if (!b) return a;
  const left = a.slice(-1);
  const right = b.charAt(0);
  const cjk = /[\u3000-\u9fff\uff00-\uffef]/;
  return cjk.test(left) || cjk.test(right) ? a + b : a + ' ' + b;
}

// ───────────────────────── 链接映射 ─────────────────────────
const LINK_MAP = {
  '产品白皮书.md': '#ch-product',
  '宣传手册.md': '#ch-sales',
  '小白上手手册.md': '#ch-beginner',
  '评委体验指南.md': '#ch-judge',
  '使用手册.md': '#ch-user',
  'ServHub-安装更新与运维手册.html': '#ch-install',
  '多租户部署与平台管理.md': '#ch-multitenant',
  '维护手册.md': '#ch-ops',
  'bi-data-semantics.md': '#ch-bi',
  'README.md': '#guide',
  'ServHub-全套手册.html': '#cover',
  'ServHub-全套手册.pdf': '#cover',
};
function rewriteLink(url) {
  const raw = String(url || '').trim();
  if (!raw) return { href: '#', external: false };
  if (/^(https?:|mailto:)/i.test(raw)) return { href: raw, external: true };
  if (raw.startsWith('#')) return { href: raw, external: false };
  const clean = raw.replace(/^\.\//, '').split('#')[0];
  const mapped = LINK_MAP[clean];
  if (mapped) return { href: mapped, external: false };
  return { href: raw, external: false };
}

// ───────────────────────── 行内 Markdown ─────────────────────────
function renderInline(raw, opts = {}) {
  const codes = [];
  let text = String(raw ?? '');
  // 1) 提取行内代码
  text = text.replace(/`([^`]+)`/g, (_, code) => {
    const idx = codes.length;
    codes.push(`<code>${escapeHtml(code)}</code>`);
    return `\u0000C${idx}\u0000`;
  });
  // 2) 转义 HTML
  text = escapeHtml(text);
  // 3) 链接
  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (_, label, url) => {
    const target = rewriteLink(url.replace(/&amp;/g, '&'));
    const external = target.external ? ' target="_blank" rel="noopener noreferrer"' : '';
    return `<a href="${escapeAttr(target.href)}"${external}>${label}</a>`;
  });
  // 4) 加粗 / 斜体
  text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
  // 5) 还原行内代码
  text = text.replace(/\u0000C(\d+)\u0000/g, (_, idx) => codes[Number(idx)] || ''); // NOSONAR \u0000 作占位符分隔符，有意使用
  return text;
}

// ───────────────────────── 表格行拆分（尊重行内代码与转义竖线）─────────────────────────
function splitTableRow(line) {
  let s = String(line).trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells = [];
  let cur = '';
  let inCode = false;
  let skipNext = false;
  for (let i = 0; i < s.length; i += 1) {
    if (skipNext) { skipNext = false; continue; }
    const ch = s[i];
    if (ch === '\\' && s[i + 1] === '|') {
      cur += '|';
      skipNext = true;
      continue;
    }
    if (ch === '`') {
      inCode = !inCode;
      cur += ch;
      continue;
    }
    if (ch === '|' && !inCode) {
      cells.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}
function isTableSeparator(line) {
  const cells = splitTableRow(line);
  return cells.length >= 1 && cells.every((c) => /^:?-{3,}:?$/.test(c.replace(/\s/g, '')));
}
function alignOf(cell) {
  const c = cell.trim();
  if (/^:/.test(c) && /:$/.test(c)) return 'center';
  if (/:$/.test(c)) return 'right';
  return '';
}

// ───────────────────────── 代码块 ─────────────────────────
function renderCodeBlock(code, lang) {
  const language = String(lang || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  const cls = language ? ` class="language-${language}"` : '';
  return `<div class="code-wrap"><button class="copy" type="button">复制</button><pre><code${cls}>${escapeHtml(code.replace(/\s+$/, ''))}</code></pre></div>`;
}

// ───────────────────────── 列表解析 ─────────────────────────
function matchListLine(line) {
  const m = line.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
  if (!m) return null;
  let text = m[3];
  let checkbox = null;
  const task = text.match(/^\[([ xX])\]\s+(.*)$/);
  if (task) {
    checkbox = task[1].toLowerCase() === 'x';
    text = task[2];
  }
  return {
    indent: m[1].replace(/\t/g, '    ').length,
    ordered: /\d+\./.test(m[2]),
    text,
    checkbox,
  };
}
function parseListBlock(lines, start) {
  const first = matchListLine(lines[start]);
  if (!first) return { html: '', next: start };
  const baseIndent = first.indent;
  const ordered = first.ordered;
  const tag = ordered ? 'ol' : 'ul';
  let html = `<${tag}>`;
  let i = start;
  while (i < lines.length) {
    if (!lines[i].trim()) {
      let j = i + 1;
      while (j < lines.length && !lines[j].trim()) j += 1;
      if (j < lines.length) {
        const nextItem = matchListLine(lines[j]);
        if (nextItem && nextItem.indent >= baseIndent) {
          i = j;
          continue;
        }
      }
      break;
    }
    const item = matchListLine(lines[i]);
    if (!item || item.indent < baseIndent) break;
    if (item.indent > baseIndent) break;
    let content = item.text;
    let nested = '';
    let j = i + 1;
    while (j < lines.length) {
      const l = lines[j];
      if (!l.trim()) break;
      const nextItem = matchListLine(l);
      if (nextItem) {
        if (nextItem.indent > baseIndent) {
          const sub = parseListBlock(lines, j);
          nested += sub.html;
          j = sub.next;
          continue;
        }
        break;
      }
      const indent = l.match(/^\s*/)[0].replace(/\t/g, '    ').length;
      if (indent > baseIndent) {
        content = joinText(content, l.trim());
        j += 1;
        continue;
      }
      break;
    }
    const taskCls = item.checkbox !== null ? ' class="task-item"' : '';
    const checkboxHtml = item.checkbox !== null
      ? `<input type="checkbox" disabled${item.checkbox ? ' checked' : ''} aria-label="检查项"> `
      : '';
    html += `<li${taskCls}>${checkboxHtml}${renderInline(content)}${nested}</li>`;
    i = j;
  }
  html += `</${tag}>`;
  return { html, next: i };
}

// ───────────────────────── Markdown → HTML ─────────────────────────
function renderMarkdown(md, chapterKey) {
  const lines = String(md).replace(/\r\n/g, '\n').split('\n');
  let html = '';
  const sections = [];
  let sectionIdx = 0;
  let i = 0;
  const isBlockStart = (line) => {
    const t = line.trim();
    if (!t) return true;
    if (/^#{1,6}\s+/.test(t)) return true;
    if (/^```/.test(t)) return true;
    if (/^>\s?/.test(t)) return true;
    if (/^([-*+])\s+/.test(line) || /^\s+\d+\.\s+/.test(line) || /^\d+\.\s+/.test(line)) return true;
    if (/^---+$/.test(t)) return true;
    return false;
  };

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      i += 1;
      continue;
    }

    // 代码围栏
    if (/^```/.test(trimmed)) {
      const lang = trimmed.slice(3).trim();
      const buf = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i].trim())) {
        buf.push(lines[i]);
        i += 1;
      }
      i += 1; // skip closing fence
      html += renderCodeBlock(buf.join('\n'), lang) + '\n';
      continue;
    }

    // 标题
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length;
      const text = heading[2].trim();
      if (level === 1) {
        // 文档大标题由章节头展示，正文中跳过
        i += 1;
        continue;
      }
      if (level === 2) {
        sectionIdx += 1;
        const id = `${chapterKey}-s${sectionIdx}`;
        sections.push({ id, title: stripTags(renderInline(text)) });
        html += `<h2 id="${id}">${renderInline(text)}</h2>\n`;
      } else {
        html += `<h${level}>${renderInline(text)}</h${level}>\n`;
      }
      i += 1;
      continue;
    }

    // 表格
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const header = splitTableRow(trimmed);
      const sep = splitTableRow(lines[i + 1]);
      const aligns = header.map((_, idx) => alignOf(sep[idx] || ''));
      const rows = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      const cell = (tag, content, idx) => {
        const align = aligns[idx] ? ` style="text-align:${aligns[idx]}"` : '';
        return `<${tag}${align}>${renderInline(content)}</${tag}>`;
      };
      html += '<div class="table-scroll"><table><thead><tr>'
        + header.map((c, idx) => cell('th', c, idx)).join('')
        + '</tr></thead><tbody>'
        + rows.map((r) => '<tr>' + header.map((_, idx) => cell('td', r[idx] ?? '', idx)).join('') + '</tr>').join('')
        + '</tbody></table></div>\n';
      continue;
    }

    // 分隔线
    if (/^---+$/.test(trimmed)) {
      html += '<hr>\n';
      i += 1;
      continue;
    }

    // 引用块
    if (/^>\s?/.test(line)) {
      const buf = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        buf.push(lines[i].replace(/^>\s?/, ''));
        i += 1;
      }
      html += `<blockquote class="lead-quote"><p>${buf.map((l) => renderInline(l.trim())).join('<br>')}</p></blockquote>\n`;
      continue;
    }

    // 列表
    if (matchListLine(line)) {
      const res = parseListBlock(lines, i);
      html += res.html + '\n';
      i = res.next;
      continue;
    }

    // 段落
    const buf = [];
    while (i < lines.length) {
      const l = lines[i];
      if (!l.trim()) break;
      if (buf.length && isBlockStart(l)) break;
      if (buf.length && l.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) break;
      buf.push(l.trim());
      i += 1;
    }
    let para = '';
    for (const l of buf) para = joinText(para, l);
    html += `<p>${renderInline(para)}</p>\n`;
  }
  return { html, sections };
}

// ───────────────────────── HTML 手册正文抽取 ─────────────────────────
function extractHtmlManual(file, chapterKey) {
  const raw = read(file);
  const artMatch = raw.match(/<article class="manual">([\s\S]*?)<\/article>/);
  if (!artMatch) throw new Error('未找到 HTML 手册正文: ' + file);
  let content = artMatch[1];
  content = content.replace(/<h1>[\s\S]*?<\/h1>\s*/, '');
  content = content.replace(/<div class="footer">[\s\S]*?<\/div>\s*$/, '');
  // 为标题与页内锚点加前缀，避免与其它章节冲突
  content = content.replace(/\bid="([^"]+)"/g, (_, id) => `id="${chapterKey}-${id}"`);
  content = content.replace(/href="#([^"]+)"/g, (_, id) => `href="#${chapterKey}-${id}"`);
  const sections = [];
  const re = /<h2[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/h2>/g;
  let m;
  while ((m = re.exec(content)) !== null) {
    sections.push({ id: m[1], title: stripTags(m[2]) });
  }
  return { html: content.trim(), sections };
}

// ───────────────────────── 书籍结构定义 ─────────────────────────
const parts = [
  {
    id: 'part-product',
    ordinal: '第一编',
    title: '认识产品',
    desc: '从产品定位、能力地图、架构与安全，到面向客户的卖点与演示话术，先建立完整认知。',
    chapters: [
      {
        key: 'ch-product',
        file: '产品白皮书.md',
        short: '产品白皮书',
        audience: '老板、技术负责人、采购',
        when: '想全面了解这套产品能干什么、边界在哪、技术上怎么搭的',
      },
      {
        key: 'ch-sales',
        file: '宣传手册.md',
        short: '宣传手册',
        audience: '售前、客户经理、渠道',
        when: '要给客户介绍、要准备演示、要回答客户质疑',
      },
    ],
  },
  {
    id: 'part-start',
    ordinal: '第二编',
    title: '快速上手',
    desc: '第一次接触系统的同学从零走完安装、登录、第一张工单与第一次看数据；评审与试用人员可直接按体验路线走查。',
    chapters: [
      {
        key: 'ch-beginner',
        file: '小白上手手册.md',
        short: '小白上手手册',
        audience: '第一次接触这套系统的人',
        when: '从零开始，连命令都不太熟',
      },
      {
        key: 'ch-judge',
        file: '评委体验指南.md',
        short: '评委体验指南',
        audience: '评审与试用人员',
        when: '已经部署好，要按流程体验一遍功能',
      },
    ],
  },
  {
    id: 'part-use',
    ordinal: '第三编',
    title: '日常使用',
    desc: '系统安装好之后，管理员、运营、人事与数据分析人员的完整操作说明与常见问题速查。',
    chapters: [
      {
        key: 'ch-user',
        file: '使用手册.md',
        short: '使用手册',
        audience: '管理员、项目交付主管、运营、人事',
        when: '系统已经装好，要开始干活了',
      },
    ],
  },
  {
    id: 'part-deploy',
    ordinal: '第四编',
    title: '部署与平台',
    desc: '从服务器准备、可视化安装、标准更新与回滚，到多租户切换、租户开通与平台管理。',
    chapters: [
      {
        key: 'ch-install',
        file: 'ServHub-安装更新与运维手册.html',
        short: '安装、更新与运维手册',
        audience: '运维、平台管理员',
        when: '需要完整的安装、更新、备份恢复与故障排查步骤',
        html: true,
      },
      {
        key: 'ch-multitenant',
        file: '多租户部署与平台管理.md',
        short: '多租户部署与平台管理',
        audience: '平台管理员',
        when: '要开租户、切运行模式、管订阅与授权',
      },
    ],
  },
  {
    id: 'part-ops',
    ordinal: '第五编',
    title: '长期运维',
    desc: '系统构成、备份恢复、监控告警、安全基线、故障排查、容量性能与交接清单。',
    chapters: [
      {
        key: 'ch-ops',
        file: '维护手册.md',
        short: '维护手册',
        audience: '运维、售后技术支持',
        when: '系统要长期运行，要管升级、备份、排障',
      },
    ],
  },
  {
    id: 'part-appendix',
    ordinal: '附录',
    title: '数据口径',
    desc: 'BI 数据口径与校验说明，供数据分析、运营与财务对账使用。',
    chapters: [
      {
        key: 'ch-bi',
        file: 'bi-data-semantics.md',
        short: 'BI 数据口径说明',
        audience: '数据分析、运营、财务对账',
        when: '要解释某个数字怎么算出来的',
      },
    ],
  },
];

// ───────────────────────── 构建各章 ─────────────────────────
const chapters = [];
let chapterNo = 0;
const tocParts = [];

for (const part of parts) {
  const tocChapters = [];
  for (const ch of part.chapters) {
    let rendered;
    let title;
    if (ch.html) {
      rendered = extractHtmlManual(ch.file, ch.key);
      const h1Match = read(ch.file).match(/<article class="manual">[\s\S]*?<h1>([\s\S]*?)<\/h1>/);
      title = h1Match ? stripTags(h1Match[1]) : ch.short;
    } else {
      const md = read(ch.file);
      const h1Match = md.match(/^#\s+(.+)$/m);
      title = h1Match ? h1Match[1].trim() : ch.short;
      rendered = renderMarkdown(md, ch.key);
    }
    const isAppendix = part.id === 'part-appendix';
    const kicker = isAppendix ? `附录 ${String.fromCharCode(65 + chapters.length - 8)}` : `第 ${chapterNo + 1} 章`;
    if (!isAppendix) chapterNo += 1;
    chapters.push({
      ...ch,
      title,
      kicker,
      partOrdinal: part.ordinal,
      partTitle: part.title,
      number: isAppendix ? null : chapterNo,
      html: rendered.html,
      sections: rendered.sections,
    });
    tocChapters.push({
      key: ch.key,
      label: isAppendix ? `附录 ${String.fromCharCode(65 + chapters.length - 9)} · ${ch.short}` : `第 ${chapterNo} 章 · ${ch.short}`,
      sections: rendered.sections,
    });
  }
  tocParts.push({ id: part.id, ordinal: part.ordinal, title: part.title, chapters: tocChapters });
}

// ───────────────────────── 本书导读（基于 docs/README.md）─────────────────────────
const readmeMd = read('README.md').replace(/^#\s+.*$/m, '');
const guideRendered = renderMarkdown(readmeMd, 'guide');
guideRendered.sections.unshift();
const guideHtml = `
  <div class="guide-lead">
    <p class="eyebrow">READING GUIDE</p>
    <h1>本书怎么读</h1>
    <p class="lead">这是一本把 ServHub 全部手册合订在一起的案头书：先按角色选读，再按场景随时查阅。全书共 <strong>${chapters.filter((c) => c.number !== null).length} 章 + 1 个附录</strong>，覆盖 9 份原始手册，内容与分册同步，版本日期 ${VERSION_DATE}。</p>
    <div class="guide-note">
      <strong>使用说明</strong>：左侧目录可按编、章、小节快速跳转，搜索框支持按关键词筛选章节；代码块右上角可一键复制；点击右上角「打印 / 保存 PDF」可按 A4 版式导出整本书。
    </div>
    <div class="reading-routes">
      <a href="#part-product" class="route-card"><span>01</span><b>第一次接触</b><em>白皮书 → 小白上手手册 → 使用手册</em></a>
      <a href="#ch-sales" class="route-card"><span>02</span><b>准备客户演示</b><em>宣传手册 → 白皮书 → 使用手册</em></a>
      <a href="#ch-beginner" class="route-card"><span>03</span><b>马上开始使用</b><em>小白上手手册 → 使用手册</em></a>
      <a href="#part-deploy" class="route-card"><span>04</span><b>部署与平台管理</b><em>安装更新运维手册 → 多租户部署与平台管理</em></a>
      <a href="#ch-ops" class="route-card"><span>05</span><b>接手长期运维</b><em>维护手册 → 安装更新运维手册</em></a>
      <a href="#ch-bi" class="route-card"><span>06</span><b>对账查数据口径</b><em>BI 数据口径说明 → 使用手册数据章节</em></a>
    </div>
  </div>
  <div class="chapter-body guide-body">${guideRendered.html}</div>
`;

// ───────────────────────── 生成封面 / 编分隔 / 章节 HTML ─────────────────────────
const chapterByKey = new Map(chapters.map((c) => [c.key, c]));
const partById = new Map(parts.map((p) => [p.id, p]));

const coverHtml = `
<section class="page cover" id="cover">
  <div class="cover-top">
    <div class="cover-mark" aria-hidden="true">S</div>
    <div class="cover-brand">客策 ServHub · 项目管理平台</div>
    <div class="cover-edition">HANDBOOK · ${VERSION_DATE}</div>
  </div>
  <div class="cover-main">
    <p class="eyebrow">SERVHUB COMPLETE HANDBOOK</p>
    <h1>客策 ServHub<br>项目管理平台<br><span>全套手册</span></h1>
    <p class="cover-desc">从认识产品、快速上手、日常使用，到部署安装、多租户平台与长期运维的一本书。</p>
    <div class="cover-actions">
      <a class="btn-primary" href="#guide">开始阅读</a>
      <a class="btn-ghost" href="#guide">查看目录导读</a>
    </div>
  </div>
  <div class="cover-meta">
    <div><span>版本日期</span><b>${VERSION_DATE}</b></div>
    <div><span>合订内容</span><b>9 份手册</b></div>
    <div><span>章节结构</span><b>5 编 ${chapters.filter((c) => c.number !== null).length} 章 1 附录</b></div>
    <div><span>适用形态</span><b>多租户 SaaS / 私有化部署</b></div>
  </div>
  <div class="cover-rule"></div>
</section>
`;

const introHtml = `
<section class="page guide-page" id="guide">
  <div class="chapter-head">
    <div class="chapter-kicker">导读 · 本书使用说明</div>
  </div>
  <div class="chapter-content">${guideHtml}</div>
</section>
`;

const partHtmlByKey = new Map();
for (const part of parts) {
  const chCards = part.chapters.map((ch) => {
    const c = chapterByKey.get(ch.key);
    return `<a class="part-chapter" href="#${ch.key}">
      <span class="part-chapter-num">${c.number !== null ? String(c.number).padStart(2, '0') : 'A'}</span>
      <span class="part-chapter-main"><b>${escapeHtml(c.short)}</b><em>${escapeHtml(c.audience)} · ${escapeHtml(c.when)}</em></span>
      <span class="part-chapter-arrow">→</span>
    </a>`;
  }).join('');
  partHtmlByKey.set(part.id, `<section class="page part-divider" id="${part.id}">
    <div class="part-ordinal">${part.ordinal}</div>
    <h2 class="part-title">${escapeHtml(part.title)}</h2>
    <p class="part-desc">${escapeHtml(part.desc)}</p>
    <div class="part-chapters">${chCards}</div>
  </section>`);
}

const chapterHtmlByKey = new Map(chapters.map((ch) => [ch.key, `
<section class="page chapter" id="${ch.key}" data-chapter="${ch.key}" data-title="${escapeAttr(ch.short)}">
  <header class="chapter-head">
    <div class="chapter-kicker">${escapeHtml(ch.kicker)} · ${escapeHtml(ch.partOrdinal)} ${escapeHtml(ch.partTitle)}</div>
    <h1>${escapeHtml(ch.title)}</h1>
    <div class="chapter-meta">
      <span><i>适合谁</i>${escapeHtml(ch.audience)}</span>
      <span><i>什么时候看</i>${escapeHtml(ch.when)}</span>
    </div>
  </header>
  <div class="chapter-body">${ch.html}</div>
  <footer class="chapter-foot">
    <span>客策 ServHub · 全套手册 · ${VERSION_DATE}</span>
    <a href="#guide">返回导读</a>
  </footer>
</section>`]));

// 按「编 → 章节」顺序排列，保证编分隔页紧跟其章节
const bookContentHtml = parts.map((part) => [
  partHtmlByKey.get(part.id),
  ...part.chapters.map((ch) => chapterHtmlByKey.get(ch.key)),
].join('\n')).join('\n');

// ───────────────────────── 侧边栏目录 ─────────────────────────
function buildTocHtml() {
  let html = `<div class="toc-group"><a class="toc-root" href="#cover" data-nav="cover"><span>封面</span></a>`;
  html += `<details class="toc-chapter" data-target="guide"><summary><a href="#guide">本书导读</a></summary><div class="toc-sections">`;
  for (const s of guideRendered.sections) {
    html += `<a class="toc-section" href="#${s.id}">${escapeHtml(s.title)}</a>`;
  }
  html += `</div></details></div>`;
  for (const part of tocParts) {
    html += `<div class="toc-part"><div class="toc-part-title">${escapeHtml(part.ordinal)} · ${escapeHtml(part.title)}</div>`;
    for (const ch of part.chapters) {
      html += `<details class="toc-chapter" data-target="${ch.key}"><summary><a href="#${ch.key}">${escapeHtml(ch.label)}</a></summary><div class="toc-sections">`;
      for (const s of ch.sections) {
        html += `<a class="toc-section" href="#${s.id}">${escapeHtml(s.title)}</a>`;
      }
      html += `</div></details>`;
    }
    html += `</div>`;
  }
  return html;
}

// ───────────────────────── 样式 ─────────────────────────
const css = `
:root {
  --brand: #0085d0;
  --brand-deep: #006bae;
  --brand-deep-2: #0072b5;
  --brand-soft: #e6f3fa;
  --ink: #1c242b;
  --ink-soft: #475467;
  --muted: #667085;
  --line: #e1e5ea;
  --line-strong: #cdd4dc;
  --bg: #eef1f3;
  --paper: #ffffff;
  --soft: #f6f8fa;
  --code-bg: #17212b;
  --code-ink: #e6edf3;
  --ok: #4e7a1a;
  --warn: #8a5e00;
  --danger: #a83a33;
  --radius: 4px;
  --font: "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "Source Han Sans SC", "Hiragino Sans GB", "Heiti SC", Arial, sans-serif;
  --mono: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, var(--font);
}
* { box-sizing: border-box; }
html { scroll-behavior: smooth; background: var(--bg); }
body { margin: 0; color: var(--ink); background: var(--bg); font-family: var(--font); font-size: 15px; line-height: 1.85; -webkit-font-smoothing: antialiased; }
a { color: var(--brand-deep); text-decoration: none; }
a:hover { color: var(--brand); text-decoration: underline; }
::selection { background: #cfe9f7; }

/* 顶部进度与工具栏 */
.reading-progress { position: fixed; left: 0; right: 0; top: 0; z-index: 80; height: 2px; background: transparent; }
.reading-progress i { display: block; height: 100%; width: 0; background: var(--brand); transition: width .08s linear; }
.topbar { position: sticky; top: 0; z-index: 70; display: flex; align-items: center; gap: 14px; height: 52px; padding: 0 20px; border-bottom: 1px solid var(--line); background: rgba(255,255,255,.96); backdrop-filter: blur(8px); }
.menu-btn { display: none; border: 1px solid var(--line); background: #fff; color: var(--ink); width: 34px; height: 34px; border-radius: var(--radius); cursor: pointer; font-size: 16px; }
.topbar-title { font-weight: 600; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.topbar-title span { color: var(--brand); }
.topbar-chapter { flex: 1; min-width: 0; color: var(--muted); font-size: 12.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; padding-left: 12px; border-left: 1px solid var(--line); }
.topbar-actions { display: flex; gap: 8px; flex: 0 0 auto; }
.topbar-actions button { padding: 6px 11px; border: 1px solid var(--line-strong); border-radius: var(--radius); background: #fff; color: var(--ink); font: inherit; font-size: 12.5px; cursor: pointer; }
.topbar-actions button:hover { border-color: var(--brand); color: var(--brand-deep); }
.topbar-actions button.primary { border-color: var(--brand); background: var(--brand); color: #fff; }
.topbar-actions button.primary:hover { background: var(--brand-deep); color: #fff; }

/* 布局 */
.book-layout { display: grid; grid-template-columns: 300px minmax(0, 1fr); max-width: 1480px; margin: 0 auto; }
.sidebar { position: sticky; top: 52px; height: calc(100vh - 52px); overflow: auto; padding: 18px 14px 28px 18px; border-right: 1px solid var(--line); background: #fbfcfd; }
.sidebar::-webkit-scrollbar { width: 6px; }
.sidebar::-webkit-scrollbar-thumb { background: #d2d8de; border-radius: 3px; }
.side-brand { display: flex; align-items: center; gap: 10px; margin: 2px 4px 14px; }
.side-brand .mark { width: 32px; height: 32px; display: grid; place-items: center; border-radius: 3px 3px 3px 10px; background: var(--brand); color: #fff; font-weight: 700; font-size: 14px; }
.side-brand b { display: block; font-size: 13.5px; line-height: 1.35; }
.side-brand span { display: block; color: var(--muted); font-size: 11px; line-height: 1.4; }
.toc-search-wrap { position: relative; margin: 0 4px 14px; }
.toc-search-wrap input { width: 100%; height: 34px; padding: 0 28px 0 10px; border: 1px solid var(--line); border-radius: var(--radius); background: #fff; color: var(--ink); font: inherit; font-size: 12.5px; outline: none; }
.toc-search-wrap input:focus { border-color: var(--brand); box-shadow: 0 0 0 2px rgba(0,133,208,.12); }
.toc-search-wrap kbd { position: absolute; right: 8px; top: 8px; padding: 1px 5px; border: 1px solid var(--line); border-radius: 3px; color: var(--muted); font-size: 10px; background: var(--soft); }
.toc-part { margin: 14px 4px 0; }
.toc-part-title { margin: 0 0 4px; padding: 4px 0; color: var(--muted); font-size: 11px; font-weight: 600; letter-spacing: .06em; }
.toc-root { display: block; padding: 6px 8px; border-radius: var(--radius); color: var(--ink-soft); font-size: 12.5px; }
.toc-chapter { margin: 1px 0; }
.toc-chapter > summary { list-style: none; cursor: pointer; }
.toc-chapter > summary::-webkit-details-marker { display: none; }
.toc-chapter > summary a { display: block; padding: 6px 8px; border-left: 2px solid transparent; border-radius: 0 var(--radius) var(--radius) 0; color: var(--ink-soft); font-size: 12.5px; line-height: 1.45; }
.toc-chapter > summary a:hover { background: var(--soft); color: var(--ink); text-decoration: none; }
.toc-chapter.is-active > summary a { border-left-color: var(--brand); background: var(--brand-soft); color: var(--brand-deep); font-weight: 600; }
.toc-sections { margin: 2px 0 6px 12px; padding-left: 8px; border-left: 1px solid var(--line); }
.toc-section { display: block; padding: 4px 6px; border-radius: var(--radius); color: var(--muted); font-size: 11.5px; line-height: 1.45; }
.toc-section:hover { color: var(--ink); background: var(--soft); text-decoration: none; }
.toc-section.is-active { color: var(--brand-deep); font-weight: 600; background: var(--brand-soft); }
.toc-hidden { display: none !important; }
.side-foot { margin: 22px 4px 0; padding-top: 12px; border-top: 1px solid var(--line); color: var(--muted); font-size: 11px; line-height: 1.7; }
.sidebar-backdrop { display: none; }
.to-top { position: fixed; right: 22px; bottom: 22px; z-index: 60; width: 38px; height: 38px; border: 1px solid var(--line-strong); border-radius: var(--radius); background: #fff; color: var(--ink-soft); font-size: 16px; cursor: pointer; opacity: 0; pointer-events: none; transition: opacity .2s ease; }
.to-top.is-visible { opacity: 1; pointer-events: auto; }
.to-top:hover { border-color: var(--brand); color: var(--brand); }

/* 页面（书页） */
.book-main { min-width: 0; padding: 24px 30px 70px; }
.page { position: relative; width: min(920px, 100%); margin: 0 auto 24px; padding: 52px 64px 56px; border: 1px solid var(--line); border-radius: var(--radius); background: var(--paper); scroll-margin-top: 64px; }
.page[id] { scroll-margin-top: 64px; }
.eyebrow { margin: 0 0 12px; color: var(--brand); font-size: 11.5px; font-weight: 700; letter-spacing: .14em; text-transform: uppercase; }

/* 封面 */
.cover { display: flex; flex-direction: column; min-height: 640px; padding: 42px 56px 46px; overflow: hidden; border-top: 4px solid var(--brand); }
.cover::after { content: ""; position: absolute; right: -140px; bottom: -160px; width: 380px; height: 380px; border-radius: 50%; border: 44px solid var(--brand-soft); pointer-events: none; }
.cover-top { display: flex; align-items: center; gap: 10px; font-size: 12px; color: var(--muted); }
.cover-mark { width: 28px; height: 28px; display: grid; place-items: center; border-radius: 3px 3px 3px 9px; background: var(--brand); color: #fff; font-weight: 700; font-size: 12px; }
.cover-brand { color: var(--ink-soft); font-weight: 600; letter-spacing: .03em; }
.cover-edition { margin-left: auto; letter-spacing: .12em; font-size: 11px; }
.cover-main { position: relative; z-index: 1; padding: 64px 0 44px; max-width: 640px; }
.cover-main h1 { margin: 0 0 22px; font-size: 52px; line-height: 1.14; letter-spacing: -.02em; font-weight: 700; color: var(--ink); }
.cover-main h1 span { color: var(--brand); }
.cover-desc { margin: 0 0 30px; color: var(--ink-soft); font-size: 16px; line-height: 1.8; max-width: 520px; }
.cover-actions { display: flex; gap: 10px; flex-wrap: wrap; }
.btn-primary, .btn-ghost { display: inline-flex; align-items: center; height: 36px; padding: 0 18px; border-radius: var(--radius); font-size: 13.5px; font-weight: 500; }
.btn-primary { background: var(--brand); color: #fff; border: 1px solid var(--brand); }
.btn-primary:hover { background: var(--brand-deep); color: #fff; text-decoration: none; }
.btn-ghost { border: 1px solid var(--line-strong); color: var(--ink-soft); background: #fff; }
.btn-ghost:hover { border-color: var(--brand); color: var(--brand-deep); text-decoration: none; }
.cover-meta { position: relative; z-index: 1; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-top: auto; padding-top: 20px; border-top: 1px solid var(--line); }
.cover-meta span { display: block; color: var(--muted); font-size: 11px; margin-bottom: 3px; }
.cover-meta b { display: block; font-size: 12.5px; font-weight: 600; color: var(--ink); }
.cover-rule { position: absolute; left: 56px; bottom: 0; width: 84px; height: 3px; background: var(--brand); }

/* 章节头 */
.chapter-head { padding-bottom: 22px; margin-bottom: 26px; border-bottom: 1px solid var(--line); }
.chapter-kicker { margin-bottom: 10px; color: var(--brand); font-size: 12px; font-weight: 600; letter-spacing: .06em; }
.chapter-head h1 { margin: 0 0 14px; font-size: 32px; line-height: 1.28; letter-spacing: -.015em; font-weight: 700; }
.chapter-meta { display: flex; flex-wrap: wrap; gap: 8px 20px; color: var(--muted); font-size: 12.5px; }
.chapter-meta span { display: inline-flex; align-items: baseline; gap: 6px; }
.chapter-meta i { font-style: normal; color: var(--brand-deep); font-weight: 600; }
.chapter-meta i::after { content: "："; }
.chapter-foot { display: flex; justify-content: space-between; gap: 12px; margin-top: 44px; padding-top: 16px; border-top: 1px solid var(--line); color: var(--muted); font-size: 11.5px; }

/* 导读 */
.guide-page .chapter-head { border-bottom: 0; padding-bottom: 0; margin-bottom: 0; }
.guide-lead { margin-bottom: 28px; }
.guide-lead h1 { margin: 0 0 12px; font-size: 32px; line-height: 1.28; }
.guide-lead .lead { margin: 0 0 18px; color: var(--ink-soft); font-size: 15px; line-height: 1.85; }
.guide-note { padding: 12px 15px; border-left: 3px solid var(--brand); background: var(--brand-soft); color: #334155; font-size: 13px; line-height: 1.75; }
.guide-note strong { color: var(--brand-deep); margin-right: 6px; }
.reading-routes { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin: 22px 0 4px; }
.route-card { display: block; padding: 12px 14px; border: 1px solid var(--line); border-radius: var(--radius); background: #fff; color: var(--ink); }
.route-card:hover { border-color: var(--brand); text-decoration: none; background: #fbfdff; }
.route-card span { display: block; margin-bottom: 4px; color: var(--brand); font-size: 11px; font-weight: 700; letter-spacing: .08em; }
.route-card b { display: block; margin-bottom: 2px; font-size: 13.5px; }
.route-card em { display: block; color: var(--muted); font-style: normal; font-size: 11.5px; line-height: 1.55; }
.guide-body h2 { margin-top: 34px; }
.guide-body table { font-size: 12.5px; }

/* 编分隔页 */
.part-divider { padding: 60px 64px; background: linear-gradient(180deg, #fbfdfe 0%, #ffffff 70%); border-left: 4px solid var(--brand); }
.part-ordinal { color: var(--brand); font-size: 13px; font-weight: 700; letter-spacing: .16em; }
.part-title { margin: 8px 0 14px; font-size: 38px; line-height: 1.2; letter-spacing: -.02em; }
.part-desc { margin: 0 0 26px; max-width: 620px; color: var(--ink-soft); font-size: 14.5px; line-height: 1.85; }
.part-chapters { display: flex; flex-direction: column; gap: 8px; max-width: 700px; }
.part-chapter { display: flex; align-items: center; gap: 14px; padding: 12px 14px; border: 1px solid var(--line); border-radius: var(--radius); background: #fff; color: var(--ink); }
.part-chapter:hover { border-color: var(--brand); text-decoration: none; background: #fbfdff; }
.part-chapter-num { width: 34px; height: 34px; display: grid; place-items: center; flex: 0 0 auto; border-radius: 2px; background: var(--brand-soft); color: var(--brand-deep); font-size: 12px; font-weight: 700; }
.part-chapter-main { min-width: 0; flex: 1; }
.part-chapter-main b { display: block; font-size: 14px; font-weight: 600; }
.part-chapter-main em { display: block; margin-top: 1px; color: var(--muted); font-style: normal; font-size: 12px; line-height: 1.5; }
.part-chapter-arrow { color: var(--brand); font-size: 14px; }

/* 正文排版 */
.chapter-body { font-size: 15px; line-height: 1.9; color: #26323d; overflow-wrap: break-word; }
.chapter-body > *:first-child { margin-top: 0; }
.chapter-body h2 { margin: 42px 0 16px; padding-top: 18px; border-top: 1px solid var(--line); font-size: 22px; line-height: 1.4; letter-spacing: -.01em; color: var(--ink); scroll-margin-top: 70px; }
.chapter-body h3 { margin: 28px 0 10px; font-size: 17.5px; line-height: 1.45; color: var(--ink); }
.chapter-body h4 { margin: 20px 0 8px; font-size: 15.5px; line-height: 1.45; color: var(--ink); }
.chapter-body p { margin: 10px 0; }
.chapter-body strong { color: #111b24; font-weight: 650; }
.chapter-body ul, .chapter-body ol { margin: 10px 0 16px; padding-left: 24px; }
.chapter-body li { margin: 4px 0; }
.chapter-body li > ul, .chapter-body li > ol { margin: 4px 0 6px; }
.chapter-body li.task-item { list-style: none; margin-left: -20px; }
.chapter-body li.task-item input { margin: 0 7px 0 0; vertical-align: -1px; accent-color: var(--brand); }
.chapter-body code { padding: 2px 5px; border-radius: 3px; background: #f1f4f7; color: #1f3346; font-family: var(--mono); font-size: .88em; }
.chapter-body a { border-bottom: 1px solid rgba(0, 107, 174, .25); }
.chapter-body a:hover { border-bottom-color: var(--brand); text-decoration: none; }
.chapter-body hr { margin: 26px 0; border: 0; border-top: 1px solid var(--line); }
.lead-quote { margin: 0 0 20px; padding: 12px 16px; border-left: 3px solid var(--brand); background: var(--brand-soft); color: #334155; font-size: 13.5px; line-height: 1.85; }
.lead-quote p { margin: 0; }

/* 表格 */
.table-scroll { margin: 14px 0 22px; overflow-x: auto; border: 1px solid var(--line); border-radius: var(--radius); }
table { width: 100%; border-collapse: collapse; font-size: 13px; line-height: 1.65; }
th, td { padding: 9px 12px; border-bottom: 1px solid var(--line); border-right: 1px solid #edf0f3; text-align: left; vertical-align: top; }
th:last-child, td:last-child { border-right: 0; }
tr:last-child td { border-bottom: 0; }
thead th { background: #f6f8fa; color: #334155; font-weight: 600; white-space: nowrap; }
tbody tr:hover { background: #fbfdff; }
td code, th code { white-space: nowrap; }

/* 代码块 */
.code-wrap { position: relative; margin: 12px 0 20px; }
.code-wrap pre { margin: 0; padding: 16px 18px; overflow: auto; border: 1px solid #243241; border-radius: var(--radius); background: var(--code-bg); color: var(--code-ink); font-family: var(--mono); font-size: 12.5px; line-height: 1.7; white-space: pre-wrap; word-break: break-word; }
.code-wrap pre code { padding: 0; background: transparent; color: inherit; font-family: inherit; font-size: inherit; white-space: inherit; }
.copy { position: absolute; top: 8px; right: 8px; padding: 3px 8px; border: 1px solid #3d5064; border-radius: 3px; background: #1e2c3a; color: #cbd5e1; font: inherit; font-size: 11px; cursor: pointer; }
.copy:hover { border-color: var(--brand); color: #fff; }

/* 提示块（兼容原 HTML 手册类名） */
.note, .warning, .danger, .success { margin: 14px 0 18px; padding: 12px 15px; border-left: 3px solid var(--brand); background: var(--brand-soft); color: #334155; font-size: 13.5px; line-height: 1.8; border-radius: 0 3px 3px 0; }
.warning { border-left-color: #c99400; background: #fdf7e8; }
.danger { border-left-color: #c9403a; background: #fbeeed; }
.success { border-left-color: #5f9a24; background: #f1f7e9; }
.fault { margin: 14px 0; padding: 14px 16px; border: 1px solid var(--line); border-radius: var(--radius); background: #fff; }
.fault h4 { margin: 0 0 8px; font-size: 15px; }
.fault p { margin: 6px 0; font-size: 13.5px; }
.fault .label { display: inline-block; min-width: 42px; color: var(--brand-deep); font-weight: 600; }
.checklist { list-style: none; padding-left: 0 !important; }
.checklist li { position: relative; padding-left: 24px; }
.checklist li::before { content: "□"; position: absolute; left: 2px; top: 0; color: var(--brand); font-weight: 700; }
.code-wrap pre code { padding: 0 !important; }
pre { font-family: var(--mono); }

/* 响应式 */
@media (max-width: 1120px) {
  .book-layout { grid-template-columns: 1fr; }
  .sidebar { position: fixed; left: 0; top: 52px; z-index: 65; width: 300px; max-width: 84vw; transform: translateX(-102%); transition: transform .2s ease; box-shadow: 0 8px 24px rgba(16,24,40,.12); }
  .sidebar.is-open { transform: translateX(0); }
  .sidebar-backdrop { display: block; position: fixed; inset: 52px 0 0 0; z-index: 64; background: rgba(15,23,42,.35); opacity: 0; pointer-events: none; transition: opacity .2s ease; }
  .sidebar-backdrop.is-open { opacity: 1; pointer-events: auto; }
  .menu-btn { display: inline-grid; place-items: center; }
  .book-main { padding: 18px 16px 60px; }
  .page { padding: 36px 28px 40px; }
  .cover { padding: 32px 30px 36px; min-height: 560px; }
  .cover-main h1 { font-size: 40px; }
  .cover-meta { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .part-divider { padding: 40px 30px; }
}
@media (max-width: 640px) {
  body { font-size: 14px; }
  .topbar { padding: 0 12px; gap: 8px; }
  .topbar-title { display: none; }
  .topbar-actions button { padding: 5px 8px; font-size: 12px; }
  .page { padding: 26px 18px 30px; margin-bottom: 14px; }
  .cover { min-height: 520px; padding: 24px 20px 28px; }
  .cover::after { display: none; }
  .cover-main { padding: 36px 0 30px; }
  .cover-main h1 { font-size: 32px; }
  .cover-desc { font-size: 14px; }
  .cover-meta { grid-template-columns: 1fr 1fr; gap: 10px; }
  .cover-rule { left: 20px; }
  .reading-routes { grid-template-columns: 1fr; }
  .chapter-head h1 { font-size: 25px; }
  .part-title { font-size: 29px; }
  .part-divider { padding: 30px 22px; }
  .chapter-body { font-size: 14.5px; }
  .chapter-body h2 { font-size: 19px; }
  .table-scroll { margin-left: -4px; margin-right: -4px; }
  table { font-size: 12px; }
  th, td { padding: 7px 9px; }
  .to-top { right: 14px; bottom: 14px; }
}

/* 打印 / PDF */
@media print {
  @page { size: A4; margin: 15mm 14mm 16mm; }
  html { background: #fff; scroll-behavior: auto; }
  body { background: #fff; font-size: 10.5pt; line-height: 1.75; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .reading-progress, .topbar, .sidebar, .sidebar-backdrop, .to-top, .copy, .cover-actions, .chapter-foot, .reading-routes { display: none !important; }
  .book-layout { display: block; max-width: none; }
  .book-main { padding: 0; }
  .page { width: 100%; margin: 0; padding: 0; border: 0; border-radius: 0; background: #fff; }
  .cover { min-height: calc(297mm - 31mm); padding: 14mm 4mm 8mm; border-top-width: 4px; page-break-after: always; }
  .cover::after { width: 280px; height: 280px; right: -100px; bottom: -110px; }
  .cover-main { padding: 22mm 0 14mm; }
  .cover-main h1 { font-size: 38pt; }
  .cover-desc { font-size: 13pt; }
  .cover-rule { left: 4mm; }
  .cover-meta { grid-template-columns: repeat(4, 1fr); }
  .part-divider { page-break-before: always; padding: 24mm 4mm 8mm; border-left: 0; border-top: 3px solid var(--brand); }
  .part-title { font-size: 30pt; }
  .chapter { page-break-before: always; }
  .guide-page { page-break-after: always; }
  .chapter-head { page-break-after: avoid; }
  .chapter-head h1 { font-size: 22pt; }
  .chapter-body { font-size: 10.5pt; line-height: 1.78; }
  .chapter-body h2 { font-size: 15pt; margin-top: 20pt; break-after: avoid-page; }
  .chapter-body h3 { font-size: 12.5pt; break-after: avoid-page; }
  .chapter-body h4 { font-size: 11pt; break-after: avoid-page; }
  .lead-quote, .note, .warning, .danger, .success, .fault, .code-wrap, .table-scroll, tr, img { break-inside: avoid; }
  pre, .code-wrap pre { white-space: pre-wrap; word-break: break-word; font-size: 8.6pt; line-height: 1.55; padding: 10px 12px; }
  .table-scroll { overflow: visible; border-radius: 0; }
  table { font-size: 8.8pt; }
  th, td { padding: 5px 7px; }
  thead { display: table-header-group; }
  a { color: var(--brand-deep); border-bottom: 0 !important; text-decoration: none; }
  .chapter-foot { margin-top: 18mm; }
  .guide-body { font-size: 10pt; }
}
`;

// ───────────────────────── 运行时脚本 ─────────────────────────
const js = `
(function () {
  var sidebar = document.getElementById('sidebar');
  var backdrop = document.getElementById('sidebarBackdrop');
  var menuBtn = document.getElementById('menuBtn');
  var search = document.getElementById('tocSearch');
  var progressBar = document.getElementById('progress');
  var currentChapter = document.getElementById('currentChapter');
  var toTop = document.getElementById('toTop');
  var tocChapters = Array.prototype.slice.call(document.querySelectorAll('.toc-chapter'));
  var tocLinks = Array.prototype.slice.call(document.querySelectorAll('.toc-section, .toc-chapter > summary > a, .toc-root'));
  var sections = Array.prototype.slice.call(document.querySelectorAll('.chapter, .guide-page, .part-divider, .cover'));

  function setSidebar(open) {
    if (!sidebar) return;
    sidebar.classList.toggle('is-open', open);
    if (backdrop) backdrop.classList.toggle('is-open', open);
  }
  if (menuBtn) menuBtn.addEventListener('click', function () { setSidebar(!sidebar.classList.contains('is-open')); });
  if (backdrop) backdrop.addEventListener('click', function () { setSidebar(false); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') setSidebar(false);
    if (e.key === '/' && search && document.activeElement !== search) {
      e.preventDefault();
      setSidebar(true);
      search.focus();
    }
  });

  function updateProgress() {
    var doc = document.documentElement;
    var max = doc.scrollHeight - window.innerHeight;
    var ratio = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
    if (progressBar) progressBar.style.width = (ratio * 100).toFixed(2) + '%';
    if (toTop) toTop.classList.toggle('is-visible', window.scrollY > 600);
  }
  window.addEventListener('scroll', updateProgress, { passive: true });
  window.addEventListener('resize', updateProgress, { passive: true });
  updateProgress();
  if (toTop) toTop.addEventListener('click', function () { window.scrollTo({ top: 0, behavior: 'smooth' }); });

  // 复制代码块
  Array.prototype.forEach.call(document.querySelectorAll('.copy'), function (btn) {
    btn.addEventListener('click', function () {
      var wrap = btn.closest('.code-wrap');
      var code = wrap ? wrap.querySelector('code') : null;
      if (!code) return;
      var text = code.innerText;
      function done() {
        var prev = btn.textContent;
        btn.textContent = '已复制';
        window.setTimeout(function () { btn.textContent = prev; }, 1200);
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(function () {});
      } else {
        var ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); done(); } catch (err) {}
        document.body.removeChild(ta);
      }
    });
  });

  // 打开当前章节目录
  function openChapter(key) {
    tocChapters.forEach(function (detail) {
      if (detail.dataset.target === key) detail.open = true;
    });
  }
  function markActive(hash) {
    if (!hash) return;
    tocLinks.forEach(function (a) {
      var active = a.getAttribute('href') === '#' + hash;
      a.classList.toggle('is-active', active);
      if (active) {
        var detail = a.closest('.toc-chapter');
        if (detail) {
          detail.classList.add('is-active');
          detail.open = true;
        }
      }
    });
    tocChapters.forEach(function (detail) {
      var a = detail.querySelector('summary > a');
      if (!a || a.getAttribute('href') !== '#' + hash) detail.classList.remove('is-active');
    });
    var target = document.getElementById(hash);
    if (target) {
      var ch = target.closest('.chapter');
      if (ch) {
        if (currentChapter) currentChapter.textContent = ch.getAttribute('data-title') || ch.getAttribute('data-chapter') || '';
        openChapter(ch.id);
      } else if (hash === 'cover') {
        if (currentChapter) currentChapter.textContent = '封面';
      } else if (hash === 'guide') {
        if (currentChapter) currentChapter.textContent = '本书导读';
      } else {
        var part = target.closest('.part-divider');
        if (part) currentChapter.textContent = part.querySelector('.part-title') ? part.querySelector('.part-ordinal').textContent + ' · ' + part.querySelector('.part-title').textContent : '';
      }
    }
  }
  // 点击目录链接后高亮
  tocLinks.forEach(function (a) {
    a.addEventListener('click', function () {
      var href = a.getAttribute('href') || '';
      if (href.charAt(0) === '#') markActive(href.slice(1));
      if (window.innerWidth <= 1120) setSidebar(false);
    });
  });

  // 目录搜索
  if (search) {
    search.addEventListener('input', function () {
      var kw = search.value.trim().toLowerCase();
      tocChapters.forEach(function (detail) {
        var chapterLink = detail.querySelector('summary > a');
        var chapterText = chapterLink ? chapterLink.textContent.toLowerCase() : '';
        var chapterMatch = !kw || chapterText.indexOf(kw) !== -1;
        var anySection = false;
        Array.prototype.forEach.call(detail.querySelectorAll('.toc-section'), function (link) {
          var match = !kw || chapterMatch || link.textContent.toLowerCase().indexOf(kw) !== -1;
          link.classList.toggle('toc-hidden', !match);
          if (match && kw) anySection = true;
        });
        var show = chapterMatch || anySection;
        detail.classList.toggle('toc-hidden', !show);
        if (kw && show) detail.open = true;
      });
      Array.prototype.forEach.call(document.querySelectorAll('.toc-part'), function (part) {
        var visible = Array.prototype.some.call(part.querySelectorAll('.toc-chapter'), function (d) { return !d.classList.contains('toc-hidden'); });
        part.classList.toggle('toc-hidden', !visible);
      });
    });
  }

  // 首屏直接定位 / 滚动时更新当前章节
  function currentAnchorOnScroll() {
    var y = window.scrollY + 110;
    var found = null;
    sections.forEach(function (sec) {
      if (sec.offsetTop <= y) found = sec.id;
    });
    if (!found) return;
    if (found === 'cover') { if (currentChapter) currentChapter.textContent = '封面'; return; }
    if (found === 'guide') { if (currentChapter) currentChapter.textContent = '本书导读'; return; }
    var el = document.getElementById(found);
    if (el && el.classList.contains('chapter')) {
      if (currentChapter) currentChapter.textContent = el.getAttribute('data-title') || '';
      var activeLinks = tocLinks.filter(function (a) { return a.getAttribute('href') === '#' + found; });
      activeLinks.forEach(function (a) {
        var detail = a.closest('.toc-chapter'); if (detail) { detail.classList.add('is-active'); detail.open = true; }
      });
      tocChapters.forEach(function (d) { if (d.dataset.target !== found) d.classList.remove('is-active'); });
    } else if (el && el.classList.contains('part-divider')) {
      var ordinal = el.querySelector('.part-ordinal'), title = el.querySelector('.part-title');
      if (currentChapter && ordinal && title) currentChapter.textContent = ordinal.textContent + ' · ' + title.textContent;
    }
  }
  var ticking = false;
  window.addEventListener('scroll', function () {
    if (ticking) return;
    ticking = true;
    window.requestAnimationFrame(function () { currentAnchorOnScroll(); ticking = false; });
  }, { passive: true });

  // 支持 URL 锚点直达
  setTimeout(function () {
    if (location.hash) {
      var id = decodeURIComponent(location.hash.slice(1));
      markActive(id);
      var target = document.getElementById(id);
      if (target) target.scrollIntoView();
    }
  }, 30);
})();
`;

// ───────────────────────── 拼装 HTML ─────────────────────────
const tocHtml = buildTocHtml();
const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="color-scheme" content="light">
<meta name="description" content="客策 ServHub 项目管理平台全套手册合订本（使用手册、维护手册、小白上手手册、安装更新与运维手册、多租户部署与平台管理、产品白皮书、宣传手册、评委体验指南、BI 数据口径说明）">
<title>客策 ServHub 项目管理平台 · 全套手册</title>
<style>${css}</style>
</head>
<body>
<div class="reading-progress"><i id="progress"></i></div>
<header class="topbar">
  <button class="menu-btn" id="menuBtn" type="button" aria-label="打开目录">☰</button>
  <div class="topbar-title">客策 ServHub <span>全套手册</span></div>
  <div class="topbar-chapter" id="currentChapter">封面</div>
  <div class="topbar-actions">
    <button type="button" id="printBtn" class="primary">打印 / 保存 PDF</button>
  </div>
</header>
<div class="book-layout">
  <aside class="sidebar" id="sidebar">
    <div class="side-brand">
      <div class="mark">S</div>
      <div><b>客策 ServHub</b><span>项目管理平台 · 全套手册</span></div>
    </div>
    <div class="toc-search-wrap">
      <input id="tocSearch" type="search" placeholder="搜索章节 / 小节" aria-label="搜索目录">
      <kbd>/</kbd>
    </div>
    <nav class="book-toc" id="bookToc" aria-label="全书目录">${tocHtml}</nav>
    <div class="side-foot">
      版本日期 ${VERSION_DATE}<br>
      共 ${chapters.length} 份手册合订 · 单文件离线可读<br>
      点击右上角可打印或导出 PDF
    </div>
  </aside>
  <div class="sidebar-backdrop" id="sidebarBackdrop"></div>
  <main class="book-main" id="bookMain">
    ${coverHtml}
    ${introHtml}
    ${bookContentHtml}
  </main>
</div>
<button class="to-top" id="toTop" type="button" aria-label="回到顶部">↑</button>
<script>${js}</script>
</body>
</html>
`;

fs.writeFileSync(OUT_FILE, html, 'utf8');
console.log(`[handbook] generated ${path.relative(ROOT, OUT_FILE)} (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB), chapters=${chapters.length}, parts=${parts.length}`);
