<div align="center">

<img src="docs/assets/brand/logo.png" width="96" height="96" alt="ServHub Logo" />

# Kece ServHub Project Management Platform

**A one-stop project management and collaboration platform for delivery teams**

From project initiation, contracts and milestones to tasks and timesheets, quality inspections, performance settlement, risk control, OA approvals, knowledge base, BI analytics, HR & cost management and training, ServHub covers the entire project delivery lifecycle in one system.

One codebase supports both **multi-tenant SaaS** and **single-instance deployment**. The open-source free edition is free forever for up to 10 active accounts.

[![star](https://gitee.com/xelloss-zhanggangan/servhub-cloud/badge/star.svg?theme=gvp)](https://gitee.com/xelloss-zhanggangan/servhub-cloud/stargazers)
[![fork](https://gitee.com/xelloss-zhanggangan/servhub-cloud/badge/fork.svg?theme=gvp)](https://gitee.com/xelloss-zhanggangan/servhub-cloud/members)
![license](https://img.shields.io/badge/License-AGPL--3.0%20%7C%20Commercial-0085D0?style=flat-square)
![edition](https://img.shields.io/badge/Free%20Edition-10%20Users%20Forever-8FC31E?style=flat-square)
![stack](https://img.shields.io/badge/Stack-NestJS%20%C2%B7%20React%20%C2%B7%20PostgreSQL%20%C2%B7%20Docker-0085D0?style=flat-square)

[简体中文](README.md) · [English](README.en.md)

[Live Demo](https://cdkf.work/servhub-cloud/) · [Features](#-feature-matrix) · [Quick Start](#-quick-start) · [Documentation](#-documentation) · [Commercial License](#commercial-license)

</div>

---

## Overview

ServHub is a **production-ready project delivery management platform**, not just a task board. It unifies the parts of project delivery that are usually fragmented — project process, delivery tickets, quality and performance, risk control, approvals and collaboration, knowledge management, and workforce cost — under one data model and permission system, eliminating repeated exports, imports, and inconsistent metrics across tools.

**Highlights:**

- **End-to-end project delivery**: Project Workspace, Projects & Contracts, milestones, tasks, members, timesheets, and acceptance — a full loop from initiation to delivery
- **Operational closed loop**: Quality inspections, performance plans and settlement, risk rules and events quantify delivery quality and team output
- **Extensible business objects**: Business object engine with custom entities, fields, filters, layouts, and workflows; tickets support multi-status workflows and generic OCR extraction with field backfill
- **Collaboration & knowledge**: Standard OA approvals, recurring to-dos, knowledge base (version rollback, Feishu sync, AI Q&A), and Training Academy (courses, exams, simulations, points and badges)
- **Analytics**: BI Studio with database / HTTP API / online sheet data sources, datasets, charts, dashboards and big screens
- **HR & cost**: 360° employee profiles, scheduling and attendance, leave and balances, payroll and tax, workforce forecasting for multiple industries (online service, call center Erlang C, etc.), and a cost calculation center
- **Multi-tenant ready**: Switch between single-instance and multi-tenant mode; all business tables are isolated by tenant; manage tenant provisioning, subscriptions, and modules in the UI
- **Security & compliance**: China MLPS Level 2 (等保二级) hardening — password policy, login throttling, two-factor authentication, security headers, rich-text and upload validation, credential encryption, hash-chained audit logs, page watermark, automated backup and restore drills
- **Open integration**: Dedicated API user tokens, capability auto-discovery, entity-level action whitelists, data scopes (self / team / all), and call logs
- **Classic Blue-Green UI**: Default classic blue-green theme (primary blue `#0085D0` + accent green `#8FC31E`), white space, flat zero-shadow design, consistent visuals across installer and application
- **Bilingual UI (Simplified Chinese / English)**: Choose the language in the installer, from the login page, the avatar menu, or Settings → Language. Instance default language and personal preferences are managed separately. UI copy across the installer, login/activation, navigation shell, settings and business pages is localized; user-entered business data (project names, people, knowledge docs, etc.) is not machine-translated.

## Use Cases

- **Project delivery teams**: implementation, system integration, outsourcing, consulting and engineering teams managing initiation, contracts, milestones, tasks, timesheets and acceptance in one system
- **Service operations teams**: operations centers needing ticket workflows, quality inspection, performance settlement and risk monitoring
- **Growing companies**: teams replacing fragmented tools with one system covering OA approvals, knowledge base, training/exams, HR and BI reports
- **Private deployment & compliance**: organizations requiring data sovereignty, single-instance deployment, and MLPS Level 2 hardening
- **Multi-tenant SaaS operators**: platform teams needing tenant isolation, subscription plans and seat management

## Live Demo

- **Demo URL**: <https://cdkf.work/servhub-cloud/>
- The login page displays a guest demo account. The demo environment **automatically resets to the initial dataset every day at 00:00 (Beijing time)** — feel free to explore all modules.
- Demo data includes 121 accounts, 120 employees, 24 projects, 377 tasks, 168 tickets, plus sample data for quality inspections, performance, risk, approvals, training, knowledge base, BI and HRMS.

## Screenshots

<table>
  <tr>
    <td width="50%" align="center"><img src="docs/assets/screenshots/02-项目工作台.jpg" alt="Project Workspace" /><br/><sub><b>Project Workspace</b>: delivery overview and to-do aggregation</sub></td>
    <td width="50%" align="center"><img src="docs/assets/screenshots/03-项目与合同.jpg" alt="Projects & Contracts" /><br/><sub><b>Projects & Contracts</b>: full lifecycle, milestones and contract management</sub></td>
  </tr>
  <tr>
    <td width="50%" align="center"><img src="docs/assets/screenshots/04-项目质检考核.jpg" alt="Quality Inspection" /><br/><sub><b>Quality Inspection</b>: template-based inspections and scoring</sub></td>
    <td width="50%" align="center"><img src="docs/assets/screenshots/05-绩效与结算.jpg" alt="Performance & Settlement" /><br/><sub><b>Performance & Settlement</b>: plans, rules and settlement records</sub></td>
  </tr>
  <tr>
    <td width="50%" align="center"><img src="docs/assets/screenshots/07-HRMS人事管理.jpg" alt="HRMS Management" /><br/><sub><b>HRMS</b>: employee profiles and organization management</sub></td>
    <td width="50%" align="center"><img src="docs/assets/screenshots/09-培训学院课程.jpg" alt="Training Academy" /><br/><sub><b>Training Academy</b>: courses, exams and learning paths</sub></td>
  </tr>
  <tr>
    <td width="50%" align="center"><img src="docs/assets/screenshots/11-知识库.jpg" alt="Knowledge Base" /><br/><sub><b>Knowledge Base</b>: folders, versions and in-app Q&A</sub></td>
    <td width="50%" align="center"><img src="docs/assets/screenshots/12-审批中心.jpg" alt="Approval Center" /><br/><sub><b>Approval Center</b>: multi-level approvals and custom forms</sub></td>
  </tr>
</table>

## Feature Matrix

| Area | Capabilities |
|---|---|
| **Project Operations** | Project Workspace, Projects & Contracts (lifecycle / milestones / tasks / members / timesheets / acceptance), quality inspections, performance plans & settlement, risk control (rules & events) |
| **Delivery & Tickets** | Multi-status tickets, custom fields and layouts, **ticket routing** (condition rules for auto-dispatch, round-robin / least-load assignment, fallback rules, manual reroute, routing logs), generic OCR (full-text recognition, 16 preset fields, custom regex and backfill mapping, Chinese model, screenshot preprocessing, typo dictionary) |
| **Business Object Engine** | Custom entities and fields, conditional filters, layout editor, workflows and action extensions |
| **OA & Collaboration** | Approval flows and custom forms (15 field types), multi-level approvals (up to 10 levels), any/ all sign, transfer / add sign / return / withdraw / urge / cc, recurring to-dos, announcements and notification center |
| **Knowledge Base** | FAQ and best practices, version rollback, recycle bin, tag search, Feishu sync, AI Q&A and suggested replies |
| **Training Academy** | Courses & lessons, question bank & exams, AI question generation, scenario simulations, practical tasks, points & badges, certificates, leaderboard and community |
| **BI Studio** | Data sources (database / HTTP API / online sheets), datasets (Excel / CSV upload, calculated fields, refresh & export), charts, dashboards & big screens, data insight & ad-hoc query (dimensions / measures / filters / charts / CSV / AI interpretation), share management and snapshots |
| **HR & Cost** | 360° employee profiles and contracts, onboarding/transfer/leave, departments & positions, scheduling & attendance, leave & balances, social insurance & tax, payslips self-service; multi-industry forecasting (e-commerce service / call center Erlang C / online service & tickets / generic workload); Cost Calculation Center |
| **Platform Management** | Multi-tenant mode switch, tenant provisioning & subscriptions, modules and expiry, admin password reset, license status and seat management |
| **Security & Audit** | Full operation audit logs (tamper-proof hash chain, filters and pagination, CSV export, real client IP), employee activity logs, page operator watermark; MLPS Level 2 hardening items and CI checks |
| **Open Integration** | API users and dedicated tokens (`X-API-Token`), capability auto-discovery, entity action whitelists and data scopes (self / team / all), enable/disable and expiry, call logs |
| **Localization** | Simplified Chinese / English UI; language selection in installer, login page, instant switch from avatar menu, instance default language in Settings (`site.language`); covers installer, auth pages, navigation, top bar, settings and business page UI copy (~12,000-entry dictionary loaded on demand) |
| **AI Capabilities** | Customizable AI prompt templates for training questions / scenarios / knowledge Q&A and suggested replies / BI insights, editable in the UI and restorable to defaults |

## Architecture

```text
                Browser / Mobile / API Clients
                              │ HTTPS
              ┌───────────────┴───────────────┐
              │   Nginx reverse proxy / static │
              └───────┬───────────────┬───────┘
                      │               │
              React SPA (Vite)   NestJS API
              Ant Design 5 /     Guards · RBAC · Audit
              ECharts            Prisma ORM · Scheduled jobs
                      │               │
                      │       ┌───────┼────────────┬─────────────┐
                      │       │       │            │             │
                      │  PostgreSQL 16  License/Config    Telemetry
                      │               │  lock (Ed25519)   async queue
                      │               │
                      │          embed-proxy (third-party embed proxy)
                      └───────────────────────────────────
```

| Layer | Technology |
|---|---|
| Backend | NestJS + Prisma + PostgreSQL 16, modular monolith |
| Frontend | React + TypeScript + Vite + Ant Design 5 / Pro Components + ECharts |
| Deployment | Docker Compose: Nginx frontend + NestJS backend + PostgreSQL + standalone embed proxy |
| Engineering | npm workspaces monorepo with shared types and validation |
| Runtime modes | `DEPLOY_MODE=single` (single instance) / `DEPLOY_MODE=multi` (multi-tenant SaaS) |

### Browser Support

- Chrome / Edge 80+, Firefox 78+, Safari 14+ (macOS / iOS 14+); dual-engine browsers such as 360 / QQ / Sogou should use speed mode
- Internet Explorer (including IE mode) is not supported; use the latest two major versions in production
- Build target is fixed to `es2020 + chrome80 / edge80 / firefox78 / safari14` with fallbacks for `ResizeObserver`, `crypto.randomUUID`, `dvh`, container queries, etc.

## Editions & Licensing

| Edition | Active accounts | OEM branding & legal texts | How to get it |
|---|---|---|---|
| **Open-source Free Edition** | Up to 10 active accounts, **free forever** | Not included (default brand and default legal texts) | Ready out of the box, no activation code; leave license fields blank in the installer |
| **Commercial License** | Seat limit defined by activation code (can exceed 10) | Included (custom brand appearance, user agreement, privacy policy, copyright statement) | Buy an activation code and activate under Settings → License |

- **Active account definition**: accounts with `status = active` and not deleted, counted across all tenants; disabling or deleting an account releases the seat immediately.
- **Commercial activation**: activation codes are issued by the vendor license server, supporting online activation and a 7-day emergency offline code. When a license expires, is revoked or fails validation, the instance automatically falls back to the free edition (10 active seats, no OEM) — **data is never locked**.
- **Upgrading from free**: admins go to Settings → License and enter both the **Client Key and activation code** provided by the vendor; changes take effect immediately without restart. Both fields can also be filled in the installer.
- **OEM branding**: commercial licenses can customize Logo / dark Logo / favicon, expanded and collapsed titles, browser title, login title and subtitle, login button text, login/activation background, and footer copyright. In the free edition these fields are fixed to defaults, and user agreement, privacy policy, copyright statement and version cannot be modified; menu names, order, visibility and announcements are unaffected.
- **Concurrent devices**: the free edition limits each account to **1 online device** (signing in on a new device immediately invalidates the old session); after activation, adjust from 0 to 50 devices under Settings → Session Security (0 = unlimited).
- **Configuration lock vs. activation lock**: the **configuration lock** is independent of license status and verifies the signed license configuration, environment consistency, and backend/shared build artifact profile. Any tampering with config or code locks the system immediately (requires the vendor maintenance password to unlock; see [LICENSE_CONFIG_LOCK.md](LICENSE_CONFIG_LOCK.md)). The **activation lock** only governs commercial entitlements based on license validity and falls back to the free edition without blocking business operations.
- **Telemetry & privacy**: all editions periodically (default every 24 hours) report instance, device and basic account information to the license server for licensing statistics and security auditing (installation ID, version, hostname, OS/arch/CPU/memory, MAC digest, organization/workspace names, and up to 100 accounts with username/name/email/roles/status/login time). Reports are queued locally when offline and retried; disabled in development by default.
- **AI protection notice**: core license/config-lock files include an AI-assistant protection header. When the configuration lock triggers, an `integrity.violation` event including device information is reported to the license management system.

## Quick Start

### Option 1: One command + browser installer (recommended)

Run as root on your server:

```bash
git clone https://gitee.com/xelloss-zhanggangan/servhub-cloud.git /opt/servhub
cd /opt/servhub
sudo bash install-online.sh
```

The script installs Docker, pulls the code, starts the installer wizard, and prints a tokenized URL:

```text
Open in your browser: http://<server-ip>:8099/?token=xxxxxxxx
```

The port is selected automatically: `80` first, then `8080`, then `8099`; use the URL printed in the terminal.

Wizard flow: environment check → license (optional, skip for free edition) → admin account → data disk → one-click install. At the end it shows the access URL, admin account and initial password.

- Leave license fields empty: installs automatically as the **open-source free edition**, no later activation required.
- Fill license fields: commercial license is activated automatically after installation and OEM branding is unlocked; activation failure does not block installation and can be retried under Settings → License.
- **Interface language**: choose 简体中文 / English in the top-right of the installer; the selected language is written to the instance setting `site.language` as the system default UI language.

After installation the wizard can be closed (`pkill -f installer/server.py`); the system keeps running.

### Option 2: Manual Docker Compose deployment

```bash
git clone --depth 1 https://gitee.com/xelloss-zhanggangan/servhub-cloud.git /opt/servhub
cd /opt/servhub
chmod +x deploy.sh
./deploy.sh --setup
```

- Default port is `8090`, initial admin account is `admin`. First login forces a password change (at least 8 characters with complexity requirements, cannot reuse the last 5 passwords, expires after 90 days by default).
- The installer automatically generates `TWO_FACTOR_SECRET` and `CONFIG_ENCRYPTION_SECRET` and writes them to `.env.production`.
- Re-running the same command upgrades the deployment: `.env.production` and Docker volumes are preserved, `down -v` is never executed, and local source changes are not overwritten.

### Production Embed Proxy

To embed third-party pages that reject iframes, configure a separate HTTPS subdomain for the standalone embed proxy:

```env
EMBED_PROXY_PUBLIC_URL=https://embed.example.com
EMBED_PROXY_SECRET=Replace with a random value of at least 32 characters
```

Proxy `embed.example.com` to port `8091` with a valid HTTPS certificate. The main site and `embed-proxy` must share exactly the same `EMBED_PROXY_SECRET`.

## Interface Fonts

- The UI renders with **system fonts only** — **no embedded fonts** (no `@font-face`, no bundled `.woff/.ttf/.otf` files).
- Font stack: `"PingFang SC", "Microsoft YaHei", "微软雅黑", "Noto Sans CJK SC", ...` — macOS / iOS uses system PingFang, Windows uses Microsoft YaHei, Linux / Android falls back to Noto Sans CJK. Cards, exported HTML, ECharts charts and the installer share the same stack.

## Interface Language

- **Supported languages**: Simplified Chinese (`zh-CN`, default) and English (`en-US`); the dictionary and switcher are extensible to more languages.
- **At install time**: use the language selector in the top-right of the installer to switch immediately during installation; the choice is written to the instance setting `site.language`.
- **Day-to-day switching**:
  - Avatar menu → "切换语言 / Language": switches the current browser UI and remembers the preference.
  - "Settings → Language": all accounts can switch the local interface language; administrators with `Setting:update` can also **save the current language as the system default**, effective immediately for new visitors and users without a personal preference.
- **Configuration**: the instance default language is stored in system setting `site.language` (`zh-CN` or `en-US`), editable under Settings → Language.
- **Coverage**: English covers the installer, login / forgot-password / activation pages, the navigation shell (sidebar, page tabs, top bar search and attendance, notifications, avatar menu), all Settings tabs and the UI copy, form labels, table headers, status tags, prompts and error messages on business pages. The dictionary consists of `packages/frontend/src/i18n/messages.ts` (core shell) and `packages/frontend/public/i18n/en-runtime.json` (~12,000 entries, lazy-loaded in English mode). User-entered business data (project names, people's names, knowledge docs, announcements, etc.) is not auto-translated and stays in its original language.

## Documentation

| Document | Audience |
|---|---|
| [Complete Handbook (combined HTML)](docs/ServHub-全套手册.html) · [PDF](docs/ServHub-全套手册.pdf) | Everything in one file, suitable for offline reading / printing |
| [Product Whitepaper](docs/产品白皮书.md) | Product overview, architecture and boundaries |
| [Brochure](docs/宣传手册.md) | External introduction and pre-sales communication |
| [User Manual](docs/使用手册.md) | Administrators and business users, module by module |
| [Maintenance Manual](docs/维护手册.md) | Operations and support: deployment, upgrades, backups, troubleshooting |
| [Getting Started Guide](docs/小白上手手册.md) | First-time users, from installation to daily use |
| [Multi-tenant Deployment & Platform Management](docs/多租户部署与平台管理.md) | Platform admins: tenants, mode switching, subscriptions and licensing |
| [Installation, Upgrade & Operations Manual](docs/ServHub-安装更新与运维手册.html) | Complete installation, upgrade and troubleshooting steps |
| [BI Data Semantics](docs/bi-data-semantics.md) | Analysis definitions and export reconciliation rules |
| [Configuration Lock & Release Notes](LICENSE_CONFIG_LOCK.md) | Configuration lock, activation lock, artifact profile and telemetry |

## Project Structure

```text
servhub-cloud/
├── packages/
│   ├── backend/          # NestJS API service, Prisma models and business modules
│   ├── frontend/         # React + Vite + Ant Design 5 web app
│   └── shared/           # Shared types and constants
├── installer/            # Online installation wizard
├── scripts/              # Build, release, verification and ops scripts
├── config/               # License configuration and build artifact profile
├── docs/                 # Manuals, documentation and screenshots
├── nginx-videos/         # Static media proxy configuration for training videos
├── wiki/                 # Gitee Wiki source pages
├── docker-compose.yml    # Production orchestration
├── deploy.sh             # Manual deploy / upgrade script
└── install-online.sh     # One-command online installer entry
```

## Security & Compliance

- **MLPS Level 2 hardening**: password policy and forced password change at first login, persistent login throttling, two-factor authentication, security response headers, CORS allowlist, rich-text sanitization, upload type and file signature validation, encrypted credentials at rest, automated backup and restore drills, CI checks
- **Authorization**: role-based access control (RBAC) + permission codes + data scopes (self / team / all), validated on both frontend and backend
- **Audit trail**: operation logs with real client IP, tamper-proof hash chain, filtering, pagination and CSV export
- **Sensitive operation protection**: license configuration and build artifacts are verified with Ed25519 signatures; tampering triggers the configuration lock and an alert
- **Production checklist**: replace default secrets, enable HTTPS, avoid exposing the database port publicly, and perform restore drills regularly

## Contributing

1. **Report issues**: submit bugs or feature requests in [Gitee Issues](https://gitee.com/xelloss-zhanggangan/servhub-cloud/issues) with reproduction steps and environment details
2. **Contribute code**: fork the repository → create a branch → implement and self-test → submit a Pull Request describing the change and impact
3. **Improve docs**: add case studies, deployment tips or documentation fixes
4. **Share**: if ServHub helps you, star the repository and recommend it to your team

Before submitting code, please make sure local builds and tests pass, no secrets or environment configs are committed, and related documentation is updated.

## Open-source License

This project is dual-licensed under **GNU Affero General Public License v3.0 (AGPL-3.0) + Commercial License**: the open-source edition (up to 10 active accounts) is free forever under AGPL-3.0. For more than 10 active accounts, OEM branding, custom legal texts, closed-source usage or long-term technical support, please obtain a commercial license. AGPL-3.0 permits modifying the source code; the free edition's restrictions on user agreements, privacy policy, copyright statement and OEM branding are product features and commercial licensing rules and do not alter source-code rights granted by AGPL-3.0.

### Open source is not a shield from responsibility

Open source is a way to collaborate transparently — **it does not mean you can use, modify or redistribute the software without obligations**. Please read carefully before use:

- **AGPL-3.0 is a strong copyleft license**: if you modify the source code or build derivative works, **you must release all modified source code under the same license**, including new features, fixes and custom modules.
- **Network services must also be open source**: even if you only provide the software over a network (for example as a SaaS project delivery platform), you must make the corresponding source code available to all users of that service. **This is not a loophole — it is the core of the license.**
- **Removing copyright and license notices is a violation**: original copyright notices and license texts must be retained in any modification or redistribution.
- **OEM branding boundaries**: removing or replacing system branding and copyright notices is prohibited in the free edition (enforced by code and licensing); commercial licenses permit OEM branding within the licensed scope.
- **Trademarks & brand**: the project name, Logo and related brand marks are not automatically licensed by the open-source license. Without permission, do not use the project name or brand for promotion or derivative product naming.
- **No warranty**: the software is provided "as is", without any express or implied warranty, including merchantability, fitness for a particular purpose and non-infringement. Users bear all risks of use.
- **Consequences of violation**: violating AGPL-3.0 automatically terminates your license rights; the copyright holder may demand cessation of use, public apology and compensation, and reserves the right to pursue legal liability.

### Commercial License

If you need more than 10 active accounts, OEM branding, or to use, modify or redistribute the software without disclosing source code (for example in closed-source commercial projects or branded deliveries), please obtain a commercial license.

Commercial licensing contact: WeChat `unknownuser0726`, phone `+86 18848275667`, website <https://cdkf.work>.

## Donate & Support

ServHub will always keep the open-source free edition free forever for up to 10 active accounts. **Donations are completely voluntary, do not affect any features or licensing, and are not a substitute for a commercial license.**

### When donating makes sense

- You use the free edition for personal learning, internal trials or a small team, and it genuinely solves your problem or saves time
- Your team relies on the free edition for project delivery and avoids buying some commercial project management software
- You appreciate the author's ongoing maintenance and want to support servers, bandwidth, domain and certificates, test devices, documentation and releases
- You already bought a commercial license and still want to support the project's long-term development (completely voluntary)

### When donations are not a substitute

- You need **more than 10 active accounts**, **OEM branding**, custom legal texts or closed-source commercial use: get a formal license via [Commercial License](#commercial-license)
- You need explicit SLAs, delivery timelines or contractual guarantees: please contact us for commercial licensing / business cooperation — donations are not a service commitment

### Donation Methods

<table>
  <tr>
    <th align="center">WeChat Pay</th>
    <th align="center">Alipay</th>
    <th align="center">Author's WeChat</th>
  </tr>
  <tr>
    <td align="center"><img src="docs/assets/donate/wechat-pay.jpg" width="220" alt="WeChat Pay QR code" /></td>
    <td align="center"><img src="docs/assets/donate/alipay.jpg" width="220" alt="Alipay QR code" /></td>
    <td align="center"><img src="docs/assets/donate/wechat-contact.jpg" width="220" alt="Author's WeChat QR code" /></td>
  </tr>
  <tr>
    <td align="center">Scan with WeChat Pay</td>
    <td align="center">Scan with Alipay</td>
    <td align="center">Scan to add the author on WeChat: <code>unknownuser0726</code><br/>(discussion / feedback / cooperation / commercial licensing)</td>
  </tr>
</table>

- When donating you may optionally leave your Gitee username in the note so we can thank you; leaving it blank is perfectly fine too.
- Donations are used for project maintenance and open-source infrastructure; no specific return is promised, and free-edition features and licensing rules never change because of a donation.

---

<div align="center">

**If ServHub helps your project delivery, please give it a Star ⭐ to support continued maintenance**

</div>
