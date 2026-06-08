# 竞拍之王计算器 · 桌面版 / Bid King Calculator · Desktop

面向游戏《竞拍之王》的**本地 Windows 推算工具**：内置石油王 / 老头计算器，并提供屏幕右侧**悬浮助手**（本机截屏 + OCR 自动填表）。  
A **local Windows assistant** for *Bid King*: Ahmed / Victor estimators plus a floating sidebar that captures your screen and fills the form via on-device OCR.

**作者 Author:** Bilibili [tim561](https://space.bilibili.com/)  
**本仓库（桌面版源码）Desktop source:** [github.com/xgan1/bidkingcalc-desktop](https://github.com/xgan1/bidkingcalc-desktop)  
**Windows 安装包 Releases:** [github.com/xgan1/bidkingcalc-desktop/releases](https://github.com/xgan1/bidkingcalc-desktop/releases)  
**网页开源版 Web open-source edition:** [github.com/xgan1/bidkingcalc-vue](https://github.com/xgan1/bidkingcalc-vue)  
**在线轻量版 Online (no install):** [bidkingcalc.com](https://bidkingcalc.com/)

---

## 这是什么？ / What is this?

局内购买情报道具后，游戏只给出**平均值、总数量**等有限读数。本工具用纯数学规则**反推**红 / 橙 / 紫 / 白绿等藏品的可能件数与粗算价值，帮助你在拍卖前心里有数。  
After buying intel items in-game, you often only get **averages and totals**. This app **infers** plausible red / orange / purple / white-green counts and rough value ranges—no cloud AI, no account.

| 模块 Module | 说明 Description |
|-------------|------------------|
| **艾哈迈德（石油王）Ahmed** | 三回合技能 + 道具，可选第四回合格数信息；推算橙 / 紫 / 红数量与价值区间。 |
| **维克托（老头）Victor** | 按局内平均格数（截断）或平均价值（四舍五入）反推可能件数。 |
| **悬浮助手 Assistant** | 贴屏幕右侧：截屏 → 本机 OCR → 规则解析 → 合并到表单；可手动改数。 |
| **主窗口 Main window** | 与网页版相同的推算逻辑；支持拖图 / 粘贴 / 选文件做开发期 OCR 调试。 |

---

## 两个版本 / Two editions

| | **桌面版（本仓库）Desktop EXE** | **网页开源版 Web (bidkingcalc-vue)** |
|---|-----------------------------------|--------------------------------------|
| **形态** | Windows 安装包 / 绿色 exe（`tauri build`） | 静态网页，浏览器打开即用 |
| **OCR / 截屏** | 有：本机 PP-OCRv5 Mobile + 区域截屏 | 无（手动输入或上传图片做本地 OCR 调试） |
| **悬浮助手** | 有 | 无 |
| **数据上传** | **不上传**；截图与识别均在本地 | **不上传**；纯前端计算 |
| **适合谁** | 常玩、想边打边识别填表 | 轻量使用、审计源码、自行部署网页 |

日常改代码、看效果：桌面版用 `npm run tauri:dev`；只想要计算器、不要 exe：用网页版仓库或 [bidkingcalc.com](https://bidkingcalc.com/)。

---

## 技术与模型 / Tech stack

| 层级 Layer | 技术 Technology |
|------------|-----------------|
| 界面 UI | Vue 3 + TypeScript + Vite |
| 桌面壳 Desktop shell | [Tauri](https://tauri.app/) 2（Rust） |
| 截屏 Screenshot | `xcap`（主显示器物理像素） |
| 文字识别 OCR | **PP-OCRv5 Mobile（ONNX）**，经 RapidOCR 本机子进程；发布包内置，无需用户装 Python |
| 字段抽取 Field parsing | 纯 TypeScript 正则规则（`parse-game-intel.ts`），**无大语言模型 / 无云 API** |
| 推算核心 Math | `calculators.ts` 等，与 `bidkingcalc-vue` 同步维护 |

> 金色与橙色在游戏文案中写法不同，计算器内统一称为 **橙色**。  
> In-game “gold” and “orange” tiers are both labeled **orange** in this app.

---

## 隐私与安全 / Privacy

- 截图、OCR 文本、表单数据**不离开本机**（除非你自行复制或保存调试日志）。
- 源码公开，可自行审计或请信任的开发者 / AI 通读。
- Screenshots and form data **stay on your device** unless you export them yourself.

---

## 显示缩放建议 / Display scaling (Assistant UI)

助手界面主要在 **4K @ 250%** 下调校。其它分辨率一般可用；若别扭，请在 Windows「设置 → 显示」调整缩放：

| 分辨率 | 推荐缩放 |
|--------|----------|
| 4K (3840×2160) | **250%**（开发基准） |
| 2K (2560×1440) | **175%** |
| 1080p (1920×1080) | **125%** |

4K @ 100% 等极端设置可能字偏小、布局偏挤，可自行提高系统缩放。

---

## 环境要求 / Requirements

- Windows 10+
- [Node.js](https://nodejs.org/) 18+
- [Rust](https://www.rust-lang.org/tools/install)（Tauri 构建）
- **发布打包**：Python 3（仅用于构建 OCR 运行时，见下方 `build:ocr`）
- **开发调试**：可选 Python + PaddleOCR（`ocr-eval/`）或 RapidOCR venv（`build:ocr` 会自动创建）

---

## 开发与构建 / Development

```bash
cd bidkingcalc-desktop
npm install
```

### 命令一览（怎么选）

| 命令 | 干什么 | 大概多久 | 什么时候用 |
|------|--------|----------|------------|
| **`npm run tauri:dev`** | 开发模式：主窗口 + 右侧助手，热更新 | 启动约 10–30 秒 | **日常改 UI / 逻辑**，不产出安装包 |
| **`npm test`** | 跑解析规则与石油王回归测试 | 几秒钟 | 改了 `parse-game-intel.ts`、计算器逻辑 |
| **`npm run build:ocr`** | 只构建 OCR 压缩包（有变化才重打） | 无变化时 **几秒**；重打约 **1–2 分钟** | 改了 `ocr-runtime/`；或第一次打包前 |
| **`npm run build:ocr:force`** | **强制**重打 OCR（无视缓存） | 约 **1–2 分钟** | OCR 行为异常、怀疑 dist 坏了 |
| **`npm run tauri:build:fast`** | **快速打包**：前端 + Rust + 安装包，**跳过 OCR** | 约 **3–10 分钟**（Rust 增量时更快） | 只改了界面 / Rust，OCR 没动；**最常用来出新的 setup.exe** |
| **`npm run tauri:build:full`** | **完整打包**：OCR（按需）+ 前端 + Rust + 安装包 | 约 **10–20 分钟** | 发版、改 OCR、虚拟机全新验证 |
| **`npm run tauri:build`** | 同 **`tauri:build:full`**（别名） | 同上 | 与 full 相同 |

**安装包输出路径（fast / full 相同）：**

```
src-tauri/target/release/bundle/nsis/竞拍之王计算器_1.0.0_x64-setup.exe
```

**推荐习惯：**

1. 平时：`npm test` + `npm run tauri:dev`
2. 要装虚拟机测一下：先确保打过一次 OCR（`npm run build:ocr`），之后改 Rust/界面用 **`npm run tauri:build:fast`**
3. 动过 OCR 或正式发版：**`npm run tauri:build:full`**

`tauri:build:fast` 会检查 `ocr-runtime/dist/` 是否存在；没有则报错并提示先跑 `build:ocr`。

### OCR 运行时（路线 A）/ OCR runtime (Route A)

发布包使用 **RapidOCR + ONNX Runtime + PP-OCRv5 Mobile**，与原先 Paddle mobile 配置一致（不做角度分类）。  
脚本：`scripts/build-ocr-runtime.ps1` → 输出 `ocr-runtime/dist/bidking-ocr-worker/`（约 **237 MB**），Tauri 将其打进安装目录 `ocr/bidking-ocr-worker/`。  
整包安装体积预估 **约 280–350 MB**（OCR + Tauri 壳 + 前端资源），远小于整包 Paddle venv（~1 GB）。

开发时默认与发布相同，**优先压缩版 ONNX**（`ocr-runtime/dist/bidking-ocr-worker.exe`）。  
开发切换方式（三选一）：

- **说明页**（`npm run tauri:dev`）底部「OCR 引擎（仅开发）」三个按钮
- 快捷键 **`Ctrl+Shift+O`** 循环：自动 → 压缩版 → 完整版 Paddle
- 环境变量 **`BIDKING_OCR_ENGINE=rapid|paddle|auto`** 启动

完整版需自备 `ocr-eval/.venv-ocr-eval`（Paddle，体积大）；压缩版执行 `npm run build:ocr` 即可。

`build-ocr-runtime.ps1` 默认**增量**：若 `rapid_ocr_worker.py` 等源文件未改，则跳过 PyInstaller（几秒结束）。要强制重打用 `npm run build:ocr:force`。

### 目录 / Layout

```
src/utils/parse-game-intel.ts   # OCR 文本 → 表单字段（规则）
src/utils/intelPipeline.ts      # 截屏 / 图片 → OCR → 解析 → 事件
src/utils/calculators.ts        # 石油王 / 老头推算（与 vue 版同步）
src/components/AssistantWidget.vue
src-tauri/                      # 截屏、窗口尺寸、Rust 命令
ocr-runtime/                    # RapidOCR worker + PyInstaller 产出（发布用）
scripts/build-ocr-runtime.ps1   # 构建 ONNX OCR 子进程
ocr-eval/                       # Paddle OCR 评测脚本（开发对比用，可选）
```

---

## 下载与源码 / Download & source

### Windows 安装包（推荐普通用户）

到 [Releases](https://github.com/xgan1/bidkingcalc-desktop/releases) 下载最新 **`竞拍之王计算器_*_x64-setup.exe`**，双击安装即可（内置 OCR，无需 Python）。

当前版本：**v1.0.0**

### 克隆源码

```bash
# 桌面版（本仓库）
git clone https://github.com/xgan1/bidkingcalc-desktop.git

# 网页版
git clone https://github.com/xgan1/bidkingcalc-vue.git
```

---

## 与网页版关系 / Relation to bidkingcalc-vue

- 推算逻辑自 `bidkingcalc-vue` 复制并双向维护；桌面版 = 网页计算器 + 本机 OCR + 悬浮助手。
- 网页版保持纯静态、易部署；桌面版为**可选**进阶工具。

---

## 免责声明 / Disclaimer

结果为局内信息的**数学推断与粗算**，不构成精确成交价；请结合区服与局面自行调整单价与期望参数。  
Outputs are **heuristic estimates**, not guaranteed in-game prices.
