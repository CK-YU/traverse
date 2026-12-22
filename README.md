# Traverse Pro — Leica GSI & Bowditch 导线平差工具箱（离线 PWA）

一个**零依赖、纯原生、支持手机离线运行**的工程测量导线平差网页工具，专为外业 Leica 全站仪 `.gsi` 数据转内业 **Bowditch（Compass Rule）平面平差** 设计。

## 核心功能（v1.0）
- **Leica 全站仪 GSI-8 / GSI-16 直接导入**：
  - 自动识别 GSI-8 与 GSI-16（`*` 开头）及角度/距离单位编码（DMS、十进制度、400g Gon、mm / 0.1mm / 0.01mm / ft）。
  - 自动从 `41` 设站代码块、`84/85/88` 测站行或独立 `11` 点号行划分测站，并自动提取内嵌已知坐标（`81/82`、`84/85`）。
- **多种外业测量方法自适应归算**：
  - 自动按竖直角 `V`（WI `22`）判别 **盘左（FL）** 与 **盘右（FR）**；
  - 无缝支持 **单盘（FL Only）**、**1 测回（FL+FR）** 与 **多测回（Multi-Set / Rounds）**，兼容 `BS(FL)→FS(FL)→FS(FR)→BS(FR)` 与 `BS(FL)→BS(FR)→FS(FL)→FS(FR)` 两种观测顺序；
  - 自动计算每测回 **2C 差**、**测回间较差（Spread）** 及相邻站 **往返平距较差（mm）与平均边长**，超限自动高亮预警。
- **闭合导线 & 附合导线 Bowditch 平面平差**：
  - 自动计算角度闭合差 $f_\beta$ 与限差检核（`±c″√n`）、每站角度改正、坐标闭合差 $f_E / f_N$、全长闭合差 $f_s$ 与相对精度 `1 : N`；
  - 按边长比例执行 Bowditch 改正，输出完整平差成果表与交互式 **CAD 导线网示意图**（支持双指缩放与闭合差放大虚线预览）；
  - 一键导出 **Bowditch 计算表 CSV** 以及 **可直接导入 Ksheet 的站库 CSV / TXT（Tab 分隔）**。

## 本地测试（零依赖）
```bash
for f in js/*.js sw.js tests/*.test.js; do node --check "$f"; done
node --test tests/*.test.js
```
