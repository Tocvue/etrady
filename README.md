# Etrady Public

**Etrady Public** 是面向外贸与跨境 B2B 业务的单机优先（Local-First）桌面工作台，集成了**离线贸易单据与 PDF 导出**、**内置 WTransor（WhatsApp 翻译工作区）**以及**可溯源 AI 询盘工作台**。

---

## 核心特性

### 1. 完全单机运行与离线核心制单
- **本地存储**：卖方资料、客户档案、产品目录、询盘记录与历史单据全部以原子写入方式保存在本机应用数据目录（`workspace.json`），无需云服务、无需注册账号、无需后台同步。
- **五大外贸单据与离线 PDF 导出**：同一套商品与贸易条款可一键切换并导出：
  - **报价单（Quotation / `Q`）**
  - **形式发票（Proforma Invoice / `PI`）**
  - **商业发票（Commercial Invoice / `CI`，含 HS 编码与原产地）**
  - **发票（Invoice / `INV`）**
  - **装箱单（Packing List / `PL`，自动计算箱数、净重、毛重与 CBM 体积）**
- **中英文双语单据**：支持 `English` 与 `简体中文` 实时预览及本机离线生成标准 A4 PDF。
- **清晰的联网边界**：断网环境下客户、产品、本机询盘提取、单据预览与 PDF 导出照常运行；**WTransor（WhatsApp Web）**与**用户自行配置的在线 AI 模型**为可选联网功能，界面在每次触发前均会明确提示。

### 2. 内置 WTransor（WhatsApp 翻译工作区）
- **免独立安装**：在 Etrady 左侧导航栏点击 `WTransor` 即可打开内置 WhatsApp 翻译工作区，沿用 WTransor `0.1.9` 的断线报错、重试面板与本机代理设置（支持 `http://`、`https://`、`socks4://`、`socks5://` 本机代理）。
- **会话隔离**：使用独立分区 `persist:etrady-public-whatsapp`，并严格限制导航与权限边界在 `https://web.whatsapp.com`。
- **收信翻译与发信前草稿翻译**：
  - **译成中文**：鼠标划选聊天消息后点击「译成中文」，译文直接内嵌在所选消息气泡下方。
  - **翻译草稿**：在 WhatsApp 输入框编写草稿后点击「翻译草稿」，在右下角预览面板核对后可一键替换输入框文字或复制译文，**绝不自动发送**。
- **联动 Etrady 询盘与客户档案**：
  - 提供**「分析为询盘」**与**「保存到客户档案」**入口，仅在用户主动划选消息并弹窗确认后将所选片段送入主窗口核对保存。
  - **严禁自动发送消息、严禁全量抓取通讯录、严禁后台上传聊天记录。**

### 3. 升级版 AI 询盘工作台
- **多来源输入**：支持从 WTransor 导入用户选中的 WhatsApp 消息、直接粘贴文本、以及在独立 Worker 线程中离线解析常见邮件与附件（`.eml`、`.txt`、`.csv`、`.tsv`、`.pdf`、`.docx`、`.xlsx`、`.html`、`.htm`）。
- **结构化字段与来源溯源**：自动提取公司、联系人、商务邮箱、电话/WhatsApp、官网、国家/地区、地址、登记号/税号、产品需求、型号/SKU、规格、数量、交期、贸易术语、付款方式与交付地点。
- **四类来源严格区分**：
  - `原文`：本机规则从询盘消息、邮件或附件原文直接提取并附精确引文。
  - `公开资料`：从客户提供的官网或公开企业页面补充的公司/联系/登记信息（附原始链接，且绝不将公开网页文字当作采购数量需求）。
  - `模型引证`：AI 模型从原文中引证并经字面校验通过的字段。
  - `AI 推断`：模型根据上下文推断但未在引文中字面出现的值（不会自动填入采用值，需人工点击「采用此值」确认）。
- **缺失项、冲突检测与去重**：自动标出各字段状态（`有来源` / `冲突待核实` / `AI 推断` / `缺失待补充`），生成**客户去重建议**、**待确认问题清单**与**英文回复草稿**。
- **人工确认与一键转报价**：用户逐项核对并勾选确认后方可保存询盘（可同时新建或关联客户档案），保存后可一键转为报价单草稿并自动匹配产品目录价格与包装参数。
- **默认本地处理与密钥安全存储**：默认使用本机规则（`rules`）；支持配置本机 Ollama 模型（`127.0.0.1`）或 OpenAI 兼容在线 HTTPS 接口（`online`）。在线模型 API Key 通过操作系统安全存储（macOS Keychain / Windows DPAPI）加密保存，绝不明文落盘。

---

## 目录结构

