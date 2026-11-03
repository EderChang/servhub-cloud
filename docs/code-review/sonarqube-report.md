# ServHub 客服一体化平台 · 代码质量评估报告（SonarQube）

> 扫描时间：2026-11-03 12:16　|　工具：SonarQube 9.9.8 LTS (Community Edition)　|　代码版本：`6355a3a`（main）　|　源文件：412 个 / 114,303 行
>
> 范围：`packages/backend/src`、`packages/frontend/src`、`packages/shared/src`（排除 `node_modules`、`dist`、构建产物）

## 一、结论速览

| 维度 | 评级 | 关键指标 | 判断 |
|---|---|---|---|
| 安全性 | **A** | 漏洞 0 个 / 安全热点 43 处（已评审 0%） | 无直接可利用漏洞；热点以正则回溯（26 处）与 `Math.random`（11 处，经核对均非安全场景）为主，仍需逐条评审 |
| 可靠性 | **C** | 缺陷 13 个（全部 MAJOR） | 其中 1 处为自引用递归（视频播完必现），2 处为分支同值导致的显示/口径偏差，属可修复的真实缺陷 |
| 可维护性 | **A** | 代码异味 762 个，技术债 ≈ 134.5 小时（16.8 人日），债务率 0.2% | 债务率极低但分布极不均匀：问题集中在前端 BI/实体构建与后端 tickets/bi 等少数大文件 |
| 重复率 | 2.5% | 重复行 3,190 行 / 162 块 / 影响 49 个文件 | 已接近 3% 的常见门禁阈值，主要来自分析看板四个面板之间的互相复制 |
| 测试覆盖 | 0% | 待覆盖行 26,507 | 未向 SonarQube 上报任何覆盖率报告，这是当前最大的工程短板 |

**一句话结论**：安全性（A）与可维护性（A）评级达标、重复率 2.5% 仍可控；但 775 条问题中 37% 集中在 15 个文件，认知复杂度最高的 `bi-data.service.ts` 达 750；再叠加 **0% 测试覆盖**，这些核心文件是全系统回归风险最高的地方。

## 二、规模与语言构成

| 指标 | 数值 | 指标 | 数值 |
|---|---|---|---|
| 有效代码行（ncloc） | 114,303 | 源文件数 | 412 |
| 函数数 | 8,784 | 类数 | 299 |
| 圈复杂度合计 | 23,058 | 认知复杂度合计 | 17,518 |
| 注释行占比 | 2.4% | 平均每千行异味 | 6.7 |

| 模块 | 文件数 | 代码行 | 问题数 | 代码异味 | 缺陷 | 认知复杂度 | 每千行异味 |
|---|---|---|---|---|---|---|---|
| 后端 packages/backend | 221 | 46,488 | 338 | 332 | 6 | 9,225 | 7.1 |
| 前端 packages/frontend | 187 | 67,360 | 437 | 430 | 7 | 8,293 | 6.4 |
| 共享 packages/shared | 4 | 455 | 0 | 0 | 0 | 0 | 0.0 |

## 三、问题分布

| 类型 | 数量 | 严重度分布 |
|---|---|---|
| 缺陷 BUG | 13 | 主要 13 |
| 漏洞 VULNERABILITY | 0 | — |
| 代码异味 CODE_SMELL | 762 | 严重 273 / 主要 343 / 次要 145 / 提示 1 |
| **合计** | **775** | 阻断=0　严重=273　主要=356　次要=145　提示=1 |

### 3.1 规则 TOP 10

