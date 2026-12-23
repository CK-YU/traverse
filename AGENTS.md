---
description: Traverse Pro 导线平差工具箱（离线 PWA）项目约束、开发发布与 Token 节流规范
---

# Traverse Pro 项目规则

## 1. 语言偏好
- 所有思考过程与面向用户的回复均使用**中文**显示，除非用户明确指定其他语言。

## 2. 本地优先调试，确认后再上传
- 所有功能修改均须先在本地完成修改、通过 `node --test tests/*.test.js` 并在本地浏览器 Debug 验证，确认无误后再上传至 GitHub。
- 上传 GitHub 默认采用精简直推 `main` 流程触发 GitHub Pages 自动部署，除非用户明确要求开 PR 审阅。

## 3. Token 节流与 Pro 每周额度提醒
- 优先按行号精准读写与局部替换，回复简洁明了；
- 每当单次任务消耗较重（修改超过 3 个文件、超过 8 次工具调用或启动浏览器实测）时，在回复末尾提示用户在 `Settings > Models & Usage`（或 `/usage`）检查本周 Pro 额度进度（5% 节奏节点）。

## 4. 零依赖离线 PWA 与测量不变量
- 保持纯原生 HTML / CSS / Vanilla JS 架构，零 npm/CDN 依赖；自动化测试仅使用 Node.js 内置 `node:test`。
- 每次修改发版前同步递增 `sw.js` 的 `CACHE_NAME` 和 `index.html` 版本号。
- 内部坐标统一为 `{ e (Easting), n (Northing) }`，方位角顺时针从正北起算，测站水平角为后视 BS → 前视 FS 的顺时针右角。

## 5. 香港测量与 Leica TS10 外业领域规范（经验沉淀）
- **Leica TS10 GSI-8 协议**：官方角度单位码为 `4=360° DMS`、`3=十进制度`、`0/2=400g Gon`、`5=6400 Mil`；`WI 71` 为真点名、`WI 42/45` 可能是测点流水号或全名、`WI 88` 常无 `+` 号；点名匹配需兼容全称/简称后缀别名（如 `C7N35 ↔ N35`、`C7N19 ↔ N19`）。
- **定向核对与成对测回**：兼容「有 True Bearing 首笔定向核对」与「直接观测无定向核对」两种外业习惯；存在盘左盘右时严格按完整配对 `FL+FR` 计算均值，绝不因多余单盘散点拉偏角度。
- **Main Traverse 多套观测**：通常先人操 1 套（完成测站/目标命名与 HI/HR 设定）再机操 3 套（不挪仪器、大概率不用 True Bearing 且可能移度盘）；解析须支持相邻同站块自动合并、逐测回夹角归算免疫移度盘，以及非 True Bearing 站按推荐 RO 归算方位角。
- **香港 2+1 与 ESPG 第 3 章标准**：默认 Closed Link（附合导线），全站仪只控 2D 平面、高程仅作可选参考不阻断平面判定；所有起闭检核、往返互差（≤10mm）及 Bowditch 闭合精度均同步对照 **ESPG (2025) Chapter 3 Primary & Secondary** 限差。
- **成果呈现与导出偏好**：最终交错表按 `adj. Easting` 在 `adj. Northing` 前排布；自定义导出默认预设为 `P E N RL` + `TXT (Tab)` + `仅新测站 (NTSM)` + 不含表头/Mark；Angular Misclosure 遵循香港 7 列 Bearing Sheet，Linear Misclosure 遵循经典 7 列 `TRAVERSE BY BOWDITCH'S RULE` 交错表并高亮每步分权误差及总和。