```text
Etrady Public/
├── package.json                  # 项目配置、依赖版本与打包脚本
├── LICENSE                       # MIT 开源许可证
├── THIRD_PARTY_NOTICES.md        # 依赖与资源许可清单及开源许可证建议
├── examples/
│   ├── preferences.example.json  # 模型与 WTransor 代理示例配置
│   ├── workspace.example.json    # 虚构卖方、客户与产品演示数据
│   └── sample-inquiry.eml        # 虚构外贸询盘邮件示例（可直接导入测试）
├── src/
│   ├── main.cjs                  # Electron 主进程、IPC 路由、离线 PDF 渲染与文件导入
│   ├── preload.cjs               # 主窗口 contextBridge 最小安全桥接
│   ├── domain.cjs                # 领域校验、单据金额/装箱计算、客户去重与证据链规范化
│   ├── store.cjs                 # 本机 workspace.json 原子持久化存储
│   ├── document.cjs              # 报价单 / PI / CI / 发票 / 装箱单 HTML 渲染模板
│   ├── inquiry.cjs               # 本机询盘提取、冲突/缺失汇总与 AI 模型结果校验合并
│   ├── import.cjs                # 邮件（.eml）与附件（PDF/DOCX/XLSX/CSV/HTML/TXT）离线解析
│   ├── parse-worker.cjs          # 附件解析隔离 Worker 线程（带内存与超时限制）
│   ├── model.cjs                 # 模型配置、safeStorage 密钥加密、询盘分析与翻译调用
│   ├── network.cjs               # URL 校验与防 SSRF 公开网络请求封装
│   ├── whatsapp.cjs              # 内置 WTransor 窗口、WebContentsView 隔离会话与代理控制
│   ├── wtx-ui-preload.cjs        # WTransor 顶部工具栏桥接脚本
│   ├── desktop-smoke.cjs         # Electron 桌面端到端自动验收脚本（不打入安装包）
│   └── whatsapp/
│       ├── preload.cjs           # WhatsApp Web 选区提取、气泡译文渲染与草稿回填脚本
│       └── styles.css            # WhatsApp Web 内嵌译文与预览浮层样式
├── ui/
│   ├── index.html                # Etrady 主工作台页面（严格 CSP）
│   ├── style.css                 # 主工作台样式
│   ├── app.js                    # 主工作台前端交互逻辑
│   ├── whatsapp.html             # WTransor 工具栏与连接状态页面
│   ├── whatsapp.css              # WTransor 工具栏样式
│   └── whatsapp.js               # WTransor 工具栏与代理/语言设置交互
└── tests/
    └── domain-and-workflows.test.mjs # Node.js 单元与集成自动化测试套件
```

---

## 可复现构建、测试与打包说明

### 环境要求
- **Node.js**：`>= 22.x`（推荐 Node 22 / 26 LTS）
- **npm**：`>= 10.x`
- **操作系统**：macOS（Apple Silicon `arm64` / Intel `x64`）或 Windows 10/11（`x64`）

### 1. 安装依赖

```bash
npm ci
```

### 2. 开发启动

```bash
npm start
```

### 3. 运行自动化测试

```bash
# 1) 运行领域逻辑、本机存储、单据计算、附件解析（EML/DOCX/XLSX/PDF/HTML）、AI 提取与安全边界单元测试
npm test

# 2) 运行真实 Electron 桌面端到端验收测试（含离线 PDF 导出、附件 Worker 解析、AI 模型合并与 WTransor 断线报错验证）
npm run test:desktop
```

### 4. 构建安装包

打包产物默认输出至 `release/` 目录：

```bash
# 构建 macOS 安装包（同时生成 Apple Silicon arm64 与 Intel x64 DMG）
npm run pack:mac

# 构建 Windows x64 NSIS 安装包（支持在 Windows 本机或 macOS 下交叉打包）
npm run pack:win
```

生成的安装包文件名格式：
- macOS Apple Silicon：`release/Etrady-Public-0.1.0-mac-arm64.dmg`
- macOS Intel：`release/Etrady-Public-0.1.0-mac-x64.dmg`
- Windows x64：`release/Etrady-Public-0.1.0-win-x64.exe`

---

## 示例配置与数据位置

应用运行时数据默认保存在操作系统标准用户数据目录（与源码目录完全分离）：
- **macOS**：`~/Library/Application Support/Etrady Public/`
- **Windows**：`%APPDATA%\Etrady Public\`

目录内包含：
- `workspace.json`：本机卖方、客户、产品、询盘与单据数据（参考 [`examples/workspace.example.json`](./examples/workspace.example.json)）。也可在应用首页或设置页点击**「载入虚构演示数据」**一键生成虚构演示套件。
- `preferences.json`：AI 模式、模型地址、WTransor 本机代理与目标语言配置（参考 [`examples/preferences.example.json`](./examples/preferences.example.json)）。在线模型 API Key 通过系统安全存储加密后再保存密文。
- `Partitions/etrady-public-whatsapp/`：内置 WTransor 的独立 WhatsApp Web 会话目录。

---

## 开源许可证

本项目默认采用 [MIT License](./LICENSE)。详细的第三方依赖许可清单与许可证选型建议请参阅 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。