| # | 规则 | 说明 | 命中 | 占比 | 建议动作 |
|---|---|---|---|---|---|
| 1 | `typescript:S3776` | 函数认知复杂度过高（>15） | 253 | 32.6% | 把长函数按「取数 / 计算 / 落库 / 组装」拆开，用早返回替代深层嵌套 |
| 2 | `typescript:S3358` | 嵌套三元表达式 | 238 | 30.7% | 改成 if/else 或提前赋值的局部变量 |
| 3 | `typescript:S4325` | 多余的类型断言 | 52 | 6.7% | 删掉断言，让类型推导生效，或先修好上游类型 |
| 4 | `typescript:S1128` | 未使用的 import | 45 | 5.8% | 删除未使用导入（还能缩短构建时间） |
| 5 | `typescript:S4624` | 嵌套模板字符串 | 25 | 3.2% | 先拼成变量再嵌入模板 |
| 6 | `typescript:S6353` | 正则可用更简洁写法 | 25 | 3.2% | 用 \d、\w 替代 [0-9]、[a-zA-Z0-9_] |
| 7 | `typescript:S1854` | 无效赋值 | 21 | 2.7% | 删除被立即覆盖的赋值 |
| 8 | `typescript:S6479` | React 列表用数组下标作 key | 19 | 2.5% | 改用业务唯一 id 作为 key |
| 9 | `typescript:S3735` | void 丢弃返回值 | 16 | 2.1% | 去掉无意义的 void，或直接写成 void fn() |
| 10 | `typescript:S1874` | 使用了已废弃 API | 10 | 1.3% | 替换为当前版本推荐的 API |

### 3.2 问题最集中的文件 TOP 15

| # | 文件 | 问题数 | 异味 | 缺陷 | 代码行 | 认知复杂度 |
|---|---|---|---|---|---|---|
| 1 | `packages/backend/src/modules/tickets/tickets.service.ts` | 46 | 46 | 0 | 667 | 274 |
| 2 | `packages/backend/src/modules/bi/bi-data.service.ts` | 38 | 37 | 1 | 1807 | 750 |
| 3 | `packages/frontend/src/pages/bi/components/DashboardView.tsx` | 35 | 34 | 1 | 1833 | 591 |
| 4 | `packages/backend/src/modules/records/records.service.ts` | 23 | 23 | 0 | 2055 | 532 |
| 5 | `packages/frontend/src/pages/entities/EntityBuilder.tsx` | 21 | 21 | 0 | 2910 | 362 |
| 6 | `packages/frontend/src/pages/training/TrainingAdmin.tsx` | 15 | 15 | 0 | 2179 | 201 |
| 7 | `packages/frontend/src/pages/bi/AnalysisView.tsx` | 14 | 14 | 0 | 1248 | 215 |
| 8 | `packages/backend/src/modules/hrms/hrms.service.ts` | 14 | 14 | 0 | 1353 | 232 |
| 9 | `packages/frontend/src/pages/hrms/HrmsManagement.tsx` | 13 | 13 | 0 | 369 | 294 |
| 10 | `packages/backend/src/modules/bi/bi-upload.service.ts` | 13 | 13 | 0 | 1252 | 440 |
| 11 | `packages/backend/src/modules/hrms/hrms-management.service.ts` | 13 | 13 | 0 | 769 | 432 |
| 12 | `packages/backend/src/modules/customer-operations/customer-operations.service.ts` | 12 | 12 | 0 | 1574 | 417 |
| 13 | `packages/frontend/src/pages/bi/components/FieldFilter.tsx` | 11 | 11 | 0 | 296 | 87 |
| 14 | `packages/frontend/src/pages/records/RecordList.tsx` | 11 | 11 | 0 | 1034 | 205 |
| 15 | `packages/frontend/src/layouts/MainLayout.tsx` | 10 | 10 | 0 | 1031 | 162 |

### 3.3 认知复杂度最高的文件

