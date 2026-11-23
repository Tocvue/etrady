# 依赖与资源许可清单（Third-Party Notices & License Inventory）

本文档列出 **Etrady Public**（`0.1.0`）所使用的全部运行时依赖、开发打包工具、界面与字体资源许可说明，以及面向 GitHub 开源发布的许可证选型建议。

---

## 1. 运行时直接依赖（Runtime Dependencies）

所有打包进应用安装包（`app.asar`）的直接依赖均采用宽松开源许可证（MIT / MIT-0 / Apache-2.0）：

| 包名 | 版本 | 许可证 | 用途说明 | 上游仓库 / 来源 |
| :--- | :--- | :--- | :--- | :--- |
| `fast-xml-parser` | `5.12.1` | MIT | 解析 `.docx` / `.xlsx` Office 文档内部 XML 结构（禁用 DOCTYPE/外部实体） | https://github.com/NaturalIntelligence/fast-xml-parser |
| `ipaddr.js` | `2.5.0` | MIT | 校验公开网页与在线模型 DNS 解析结果，拦截私有/保留网段（防 SSRF） | https://github.com/whitequark/ipaddr.js |
| `parse5` | `8.1.1` | MIT | 解析 `.html` / `.htm` 附件、HTML 邮件正文及公开企业网页中的 JSON-LD | https://github.com/inikulin/parse5 |
| `postal-mime` | `4.2.1` | MIT-0 | 本机离线解析 `.eml` 邮件头、正文与内嵌附件 | https://github.com/postalsys/postal-mime |
| `unpdf` | `1.9.1` | MIT（内置 Mozilla PDF.js 为 Apache-2.0） | 本机离线提取 PDF 询盘附件文本 | https://github.com/unjs/unpdf |
| `yauzl` | `3.4.0` | MIT（含子依赖 `pend ~1.2.0` MIT） | 安全流式解压 `.docx` / `.xlsx` ZIP 容器（带条目数量与解压体积上限） | https://github.com/thejoshwolfe/yauzl |

---

## 2. 运行时框架与开发构建依赖（Framework & Build Dependencies）

| 包名 | 版本 | 许可证 | 用途说明 | 备注 |
| :--- | :--- | :--- | :--- | :--- |
| `electron` | `45.4.1` | MIT（含 Chromium / Node.js 组件许可） | 跨平台桌面窗口、离线 PDF 渲染（`printToPDF`）、系统安全存储（`safeStorage`）与隔离的 WhatsApp 会话视图（`WebContentsView`） | 打包产物自动随附 `LICENSE` 与 `LICENSES.chromium.html` |
| `electron-builder` | `26.18.0` | MIT | 构建 macOS（`.dmg`）与 Windows（NSIS `.exe`）安装包 | 仅构建期使用，不进入运行时代码 |

---

## 3. 自有代码与资源声明（Code & Asset Provenance）

1. **产品代码复用与隔离**：
   - 单据计算、客户/产品/询盘存储、PDF 渲染模板与 AI 询盘工作台基于 Etrady 公开版全新编写与整理。
   - 内置 WTransor 模块复用了 WTransor Desktop `0.1.9` 的 WhatsApp Web 选区提取、Lexical 输入框草稿替换、断线报错与本机代理配置逻辑（位于 `src/whatsapp.cjs` 与 `src/whatsapp/preload.cjs`），拥有完整公开分发权。
2. **字体、图标与样式**：
   - 界面（`ui/style.css`、`ui/whatsapp.css`）与单据打印模板（`src/document.cjs`）全部使用操作系统原生系统字体栈（`Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif`）及标准 Unicode 符号。
   - **未包含任何受版权限制的第三方商业字体、商业图标库或外部图片资源。**
3. **演示与测试数据**：
   - 代码库、示例文件（`examples/`）及自动化测试（`tests/`、`src/desktop-smoke.cjs`）全部采用虚构企业与 RFC 2606 保留测试域名（如 `harborlight.example`、`northshore.example`、`alpenwerk.example`）。
   - **已彻底剔除任何真实客户资料、聊天记录、真实报价与成本、公司真实银行账户、登录会话、API 密钥及内部地址。**

---

## 4. 开源许可证建议（Open-Source License Recommendation）

本项目当前已在根目录配置 **[MIT License](./LICENSE)**（并在 `package.json` 中声明 `"license": "MIT"`）。在正式推送到 GitHub 前，可根据团队开源策略在以下三种主流方案中选择：

1. **MIT License（当前默认，推荐首选）**
   - **适用场景**：希望降低外部开发者与外贸从业者的使用、二次开发和贡献门槛，最大化 GitHub 社区传播度。
   - **兼容性**：与本项目全部依赖（MIT / MIT-0 / Apache-2.0）100% 兼容。
2. **Apache License 2.0（推荐备选：需明确专利授权与商标保护时）**
   - **适用场景**：希望在宽松开源的同时，提供明确的**专利授权与专利反诉终止条款**，并明确保留 `Etrady` / `WTransor` 商标权。
   - **切换方法**：将根目录 `LICENSE` 替换为标准 Apache-2.0 文本，并将 `package.json` 的 `"license"` 改为 `"Apache-2.0"`。
3. **Mozilla Public License 2.0 (MPL-2.0)（文件级弱传染开源）**
   - **适用场景**：希望任何修改了 Etrady 核心源码文件的衍生版本必须同样开源其对这些文件的修改，同时允许他人将未修改模块与自有系统组合。
