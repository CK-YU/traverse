# Traverse Pro — Leica TS10 GSI & 香港 ESPG 导线平差工具箱（离线 PWA · v1.7）

一个**零依赖、纯原生、支持离线运行**的工程测量导线平差网页工具，专为 **Leica TS10（GSI-8 / GSI-16）** 外业实测数据转内业 **香港 ESPG 第 3 章检核 + Bowditch（Compass Rule）2+1 平面导线平差** 设计。

---

## 核心功能亮点（截至 v1.7）

### 1. Leica TS10 GSI-8 / GSI-16 专业解析
- **官方单位码精确解码**：支持角度单位码（`4=360° DMS`、`3=十进制度`、`0/2=400g Gon`、`5=6400 Mil`）及距离单位码（`0=mm`、`6=0.1mm`、`8=0.01mm`、`1=ft`）。
- **TS10 实测格式全兼容**：
  - 识别作业头 `41...+00000030`（提取仪器型号如 `TS10 I 1`、日期、作业名）及无符号 `WI 88` 仪高；
  - 自动以 `WI 71` 还原真实点名，反查 `WI 42/45` 流水号并识别完整 9 位 HK1980 坐标（`WI 84/85/86`）；
  - **智能点名别名匹配**：自动兼容全称与简称（如 `C7N35 ↔ N35`、`C7N19 ↔ N19`、`C7N105 ↔ N105`）。
- **双外业习惯智能定向核对过滤 + 严格成对 `FL+FR` 取均值**：
  - **True Bearing 习惯**（每站首笔拍 1 笔单盘定向核对 + 正式 `2FL+2FR`）：通过 `WI 11=WI 45` 或 `WI 71=0` + 连续盘左 + 剩余 `FL === FR` 多重护栏精准剔除核对行；
  - **直接观测习惯**（无定向核对直接 `2FL+2FR`）：绝不误删首笔正式读数；
  - 当目标同时存在盘左与盘右时，严格按完整成对 `FL+FR` 测回计算平均角度与平距，防止多余单盘散点拉偏均值。
- **Main Traverse 多套观测（先人操 + 后机操 / 移度盘全兼容）**：
  - 支持多套 `2FL+2FR`（如 1 套人操定名定高 + 3 套机操 ATR 共 **8 测回 FL+FR**）；
  - **相邻同站自动合并**：不挪仪器而因切换机操程序产生相邻同站名设站头时，自动合并为 1 个物理测站并保留首块人操元数据；
  - **移度盘与任意置零免疫**：无论 `0°/45°/90°/135°` 还是 `0°/90°/180°/270°` 四象限移度盘，均按逐测回夹角归算，不失真。

### 2. 香港 ESPG (2025 Edition) 第 3 章双级检核
同步评定 **Primary Traverse（主导线）** 与 **Secondary Traverse（次导线）** 限差：

| 检核项目 | ESPG Primary（主导线） | ESPG Secondary（次导线） |
| :--- | :--- | :--- |
| **Origin Check 夹角 (§3.5.1)** | `±5″` | `±60″` (`<100m`) / `±30″` (`>100m`) |
| **Origin Check 平距 (§3.5.1)** | `±(10 mm + 33 ppm)` | `±(15 mm + 100 ppm)` |
| **外业测回 / 测回较差 (§3.5.1a)** | `≥2 测回` · 较差 `≤10″` | `≥1 测回` |
| **同边测距差 / 往返平距差 (§3.5.1b)** | `≤5 mm` / `≤10 mm` | `≤5 mm` / `≤10 mm` |
| **Bowditch 角度闭合差 `fβ` (§3.3.3)** | `±10″√n` | `±20″√n` |
| **Bowditch 全长闭合差 `fs` (§3.3.3)** | `≤ (5 + S/15) mm` | `≤ (10 + 2S/15) mm` |
| **导线总长 / 测站数 (§3.5.1)** | `≤2.5 km` · `≤8 站` | `≤1 km` · `≤15 站` |

- **Origin Check 起闭检核**：检核 Start / End Setup 的顺时针夹角误差、各固定点方位角差与边长误差，并自动推荐最稳健长边作为 `RO`；对于**非 True Bearing 任意置零 / 移度盘**测站，自动按推荐 RO 逐测回归算方位角，避免误标红。
- **相邻测站往返观测互差**：自动配对所有相邻互测边（含全称/简称互测如 `C7N19 ↔ WF193`），检核往返平距差 `ΔHD ≤ 10 mm`。

### 3. 香港 2+1 作业模式 & Bowditch 完整计算书
- **2+1 模式**：默认全站仪负责 **2D 平面（E, N）** 控制，高程不阻断平面 ESPG 判定；顶部提供唯一全局 **`2+1 参考高程`** 开关，开启后同步显示全站仪三角高差闭差（ΔH）及新站参考估算高程（RL，支持往返与单向尾边分段平差）。
- **默认附合导线（Closed Link）**，相对闭合精度直接对照香港 ESPG Primary / Secondary 等效限差。
- **Angular Misclosure 计算过程（香港标准 Bearing Sheet）**：
  - 7 列标准排版：`From | To | Hor Reading | ORN Corr | Oriented Brg | Adj (″) | FixBrg/Adj`；
  - 高亮每站累计分权误差与单站等权分摊，底部高亮 `Σ Total` 总分权改正与完整闭合公式。