| # | 文件 | 认知复杂度 | 代码行 | 每百行复杂度 |
|---|---|---|---|---|
| 1 | `packages/backend/src/modules/bi/bi-data.service.ts` | 750 | 1807 | 41.5 |
| 2 | `packages/frontend/src/pages/bi/components/DashboardView.tsx` | 591 | 1833 | 32.2 |
| 3 | `packages/backend/src/modules/records/records.service.ts` | 532 | 2055 | 25.9 |
| 4 | `packages/backend/src/modules/analysis/analysis.service.ts` | 445 | 1532 | 29.0 |
| 5 | `packages/backend/src/modules/bi/bi-upload.service.ts` | 440 | 1252 | 35.1 |
| 6 | `packages/backend/src/modules/hrms/hrms-management.service.ts` | 432 | 769 | 56.2 |
| 7 | `packages/backend/src/modules/customer-operations/customer-operations.service.ts` | 417 | 1574 | 26.5 |
| 8 | `packages/frontend/src/pages/entities/EntityBuilder.tsx` | 362 | 2910 | 12.4 |
| 9 | `packages/backend/src/modules/hrms/hrms-attendance.service.ts` | 359 | 1883 | 19.1 |
| 10 | `packages/backend/src/modules/license/license.service.ts` | 342 | 1367 | 25.0 |

### 3.4 重复代码热点

| # | 文件 | 重复行 | 重复率 |
|---|---|---|---|
| 1 | `packages/backend/src/modules/training/training-content.ts` | 264 | 24.2% |
| 2 | `packages/frontend/src/components/AgreementModal.tsx` | 167 | 61.4% |
| 3 | `packages/frontend/src/pages/tickets/TicketList.tsx` | 153 | 19.5% |
| 4 | `packages/backend/src/modules/seeds/seeds.service.ts` | 148 | 17.6% |
| 5 | `packages/frontend/src/pages/analysis/components/DurationPanel.tsx` | 145 | 49.8% |
| 6 | `packages/frontend/src/pages/analysis/components/OverviewPanel.tsx` | 144 | 23.6% |
| 7 | `packages/frontend/src/pages/analysis/components/SlaPanel.tsx` | 130 | 25.1% |
| 8 | `packages/frontend/src/pages/analysis/components/EmployeePanel.tsx` | 125 | 41.0% |
| 9 | `packages/frontend/src/styles/echarts-theme.ts` | 116 | 79.5% |
| 10 | `packages/backend/src/modules/hrms/hrms-attendance.service.ts` | 106 | 5.1% |

重复主要集中在两处：**分析看板四个面板**（`DurationPanel` / `OverviewPanel` / `SlaPanel` / `EmployeePanel` 互相重复 500+ 行）与 **`echarts-theme.ts`（79.5%）**，前者建议抽一个通用面板容器 + 指标表格组件，后者是主题配置的重复块，可合并默认值。

## 四、关键缺陷（人工复核后按影响排序）

| 优先级 | 位置 | 问题 | 影响与改法 |
|---|---|---|---|
| **P0** | `packages/frontend/src/pages/training/TrainingVideoPlayer.tsx:242` | 视频播完事件自引用，触发无限递归 | `const onEnded = () => { ...; onEnded?.(); }` 里的 `onEnded` 指向它自己（遮蔽了同名 props），事件触发后会无限递归直到栈溢出；同时父组件传入的 `onEnded` 回调永远不会执行，「看完视频自动完成课时」这类逻辑实际是失效的。改法：把 props 解构重命名为 `onEndedProp` 再调用。 |
| **P0** | `packages/frontend/src/pages/api-users/ApiUserList.tsx:46` | 三元两分支写出同一结果，短 Token 也被截断显示 | `return prefix.length > 8 ? head + "..." : head + "...";` —— 两个分支字符串完全一致，导致不足 8 位的 Token 前缀也会被加上 `...`，管理员在列表里核对 Token 时容易误判。 |
| **P1** | `packages/backend/src/modules/bi/bi-data.service.ts:301` | 百分比换算分支同值，KPI 口径可能偏差 | `return isPercent ? numeric : numeric;` 与 `isPercent` 无关，若原意是「百分比除以 100」，则所有百分比类指标在汇总时都会被高估 100 倍，属于需要业务确认的隐性缺陷。 |
| **P1** | `packages/frontend/src/pages/bi/components/BarChart.tsx:139` | 渐变坐标恒定，横向/纵向方向与预期不一致 | `x: horizontal ? 0 : 0`、`y2: horizontal ? 0 : 0` 两个三元恒为 0，纵向柱子实际拿到的是「左下 → 右上」的对角渐变，与设计稿的垂直渐变不符。 |
| **P1** | `packages/backend/src/modules/embed/embed-proxy.runtime.ts:98` | 正则缺少分组，运算符优先级歧义（另有 2 处同类） | `training-video.service.ts:615/632` 同样问题。解析文件名与视频地址时，形如「A 或 B.C」的写法会先算点号再算竖线，可能放过本应拦截的路径。 |
| **P2** | `packages/frontend/src/pages/bi/formula.ts:164` | 用 \u0001 / \u0002 控制字符作占位符 | 公式解析用控制字符做 token 分隔，Sonar 判为可疑字符；功能可用，但建议换成 `@@TOKEN0@@` 这类可读占位符，避免日志与导出内容里出现不可见字符。 |

