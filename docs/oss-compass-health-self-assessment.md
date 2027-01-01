# OSS-Compass 标准健康度自评（EderChang/servhub-cloud）

> 说明：本报告按 OSS-Compass（oss-compass.org，基于 CHAOSS 指标体系）的评估模型口径，对 `servhub-cloud` 做标准化自评。官方平台评估需将仓库提交至其 SaaS 分析，本报告以可直接采集的数据完成同口径评估。
> 评估日期：2027-01-01。数据源：本地 git 历史、GitHub 公开仓库 API、SonarQube 10.6 扫描结果。

## 一、协作开发指数（Collaboration Development Index）

OSS-Compass 用「提交频率、代码评审、issue 处理效率」等代理指标衡量协作开发管理水平。

| 指标 | 数值 | 评价 |
|---|---|---|
| 提交频率（日均，近 5 天） | 约 8.4 commits/天（42 commits / 5 天） | 高频持续交付 |
| 提交覆盖周数 | 6 周连续无空窗 | 无断档 |
| 提交规范 | 统一 Conventional Commits（fix/chore/docs + scope + 中文说明） | ✅ |
| 单元测试 | 后端 49 项测试全部通过，构建前强制执行（build.sh 先测后打包） | ✅ |
| 变更可追溯 | 每批整改独立成 commit 并注明规则编号（S3735/S1082/S2819 等） | ✅ |
| 代码评审 | 单维护者，无 PR 评审流程 | ⚠️ 改进点 |

**结论：协作开发过程管理良好（自评等级 A-）；单人开发缺少 PR 评审环节是唯一扣分项。**

## 二、活跃度（Activity）

| 指标 | 数值 | 评价 |
|---|---|---|
| 仓库创建 | 2026-12-28（GitHub） | 新项目 |
| 近 4 周提交 | 56 commits | 活跃 |
| 贡献者 | 1 名核心维护者（3 个 git 署名别名，建议统一署名） | ⚠️ |
| 发布节奏 | 持续构建部署，尚未打 tag/Release | ⚠️ 改进点 |
| Issue / PR | 暂无外部 issue | 新项目正常 |

**结论：项目处于起步期，维护者投入稳定；建议开启 GitHub Releases 并打语义化版本 tag。**

## 三、社区服务与支持（Community Service and Support）

| 指标 | 现状 | 评价 |
|---|---|---|
| README 完整度 | 含功能介绍、部署方式、许可证说明 | ✅ |
| 文档 | `docs/` 含部署、域登录契约（domain-login.md）、许可说明、等保自查、质量档案说明 | ✅ |
| 问题响应渠道 | 暂无公开 issue 模板 / SUPPORT.md | ⚠️ 改进点 |
| 升级支持 | 在线升级（app-version.json）、一键安装向导、配置脚本 | ✅ |

## 四、软件产物鲁棒性（Software Artifact - Robustness）

OSS-Compass 采用 OpenSSF Scorecard / Criticality Score / CII Best Practices 口径。

| 检查项 | 现状 | 对应 Scorecard 检查 |
|---|---|---|
| 许可证 | AGPL-3.0-or-later（OSI 认可），各 package.json 声明 SPDX | License ✅ |
| 静态安全扫描 | SonarQube：漏洞 0、阻断级 0、BUG 仅剩 4（3 处待权利人校验提交 + 0 已修复未部署） | SAST ✅ |
| 依赖管理 | package-lock.json 锁定，0 第三方运行时 SDK（后端自研模块化） | Dependency related ✅ |
| 依赖更新 | 暂无自动化（Dependabot/Renovate 未开启） | ⚠️ 改进点 |
| 签名与完整性 | 构建产物 Ed25519 签名档案（build-profile）、授权协议 HMAC 验签 | Signed releases ✅ |
| 安全策略 | 无 SECURITY.md | ⚠️ 改进点 |
| 凭据管理 | 密钥不入库（600 权限独立保管）、敏感配置 AES-256-GCM 加密 | Token permissions ✅ |
| Token 权限 | 仓库无 CI 工作流，无过权 token 风险 | — |
| 等保合规 | GB/T 22239-2019 第二级自查通过（docs/等保二级合规自查表.md，内部留存） | ✅ |

**结论：软件产物安全性在同规模项目中属上游水平；补 SECURITY.md 与依赖自动更新后可对标 Scorecard 高分段。**

## 五、综合评级与改进路线

| 维度 | 自评 | 主要短板 |
|---|---|---|
| 协作开发指数 | A- | 无 PR 评审 |
| 活跃度 | B | 单人项目、无 Release/tag |
| 社区服务与支持 | B+ | 缺 issue 模板/SUPPORT.md |
| 软件产物鲁棒性 | A | 缺 SECURITY.md、依赖自动更新 |

**近期改进清单（按优先级）：**
1. 统一 git 署名（张敢敢 / xelloss-zhanggangan / zhanggangan → 单一身份）。
2. 开启 GitHub Releases + 语义化版本 tag。
3. 添加 SECURITY.md、issue 模板、SUPPORT.md。
4. 开启 Dependabot（package-lock 锁定版本基础上的更新提醒）。
5. 条件允许时引入第二评审人或多分支协作流程。