- **Linear Misclosure 计算过程（`TRAVERSE BY BOWDITCH'S RULE`）**：
  - 7 列经典交错式排版：`STATION | BEARING | DISTANCE | EASTING | NORTHING | vE / vN (mm) | MARK`；
  - 高亮每边按长度权重分摊的 `vE / vN (mm)`，末站下紧跟高亮 `Misclosure :` 汇总行与底部 3 行经典等宽报告（`Linear Misclosure / Total Distance / Accuracy`），支持 **`📋 一键复制纯文本报告`**。
- **最终交错式成果表与自定义导出**：
  - 成果表按 `Station | Bearing | Distance | adj. Easting | adj. Northing | [RL] | Mark`（`adj.E` 在 `adj.N` 前）展示；
  - 自定义坐标导出默认预设为 **`P E N RL` · `TXT (Tab)` · `仅新测站 (NTSM)` · 不含表头与 Mark**，另支持 `CSV`、空格分隔、交错成果表 CSV、平差明细 CSV、检核报告 CSV 及 Ksheet 站库导出。

### 4. 三标签极简工作台（v1.5+）
- **顶部 Sticky 统一工具栏**：集中所有导入、示范/粘贴、`▶ 检核并平差`、`🏷 点名映射 (OTSM/NTSM)` 右侧滑出抽屉、全局 `2+1 参考高程` 开关与一键导出菜单。
- **3 个专注视图**：`① 数据与设站`（高级控制点参数默认折叠隐藏）、`② 检核报告`、`③ 平差成果`（含交互式 CAD 导线网示意图 + 点击 KPI 卡片直达展开 Angular/Linear 计算过程）。

---

## 目录结构

```text
traverse/
├── index.html                 # 离线 PWA 主界面（v1.7 三标签极简工作台）
├── manifest.webmanifest       # PWA 应用清单
├── sw.js                      # Service Worker 离线缓存（traverse-pro-pwa-v1.7.0）
├── css/style.css              # 深/浅双主题响应式样式
├── js/
│   ├── bowditch.js            # Bowditch 平差引擎、Bearing Sheet 定向改正与 ESPG 闭合限差
│   ├── gsi.js                 # Leica TS10 GSI-8/16 解析、同站合并、定向核对过滤与移度盘归算
│   ├── origin-check.js        # 香港 ESPG 第 3 章 Origin Check、往返检核与 2+1 三角高程估算
│   ├── diagram.js             # 原生 Canvas 交互式 CAD 导线网示意图
│   └── app.js                 # 工作台交互状态管理、表格渲染与多格式导出
├── tests/
│   ├── bowditch.test.js       # Bowditch 平差、Bearing Sheet 与权重校验测试
│   ├── gsi.test.js            # GSI 单位解码、TS10 格式、定向核对、4 套移度盘与同站合并测试
│   └── origin-check.test.js   # 香港 ESPG 双级检核、别名往返、2+1 高程与移度盘 Origin Check 测试
├── AGENTS.md                  # 项目开发规范与测量领域知识沉淀
└── README.md                  # 项目说明文档
```

---

## 本地测试与运行（零依赖）

### 语法检查与全量自动化测试（15 项 `node:test`）
```bash
for f in js/*.js sw.js tests/*.test.js; do node --check "$f" || exit 1; done
node --test tests/*.test.js
```

### 本地启动预览
```bash
python3 -m http.server 8080 --bind 127.0.0.1
```
浏览器打开 `http://127.0.0.1:8080` 即可离线运行。

### Windows 本机一键同步最新代码（`.bat`）
可将以下内容保存为 `更新Traverse.bat`（双击自动拉取 GitHub `main` 最新版）：
```bat
@echo off
chcp 65001 >nul
cd /d "F:\pwa-local\traverse"
git pull origin main
pause
```

---

## 版本演进记录

- **v1.7**：支持 Main Traverse 多套观测（1 套人操 + 3 套机操 = 8 测回）、相邻同站块自动合并、移度盘逐测回归算及非 True Bearing 自动 RO 定向。
- **v1.6**：新增香港标准 Bearing Sheet **Angular Misclosure** 与经典交错式 `TRAVERSE BY BOWDITCH'S RULE` **Linear Misclosure** 计算过程（高亮每步分权误差与总和校验、一键复制文本报告、点击 KPI 直达）。
- **v1.5**：重构为顶部统一工具栏 + 3 个工作台 Tab + 右侧滑出 OTSM/NTSM 映射抽屉；隐藏折叠原 STEP 4 控制点面板；默认附合导线并直接以 ESPG 评定相对闭合精度。
- **v1.4**：智能识别有/无 True Bearing 定向核对、固定按完整配对 `FL+FR` 取均值、全称/简称往返边自动配对。
- **v1.3**：导出默认预设改为 `P E N RL / TXT Tab / NTSM`，成果表 `adj.E` 与 `adj.N` 互换，修复单向尾边参考高程估算。
- **v1.2**：OTSM/NTSM 分列映射、Origin Check 新增方位角差、新增相邻测站往返平距检核表与香港交错式成果表。
- **v1.1**：完整适配 Leica TS10 GSI-8，新增香港 ESPG (2025) Chapter 3 Origin Check 与 Primary/Secondary 双级评定。
- **v1.0**：初始离线 PWA 版本（GSI-8/16 多测回归算、Bowditch 平差、CAD 示意图与 Ksheet 导出）。