完整缺陷清单（13 条，全部为 MAJOR）：

| # | 位置 | 规则 | 说明 |
|---|---|---|---|
| 1 | `packages/frontend/src/pages/api-users/ApiUserList.tsx:46` | `typescript:S3923` | This conditional operation returns the same value whether the condition is "true" or "false". |
| 2 | `packages/frontend/src/pages/bi/components/BarChart.tsx:138` | `typescript:S3923` | This conditional operation returns the same value whether the condition is "true" or "false". |
| 3 | `packages/frontend/src/pages/bi/components/BarChart.tsx:141` | `typescript:S3923` | This conditional operation returns the same value whether the condition is "true" or "false". |
| 4 | `packages/frontend/src/pages/bi/components/DashboardView.tsx:163` | `typescript:S1764` | Correct one of the identical sub-expressions on both sides of operator "||" |
| 5 | `packages/frontend/src/pages/bi/formula.ts:164` | `typescript:S6324` | Remove this control character: \u0001. |
| 6 | `packages/frontend/src/pages/bi/formula.ts:164` | `typescript:S6324` | Remove this control character: \u0002. |
| 7 | `packages/frontend/src/pages/training/TrainingVideoPlayer.tsx:242` | `typescript:S3699` | Remove this use of the output from "onEnded"; "onEnded" doesn't return anything. |
| 8 | `packages/backend/src/modules/bi/bi-data.service.ts:301` | `typescript:S3923` | This conditional operation returns the same value whether the condition is "true" or "false". |
| 9 | `packages/backend/src/modules/bi/bi-export.controller.ts:46` | `typescript:S3923` | Remove this conditional structure or edit its code blocks so that they're not all the same. |
| 10 | `packages/backend/src/modules/bi/bi-export.controller.ts:90` | `typescript:S3923` | Remove this conditional structure or edit its code blocks so that they're not all the same. |
| 11 | `packages/backend/src/modules/embed/embed-proxy.runtime.ts:98` | `typescript:S5850` | Group parts of the regex together to make the intended operator precedence explicit. |
| 12 | `packages/backend/src/modules/training/training-video.service.ts:615` | `typescript:S5850` | Group parts of the regex together to make the intended operator precedence explicit. |
| 13 | `packages/backend/src/modules/training/training-video.service.ts:632` | `typescript:S5850` | Group parts of the regex together to make the intended operator precedence explicit. |

## 五、安全热点（43 处，评审率 0%）

| 分类 | 数量 | 说明 |
|---|---|---|
| dos | 26 | 正则存在灾难性回溯风险（超长输入会阻塞事件循环） |
| weak-cryptography | 11 | 使用 `Math.random` 生成值 |
| rce | 2 | 动态执行代码（`new Function` / `eval`） |
| encrypt-data | 2 | 明文 HTTP 传输 |
| others | 2 | 需人工确认的其他场景 |

**风险等级**：MEDIUM 39 处 / LOW 4 处（无 HIGH）

| 风险 | 位置 | 分类 | 说明 |
|---|---|---|---|
| MEDIUM | `packages/backend/src/modules/attachments/attachments.service.ts:68` | dos | Make sure the content length limit is safe here. |
| MEDIUM | `packages/backend/src/modules/tickets/tickets.controller.ts:27` | dos | Make sure the content length limit is safe here. |
| MEDIUM | `packages/backend/src/common/utils/index.ts:302` | dos | Make sure the regex used here, which is vulnerable to super-linear run |
| MEDIUM | `packages/backend/src/modules/announcements/announcements.service.ts:32` | dos | Make sure the regex used here, which is vulnerable to super-linear run |
| MEDIUM | `packages/backend/src/modules/embed/embed-proxy.runtime.ts:222` | dos | Make sure the regex used here, which is vulnerable to super-linear run |
| MEDIUM | `packages/backend/src/modules/knowledge/knowledge-feishu.service.ts:135` | dos | Make sure the regex used here, which is vulnerable to super-linear run |
| MEDIUM | `packages/backend/src/modules/knowledge/knowledge.service.ts:575` | dos | Make sure the regex used here, which is vulnerable to super-linear run |
| MEDIUM | `packages/backend/src/modules/license/license-config-lock.service.ts:107` | dos | Make sure the regex used here, which is vulnerable to super-linear run |
| MEDIUM | `packages/backend/src/modules/license/license-sdk.service.ts:140` | dos | Make sure the regex used here, which is vulnerable to super-linear run |
| MEDIUM | `packages/backend/src/modules/mail/mail.service.ts:231` | dos | Make sure the regex used here, which is vulnerable to super-linear run |
| MEDIUM | `packages/backend/src/modules/notifications/notifications.service.ts:593` | dos | Make sure the regex used here, which is vulnerable to super-linear run |
| MEDIUM | `packages/backend/src/modules/tickets/tickets.service.ts:250` | dos | Make sure the regex used here, which is vulnerable to super-linear run |
| MEDIUM | `packages/backend/src/modules/tickets/tickets.service.ts:261` | dos | Make sure the regex used here, which is vulnerable to super-linear run |
| MEDIUM | `packages/backend/src/modules/tickets/tickets.service.ts:356` | dos | Make sure the regex used here, which is vulnerable to super-linear run |

两条 `rce` 热点值得单独看：`analysis.service.ts:1516`（看板指标公式）与 `frontend/src/pages/bi/formula.ts:178`（前端公式解析）都用 `new Function` 执行表达式。两处都有字符白名单兜底，实际注入面很小，但**白名单一旦为兼容新语法而放宽，就会变成真实 RCE**；建议改为手写表达式求值器，或在 Sonar 中标记「已评审、保留风险」并补边界单测。另外 11 处 `Math.random` 已逐个核对用途：前端是生成临时 id（且已有 `crypto.randomUUID` 兜底）、`training.service.ts:361` 是打乱选项顺序、`seeds.service.ts` 是造演示数据——**都不涉及安全**，评审时可标记为「安全」；真正需要守住的是「以后别把这类随机数用到令牌/验证码上」，建议在公共工具里封装 `secureRandomToken()` 并在源码注释里写明。

## 六、工程健康度

- **测试覆盖 0%**：26,507 行待覆盖，但没有覆盖率报告上传。仓库里已有 `npm -w @servhub/backend run test:bi` 这类回归脚本（上一轮 BI 布尔列/前导零两个真实缺陷就是它抓到的），缺的只是把 jest/vitest 的 `lcov.info` 传给 SonarQube。
- **重复率 2.5%**（3,190 行 / 162 块）：尚在 3% 阈值内，但已是本次指标里最接近红线的项：分析看板 4 个面板（Duration/Overview/Sla/Employee）互相重复 500+ 行，`echarts-theme.ts` 单文件重复率 79.5%。详见 3.4。
- **注释密度 2.4%**：偏低。`bi`、`analysis`、`hrms` 这类业务规则密集的模块建议对关键算法补注释。
- **复杂度集中**：认知复杂度合计 17,518，前 10 个文件占 27%；`S3776`（函数认知复杂度 > 15）命中 253 次，是全部异味中最大的一类。

## 七、整改建议

### P0（本周内）
1. 修 `TrainingVideoPlayer.tsx:242` 的自引用递归——视频播完会抛栈溢出，且父组件回调从不触发。
2. 修 `ApiUserList.tsx:46` 的三元分支同值——短 Token 前缀被错误加上省略号。
3. 确认 `bi-data.service.ts:301` 的百分比换算，并删掉 `bi-export.controller.ts:46/90` 的死分支。

### P1（两周内）
4. 接入覆盖率上报：CI 生成 `lcov.info`，扫描时加 `-Dsonar.javascript.lcov.reportPaths=coverage/lcov.info`，先把 `tickets` / `bi` / `auth` / `license` 四个模块做到 40% 以上。
5. 拆分超大文件：`tickets.service.ts`（46 条）、`bi-data.service.ts`（38 条，认知复杂度 750）、`DashboardView.tsx`（35 条）、`records.service.ts`（23 条）、`EntityBuilder.tsx`（21 条）。
6. 批量清理低风险异味：`S3358` 嵌套三元 238 处、`S4325` 多余断言 52 处、`S1128` 未使用导入 45 处、`S6353` 正则写法 25 处，可先跑 `eslint --fix` 再人工复核，预计消掉约 376 条（49%）。
7. 前端补 `S6479`（19 处用数组下标作 React key）——列表增删时会导致输入框/展开态错位。

### P2（一个月内）
8. 评审完 43 处安全热点，逐条标记「安全 / 需修复」，并把 `new Function` 替换为受限求值器。
9. 门禁从「新代码」改成全项目：缺陷=0、漏洞=0、覆盖率≥50%、重复率≤3%、新代码异味≤5。
10. 扫描接进 CI，门禁不过不构建镜像（命令见附一）。

## 附一：复现本次扫描

```bash
# 1) 起 SonarQube（一次性，2GB 内存以上）
docker run -d --name sonarqube -p 9000:9000 sonarqube:lts-community

# 2) 生成令牌后，在仓库根目录执行
docker run --rm --network host -v "$PWD":/usr/src \
  -e SONAR_HOST_URL=http://127.0.0.1:9000 -e SONAR_TOKEN=<token> \
  sonarsource/sonar-scanner-cli
```

> **已知坑**：前端 `tsconfig.json` 用了 `moduleResolution: "Bundler"` 和 `allowImportingTsExtensions`，SonarQube 9.9 内置的 TypeScript 解析器不认识这两个选项，会**整包跳过前端文件**（第一次扫描时前端 4.2 万行只出了 2 条问题）。本次通过额外提供 `packages/frontend/tsconfig.sonar.json`（`moduleResolution: "node"`）+ 挂载 `node_modules` 解决；接入 CI 时建议把该文件固化进仓库，或升级到 SonarQube 10.x。

## 附二：门禁与数据来源

- 门禁状态：`ERROR`（条件数 4）——首次分析没有「新代码」基线，空条件通过并不代表质量达标。
- 数据来源：`/api/measures/component`、`/api/issues/search`（775 条，已翻页取全）、`/api/hotspots/search`、`/api/measures/component_tree`、`/api/qualitygates/project_status`

---
报告生成：2026-11-03 12:16　·　如需重新生成：修改代码后重跑扫描，本报告由 `docs/code-review` 下的数据快照导出
