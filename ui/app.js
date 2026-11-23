"use strict";

const root = document.querySelector("#app");
const $ = (selector, parent = document) => parent.querySelector(selector);
const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const date = d => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, "0")).join("-");
const headings = { home: "概览", inquiry: "询盘分析", documents: "贸易单据", customers: "客户资料", products: "产品目录", settings: "设置" };
const labels = {
  company: "公司名称", contact: "联系人", email: "商务邮箱", phone: "电话 / WhatsApp", website: "官网", country: "国家 / 地区", address: "地址",
  registration: "登记号 / 税号", notes: "备注", product: "产品需求", sku: "SKU", model: "型号", name: "品名", spec: "规格", quantity: "数量",
  leadTime: "交期", incoterm: "贸易术语", payment: "付款方式", destination: "交付地点", price: "单价", unit: "单位", unitsPerCarton: "每箱件数",
  netKg: "单件净重 kg", grossKg: "单件毛重 kg", lengthCm: "箱长 cm", widthCm: "箱宽 cm", heightCm: "箱高 cm", cartons: "实装箱数",
  hs: "HS 编码", origin: "原产地", beneficiary: "受益人", bank: "开户行", account: "收款账号", swift: "SWIFT / BIC",
};
const contactFields = ["company", "contact", "email", "phone", "country", "website", "address", "registration", "notes"];
const sellerFields = ["company", "contact", "email", "phone", "country", "website", "registration", "address", "beneficiary", "bank", "account", "swift", "notes"];
const inquiryFields = [...contactFields.filter(field => field !== "notes"), "product", "model", "spec", "quantity", "leadTime", "incoterm", "payment", "destination"];
const productFields = ["sku", "model", "name", "spec", "unit", "price", "hs", "origin", "unitsPerCarton", "netKg", "grossKg", "lengthCm", "widthCm", "heightCm"];
const numFields = new Set(["price", "unitsPerCarton", "netKg", "grossKg", "lengthCm", "widthCm", "heightCm", "cartons", "quantity"]);
const sourcesLabels = { text: "粘贴文本", mail: "邮件", attachment: "附件", whatsapp: "WhatsApp", public: "公开来源" };
const types = { quote: "报价单", pi: "PI", ci: "商业发票", invoice: "发票", packing: "装箱单" };
const newInquiry = () => ({
  id: "", fields: {}, sources: [], evidence: [], items: [], customerId: "", customerMode: "none", reply: "", text: "", url: "", excerpt: "",
  edits: new Set(), warnings: [], showPublic: false, confirmed: false, duplicateConfirmed: false, manualItems: false, manualReply: false,
});
const example = "Company: Northshore Sample Trading Ltd\nContact: Eva Rivera\nEmail: eva@northshore.example\nCountry: Canada\nPhone: +1 555 010 2048\nWebsite: https://northshore.example\nProduct: Reusable shelf display holders\nModel: ST-220\nQuantity: 250 pcs\nSpecification: Matte finish, black\nDestination: Vancouver\nIncoterm: FOB Busan\nPayment: 30% T/T deposit, 70% before shipment\nLead time: 21 days";
const demoSeller = {
  company: "Harborlight Industrial Demo Co., Ltd.",
  contact: "Lin Zhou (Demo)",
  email: "export-demo@harborlight.example",
  phone: "+86 574 5550 0199",
  country: "China",
  website: "https://harborlight.example",
  registration: "DEMO-CN-91330200FAKE001",
  address: "180 Demo Harbor Avenue, Jiangbei District, Ningbo 315000, China",
  beneficiary: "Harborlight Industrial Demo Co., Ltd.",
  bank: "Harbor Demo Commercial Bank, Ningbo Branch (Fictional)",
  account: "0000-0000-8899-DEMO",
  swift: "HDMBCH22XXX",
  notes: "Fictional demonstration seller profile for Etrady Public. Not a real bank account.",
  currency: "USD",
};
const demoCustomers = [
  {
    company: "Northshore Sample Trading Ltd",
    contact: "Eva Rivera",
    email: "eva@northshore.example",
    phone: "+1 555 010 2048",
    country: "Canada",
    website: "https://northshore.example",
    registration: "CA-BC-DEMO-2048",
    address: "420 Fake Waterfront Rd, Suite 300, Vancouver, BC V6B 1A1, Canada",
    notes: "Fictional retail fixture distributor used for offline demo and testing.",
  },
  {
    company: "AlpenWerk Muster GmbH",
    contact: "Lukas Meyer",
    email: "lukas.meyer@alpenwerk.example",
    phone: "+49 89 5550 1420",
    country: "Germany",
    website: "https://alpenwerk.example",
    registration: "DE999000111",
    address: "Musterstraße 88, 80331 München, Germany",
    notes: "Fictional European B2B buyer account.",
  },
];
const demoProducts = [
  {
    sku: "ST-220",
    model: "ST-220",
    name: "Reusable Shelf Display Holder",
    spec: "Anodized aluminum frame, matte black, 220x140mm",
    unit: "pcs",
    price: 12.5,
    hs: "39269090",
    origin: "China",
    unitsPerCarton: 25,
    netKg: 0.36,
    grossKg: 0.42,
    lengthCm: 48,
    widthCm: 34,
    heightCm: 28,
  },
  {
    sku: "LED-410",
    model: "LED-410",
    name: "Modular Track Spotlight 24W",
    spec: "4000K neutral white, CRI 90+, 220-240V",
    unit: "pcs",
    price: 28.0,
    hs: "94051100",
    origin: "China",
    unitsPerCarton: 10,
    netKg: 0.78,
    grossKg: 0.92,
    lengthCm: 52,
    widthCm: 38,
    heightCm: 32,
  },
];

let workspace, preferences, view = "home", inquiry = newInquiry(), analysis = null, order, documentType = "quote", editor = {}, editorId = "";
let toastTimer, previewTimer, previewSeq = 0;

async function api(op, data = {}) {
  const answer = await window.etrady.run(op, data);
  if (!answer.ok) throw new Error(answer.error);
  return answer.value;
}
function notify(message, bad = false) {
  clearTimeout(toastTimer);
  const status = $("#status");
  status.textContent = message;
  status.classList.toggle("error-status", bad);
  status.hidden = false;
  toastTimer = setTimeout(() => { status.hidden = true; }, bad ? 8000 : 3500);
}
async function task(button, fn) {
  if (button?.disabled) return;
  if (button) button.disabled = true;
  try { return await fn(); } catch (error) { notify(error.message || "操作失败。", true); }
  finally { if (button) button.disabled = false; }
}
const sync = async () => { workspace = await api("workspace"); };
const valueAttr = value => value == null ? "" : esc(value);
const field = (key, value = "", opts = {}) => {
  const { label = labels[key] || key, name = key, placeholder = "", wide = false, type = "text", area = false, extra = "" } = opts;
  const attributes = ' name="' + esc(name) + '" placeholder="' + esc(placeholder) + '" ' + extra;
  return '<label class="label' + (wide ? " wide" : "") + '"><span>' + esc(label) + "</span>" +
    (area ? "<textarea" + attributes + ">" + esc(value) + "</textarea>" : '<input type="' + esc(type) + '"' + attributes + ' value="' + valueAttr(value) + '">') + "</label>";
};
const select = (key, caption, rows, value, wide = false) => '<label class="label' + (wide ? " wide" : "") + '"><span>' + esc(caption) + '</span><select name="' + esc(key) + '">' +
  rows.map(([k, name]) => '<option value="' + esc(k) + '"' + (k === value ? " selected" : "") + ">" + esc(name) + "</option>").join("") + "</select></label>";
const numeric = (key, value, options = {}) => field(key, value, { ...options, type: "number", extra: 'min="0" step="any" ' + (options.extra || "") });
const headline = (title, sub, actions = "") => '<div class="headline"><div><h1>' + esc(title) + '</h1><p class="sub">' + esc(sub) + '</p></div><div class="actions">' + actions + "</div></div>";
const panel = (title, content, actions = "") => '<section class="panel"><div class="panel-title"><h2>' + esc(title) + "</h2>" + actions + "</div>" + content + "</section>";
const button = (title, action, css = "", attrs = "") => '<button type="button" data-action="' + esc(action) + '" class="' + css + '" ' + attrs + ">" + esc(title) + "</button>";
const empty = message => '<p class="empty">' + esc(message) + "</p>";
const idAttr = id => 'data-id="' + esc(id) + '"';

function show(next, edit) {
  if (next !== view && ["customers", "products"].includes(next) && !edit) { editor = {}; editorId = ""; }
  view = next;
  if (edit) { editor = { ...edit }; editorId = edit.id || ""; }
  $("#crumb").textContent = "工作台 / " + headings[view];
  document.querySelectorAll(".sidebar [data-view]").forEach(el => {
    el.classList.toggle("active", el.dataset.view === view);
    if (el.dataset.view === view) el.setAttribute("aria-current", "page");
    else el.removeAttribute("aria-current");
  });
  render();
  window.scrollTo(0, 0);
}
function render() {
  const pages = { home: homePage, inquiry: inquiryPage, documents: documentPage, customers: entityPage, products: entityPage, settings: settingsPage };
  root.innerHTML = pages[view]();
  if (view === "documents") schedulePreview(true);
}

function homePage() {
  const stats = [["询盘记录", workspace.inquiries.length], ["客户资料", workspace.customers.length], ["历史单据", workspace.documents.length]];
  const recent = workspace.documents.slice(0, 5).map(item =>
    '<div class="linkrow"><div><strong>' + esc(item.buyer?.company || "待确认客户") + '</strong><small>' + esc(item.number + " · " + item.date) +
    "</small></div>" + button("查看", "load-document", "", idAttr(item.id)) + "</div>").join("");
  const inquiryRows = workspace.inquiries.slice(0, 5).map(item =>
    '<div class="linkrow"><div><strong>' + esc(item.fields.company || item.fields.product || item.fields.model || "询盘草稿") + '</strong><small>' +
    esc([item.fields.country, item.fields.model, item.updatedAt.slice(0, 10)].filter(Boolean).join(" · ")) + "</small></div>" +
    button("查看", "load-inquiry", "", idAttr(item.id)) + "</div>").join("");
  const modeText = preferences.mode === "online" ? "在线模型（按需确认联网）" : preferences.mode === "local" ? "本机模型（127.0.0.1 离线）" : "本机规则（完全离线）";
  return '<section class="hero"><div><h1>从客户询盘到贸易单据</h1><p>本机离线管理客户、产品、询盘与报价单 / PI / CI / 发票 / 装箱单 PDF。WTransor 与在线 AI 为可选联网工具。</p></div><div class="actions">' +
    button("新建询盘", "new-inquiry", "primary") + button("新建单据", "new-doc", "quiet") + button("载入虚构演示数据", "demo-suite", "quiet") + '</div></section>' +
    '<div class="callout" style="margin-bottom:15px"><strong>运行模式：</strong>客户、产品、询盘及 PDF 制单均存储于本机且断网可用；当前 AI 模式为「' + esc(modeText) + '」。打开 WTransor 或调用在线模型前均会明确提示。</div>' +
    '<div class="stats">' +
    stats.map(([name, number]) => '<div class="panel"><span class="stat-name">' + name + '</span><strong class="stat-value">' + number + "</strong></div>").join("") +
    '</div><div class="home-grid">' + panel("最近询盘", inquiryRows || empty("添加询盘后会显示在这里。")) +
    panel("最近单据", recent || empty("保存单据后会显示在这里。")) + "</div>" +
    (!workspace.seller.company ? '<div class="callout setup-hint" style="margin-top:14px">首次使用时，可先填写卖方公司信息或点击上方「载入虚构演示数据」快速体验。 <button type="button" data-view="settings" class="quiet">打开设置</button></div>' : "");
}

function inquiryPage() {
  const old = workspace.inquiries.slice(0, 7).map(row => '<div class="linkrow"><div><strong>' + esc(row.fields.company || row.fields.model || row.fields.product || "未命名询盘") +
    "</strong><small>" + esc(row.updatedAt.slice(0, 10)) + "</small></div>" + button("打开", "load-inquiry", "", idAttr(row.id)) + "</div>").join("");
  const sourceList = inquiry.sources.map((source, index) => '<div class="source"><div class="actions"><details class="right"><summary>' +
    esc(sourcesLabels[source.kind] + " · " + source.label) + "</summary>" + (source.parent ? '<p class="hint">' + esc("来自 " + source.parent) + "</p>" : "") +
    (source.url ? '<div class="source-url">' + esc(source.url) + "</div>" + button("在浏览器查看", "open-source", "quiet", 'data-index="' + index + '"') : "") +
    "<pre>" + esc(source.text) + "</pre></details>" + button("移除", "remove-source", "quiet right", 'data-index="' + index + '"') + "</div></div>").join("");
  const sourceForm = '<div class="stack"><label class="label">粘贴文本<textarea id="source-text" class="in-source" placeholder="粘贴客户询盘、邮件正文或所选聊天内容">' +
    esc(inquiry.text) + '</textarea></label><div class="actions">' + button("添加文本", "add-text") + button("导入邮件 / 附件", "import") +
    button("填入虚构示例", "example", "quiet") + "</div>" + sourceList +
    (inquiry.warnings.length ? '<div class="callout warn">' + inquiry.warnings.map(esc).join("<br>") + "</div>" : "") +
    '<div class="actions">' + button("本机提取", "analyse", "primary") + (preferences.mode !== "rules" ? button("用模型分析", "model-analyse") : button("配置模型", "model-settings", "quiet")) + "</div></div>";
  const publicForm = '<details id="public-panel"' + (inquiry.showPublic ? " open" : "") + '><summary>补充官网或公开企业登记信息（按需联网或粘贴摘录）</summary><div class="stack"><p class="hint">输入客户提供的官网或公开企业页面链接。可按需联网读取，也可将核实过的公开文字随链接一并添加。</p>' +
    field("public-url", inquiry.url, { label: "公开网页地址", placeholder: "https://…", extra: 'id="public-url"' }) +
    field("public-excerpt", inquiry.excerpt, { label: "网页摘录（可选，离线可用）", area: true, extra: 'id="public-excerpt"' }) +
    '<div class="actions">' + button("联网读取页面", "fetch-public") + button("添加摘录", "add-public") + "</div></div></details>";
  const review = reviewPanel();
  return headline("询盘分析", "区分原文、公开资料与 AI 推断，标出来源、缺失项与冲突，逐项确认后保存并转报价。", button("新建询盘", "new-inquiry")) +
    '<div class="split review-layout"><div class="section">' + panel("询盘来源", sourceForm) + panel("公开公司信息", publicForm) +
    (old ? panel("已保存询盘", old) : "") + '</div><div class="section">' + review + "</div></div>";
}

function reviewPanel() {
  const methodLabel = { original: "原文", public: "公开资料", "model-quote": "模型引证", inference: "AI 推断" };
  const current = analysis || { groups: {}, questions: [], duplicates: [], sources: [] };
  const info = key => {
    const state = current.groups[key] || { options: [], status: "missing" };
    const label = { found: "有来源", conflict: "冲突待核实", inferred: "AI 推断", missing: "缺失待补充" }[state.status];
    const tagStyle = state.status === "conflict" || state.status === "inferred" ? " warn" : state.status === "found" ? " good" : "";
    const input = '<label class="label"><span>' + esc(labels[key]) + '<span class="tag' + tagStyle + '">' + label + '</span></span><input data-review="' + key + '" value="' + valueAttr(inquiry.fields[key]) + '"></label>';
    const details = state.options.length ? '<details><summary>查看来源（' + state.options.length + '）</summary><div class="evidence">' +
      state.options.map((option, i) => {
        const source = current.sources.find(row => row.id === option.sourceId);
        return '<div class="evidence-row"><strong>' + esc(option.value) + "</strong> · " + esc(methodLabel[option.method] || "原文") +
          (source ? "<br>" + esc(source.label + (source.url ? " (" + source.url + ")" : "")) : "") + "<q>" + esc(option.quote) + "</q>" +
          button("采用此值", "choose-field", "", 'data-field="' + key + '" data-index="' + i + '"') + "</div>";
      }).join("") + "</div></details>" : "";
    return '<div class="review-field">' + input + details + "</div>";
  };
  const cards = inquiry.items.map((row, i) => '<div class="line-item"><div class="panel-title"><h3>商品 ' + (i + 1) + "</h3>" +
    button("移除", "remove-inquiry-item", "quiet", 'data-index="' + i + '"') + '</div><div class="fields">' +
    field("model", row.model, { extra: 'data-inquiry-index="' + i + '"' }) + field("spec", row.spec, { extra: 'data-inquiry-index="' + i + '"' }) +
    numeric("quantity", row.quantity, { extra: 'data-inquiry-index="' + i + '"' }) + field("unit", row.unit || "pcs", { extra: 'data-inquiry-index="' + i + '"' }) +
    '</div>' + (row.quote ? '<details><summary>查看商品来源</summary><p class="hint">' + esc(current.sources.find(s => s.id === row.sourceId)?.label || row.sourceId || "") +
      " · " + esc(row.quote) + "</p></details>" : "") + "</div>").join("");
  const existingDuplicates = current.duplicates || [];
  const duplicateHtml = existingDuplicates.length ? '<div class="well"><h3>客户去重建议：可能已有此客户</h3>' +
    existingDuplicates.map(match => '<div class="linkrow"><div><strong>' + esc(match.company) + "</strong><small>" +
      esc(match.reasons.map(reason => labels[reason]).join("、") + "一致") + "</small></div>" + button("关联此客户", "link-customer", "", idAttr(match.id)) + "</div>").join("") + "</div>" : "";
  const choices = select("customerMode", "客户档案处理", [["none", "只保存询盘"], ["existing", "关联已有客户"], ["new", "同时新建客户档案"]], inquiry.customerMode);
  const link = inquiry.customerMode === "existing" ? select("customerId", "选择已有客户", [["", "请选择"], ...workspace.customers.map(c => [c.id, c.company])], inquiry.customerId) : "";
  const confirmBox = '<label class="check"><input type="checkbox" id="review-confirm"' + (inquiry.confirmed ? " checked" : "") + '>已逐项核对采用的字段、商品和来源</label>' +
    (existingDuplicates.length && inquiry.customerMode === "new" ? '<label class="check"><input type="checkbox" id="dup-confirm"' + (inquiry.duplicateConfirmed ? " checked" : "") + '>已核实去重建议，仍要新建独立客户档案</label>' : "");
  const questions = current.questions.length ? '<div class="well"><h3>待确认问题</h3><ul class="simple-list">' + current.questions.map(q => "<li>" + esc(q) + "</li>").join("") + "</ul></div>" : "";
  return panel("客户资料与询盘字段", '<div class="fields">' + inquiryFields.map(info).join("") + "</div>") +
    panel("采购明细", cards || empty("提取后会在这里显示匹配的型号与数量，也可手动添加。"), button("添加商品", "add-inquiry-item", "quiet")) +
    panel("确认与保存", '<div class="stack">' + questions + field("reply", inquiry.reply, { label: "回复草稿", area: true, extra: 'id="draft-reply"' }) +
    duplicateHtml + '<div class="fields">' + choices + link + "</div>" + confirmBox + '<div class="actions">' + button("保存询盘", "save-inquiry", "primary") +
    (inquiry.id ? button("转为报价草稿", "quote-from-inquiry") : "") + (inquiry.reply ? button("复制回复", "copy-reply", "quiet") : "") + "</div></div>");
}

function applyAnalysis(next, { preserve = true } = {}) {
  analysis = next;
  const old = inquiry.fields;
  inquiry.fields = { ...next.fields };
  if (preserve) for (const key of inquiry.edits) inquiry.fields[key] = old[key];
  if (!inquiry.manualItems) inquiry.items = next.items;
  if (!inquiry.manualReply) inquiry.reply = next.reply;
  const matched = next.groups.website?.options?.[0];
  if (!inquiry.url && matched?.value) inquiry.url = matched.value;
  inquiry.confirmed = false;
  if (view === "inquiry") render();
}
async function runAnalysis(usingModel = false) {
  if (inquiry.text.trim()) addText();
  if (!inquiry.sources.length) throw new Error("先添加一份询盘来源。");
  const confirmed = usingModel && preferences.mode === "online" ? confirm("这次分析只会把当前询盘来源中的文字发送到你配置的在线模型。继续？") : false;
  if (usingModel && preferences.mode === "online" && !confirmed) return;
  const currentInquiry = inquiry;
  const next = await api("analyse", { sources: inquiry.sources, model: usingModel, confirmed });
  if (currentInquiry !== inquiry) return;
  applyAnalysis(next);
  analysis.duplicates = await api("duplicates", inquiry.fields);
  if (view === "inquiry") render();
  notify(usingModel ? "模型分析完成，请核对来源。" : "本机提取完成，请核对来源。");
}
function addText() {
  if (!inquiry.text.trim()) return false;
  if (inquiry.text.length > 50_000) throw new Error("单个来源最多 50,000 字符，请拆分。");
  inquiry.sources.push({ kind: "text", label: "粘贴文本 " + (inquiry.sources.filter(row => row.kind === "text").length + 1), text: inquiry.text.trim() });
  inquiry.text = "";
  inquiry.confirmed = false;
  return true;
}
async function loadInquiry(id) {
  const saved = workspace.inquiries.find(row => row.id === id);
  if (!saved) return;
  inquiry = { ...newInquiry(), ...structuredClone(saved), customerMode: saved.customerId ? "existing" : "none", manualItems: true, manualReply: true, edits: new Set(inquiryFields) };
  analysis = await api("analyse", { sources: inquiry.sources });
  for (const row of inquiry.evidence) {
    const options = analysis.groups[row.field]?.options;
    if (options && !options.some(option => option.value === row.value && option.quote === row.quote)) {
      const source = analysis.sources.find(s => s.id === row.sourceId);
      options.push({ ...row, method: source?.kind === "public" ? "public" : row.quote.includes(row.value) ? "model-quote" : "inference" });
    }
  }
  analysis.duplicates = await api("duplicates", inquiry.fields);
  show("inquiry");
}

function blankOrder() {
  const now = new Date();
  const expiry = new Date(now);
  expiry.setDate(now.getDate() + 30);
  return { date: date(now), validUntil: date(expiry), currency: workspace.currency || "USD", language: "en", lines: [], customerId: "" };
}
function installOrder(data) {
  order = { ...blankOrder(), ...(data || {}) };
  documentType = "quote";
  show("documents");
}
function orderLine(row, i) {
  const prop = 'data-line="' + i + '"';
  const fields = ["sku", "model", "name", "spec", "quantity", "unit", "price"].map(key => (numFields.has(key) ? numeric : field)(key, row[key], { extra: prop, wide: key === "spec" }));
  const extra = ["hs", "origin", "cartons", "unitsPerCarton", "netKg", "grossKg", "lengthCm", "widthCm", "heightCm"].map(key => (numFields.has(key) ? numeric : field)(key, row[key], { extra: prop }));
  return '<div class="line-item"><div class="panel-title"><h3>' + esc([row.model || row.sku || row.name || "商品", i + 1].join(" · ")) + "</h3>" +
    button("移除", "remove-line", "quiet", 'data-index="' + i + '"') + '</div><div class="fields three">' + fields.join("") +
    '</div><details><summary>包装、产地与 HS 编码</summary><div class="fields three">' + extra.join("") + "</div></details></div>";
}
function documentPage() {
  order ||= blankOrder();
  const options = [["", "请选择客户"], ...workspace.customers.map(c => [c.id, c.company])];
  const dates = select("customerId", "买方客户", options, order.customerId, true) + field("date", order.date, { label: "制单日期", type: "date" }) +
    field("validUntil", order.validUntil, { label: "报价有效期", type: "date" }) + field("currency", order.currency, { label: "币种", extra: 'maxlength="3"' }) +
    select("language", "单据语言", [["en", "English"], ["zh", "简体中文"]], order.language);
  const terms = [
    ["incoterm", "贸易术语"], ["namedPlace", "指定地点"], ["leadTime", "交期"], ["payment", "付款方式"], ["reference", "PO / 客户参考号"],
    ["originPort", "装运港"], ["destination", "目的地"], ["marks", "唛头"], ["discount", "折扣额"], ["freight", "运费"], ["insurance", "保险费"], ["other", "额外费用"],
  ].map(([key, label]) => (["discount", "freight", "insurance", "other"].includes(key) ? numeric : field)(key, order[key], { label })).join("") +
    field("notes", order.notes, { area: true, wide: true });
  const buyerSettings = order.id ? '<label class="check"><input type="checkbox" name="refreshParties"' + (order.refreshParties ? " checked" : "") + '>应用最新卖方与客户档案</label>' : "";
  const lines = order.lines.map(orderLine).join("");
  const optionsProduct = [["", "从产品库添加"], ...workspace.products.map(p => [p.id, [p.sku, p.model, p.name].filter(Boolean).join(" · ")])];
  const history = workspace.documents.slice(0, 50).map(doc => '<div class="linkrow"><div><strong>' + esc((doc.buyer?.company || "未选择客户") + " · " + doc.number) +
    "</strong><small>" + esc(doc.date) + "</small></div>" + button("打开", "load-document", "", idAttr(doc.id)) + "</div>").join("");
  const tabs = Object.entries(types).map(([key, label]) => button(label, "type", key === documentType ? "active" : "", 'data-id="' + key + '" aria-pressed="' + (key === documentType) + '"')).join("");
  return headline("贸易单据", "离线录入商品与贸易条款，一键切换报价单、PI、CI、发票与装箱单并导出 PDF。", button("新建", "new-doc") + button("保存", "save-doc", "primary") + button("导出 PDF", "export-doc")) +
    '<div class="split document-layout"><div class="section" id="order-fields">' +
    panel(order.number ? "单据 " + order.number : "新单据", '<div class="stack"><div class="fields">' + dates + "</div>" + buyerSettings + "</div>") +
    panel("商品", '<div class="stack">' + select("add-product", "从产品库载入", optionsProduct, "", true) + (lines || empty("从产品库选商品，或直接添加一行。")) +
      button("添加空白行", "add-line", "quiet") + "</div>") + panel("贸易与物流", '<div class="fields">' + terms + "</div>") +
    (history ? panel("历史单据", history) : "") +
    '</div><section class="panel print-preview"><div class="panel-title"><h2>单据预览</h2></div><div class="seg">' + tabs +
    '</div><p class="callout warn" id="document-issues" hidden></p><iframe id="document-preview" title="单据预览" sandbox></iframe></section></div>';
}
function schedulePreview(immediate = false) {
  clearTimeout(previewTimer);
  const seq = ++previewSeq;
  previewTimer = setTimeout(async () => {
    if (view !== "documents" || seq !== previewSeq) return;
    const frame = $("#document-preview");
    const problems = $("#document-issues");
    try {
      const result = await api("preview", { input: order, type: documentType });
      if (seq !== previewSeq || !frame?.isConnected) return;
      frame.srcdoc = result.html;
      problems.hidden = !result.issues.length;
      problems.textContent = result.issues.slice(0, 3).join(" ");
    } catch (error) {
      if (seq !== previewSeq || !frame?.isConnected) return;
      problems.hidden = false;
      problems.textContent = error.message;
    }
  }, immediate ? 0 : 175);
}

function entityPage() {
  const isCustomer = view === "customers";
  const list = isCustomer ? workspace.customers : workspace.products;
  const rows = list.map(item => {
    const title = isCustomer ? item.company : [item.sku, item.model, item.name].filter(Boolean).join(" · ");
    const sub = isCustomer
      ? [item.contact, item.country, item.email || item.phone].filter(Boolean).join(" · ")
      : [item.spec, item.price != null ? (workspace.currency || "USD") + " " + item.price + " / " + (item.unit || "pcs") : ""].filter(Boolean).join(" · ");
    return '<div class="linkrow"><div><strong>' + esc(title || "未命名") + "</strong><small>" + esc(sub || "—") + "</small></div>" +
      button("编辑", "edit-entity", "", idAttr(item.id)) + "</div>";
  }).join("");
  const formFields = isCustomer
    ? contactFields.map(key => field(key, editor[key], { wide: key === "address" || key === "notes", area: key === "notes" })).join("")
    : productFields.map(key => (numFields.has(key) ? numeric : field)(key, editor[key], { wide: key === "spec" || key === "name" })).join("");
  const dupes = isCustomer && Array.isArray(editor._duplicates) && editor._duplicates.length
    ? '<div class="callout warn"><strong>客户去重提示：</strong>检测到已有相似客户 ' +
      editor._duplicates.map(d => esc(d.company + "（" + d.reasons.map(r => labels[r] || r).join("、") + "一致）")).join("；") +
      "。可点击左侧「编辑」更新已有档案，或确认后保存为新客户。</div>"
    : "";
  const sourceBanner = isCustomer && editor._sourceNote ? '<div class="callout">' + esc(editor._sourceNote) + "</div>" : "";
  const formTitle = isCustomer ? (editorId ? "编辑客户档案" : "新建客户档案") : (editorId ? "编辑产品" : "新建产品");
  const actions = '<div class="actions">' +
    button(editorId ? "保存修改" : (isCustomer ? "保存客户档案" : "保存产品"), "save-entity", "primary") +
    (editorId || Object.keys(editor).length ? button("重置表单", "new-entity", "quiet") : "") +
    "</div>";
  return headline(
    isCustomer ? "客户资料" : "产品目录",
    isCustomer ? "本机离线管理客户档案，支持从询盘或 WhatsApp 选中消息经人工确认后建档。" : "维护本机产品 SKU、规格、单价与装箱参数，供离线制单直接调用。",
    button(isCustomer ? "新建客户" : "新建产品", "new-entity")
  ) + '<div class="split entity-layout">' +
    panel(isCustomer ? "客户列表（" + list.length + "）" : "产品列表（" + list.length + "）", rows || empty(isCustomer ? "暂无客户档案，可在右侧新建或从询盘保存。" : "暂无产品，可在右侧添加产品型号与包装规格。")) +
    panel(formTitle, '<div class="stack" id="entity-form">' + sourceBanner + dupes + '<div class="fields">' + formFields + "</div>" + actions + "</div>") +
    "</div>";
}

function settingsPage() {
  const seller = workspace.seller || {};
  const sellerInputs = [
    field("company", seller.company),
    field("contact", seller.contact),
    field("email", seller.email),
    field("phone", seller.phone),
    field("country", seller.country),
    field("website", seller.website, { placeholder: "https://…" }),
    field("registration", seller.registration),
    field("currency", workspace.currency || "USD", { label: "默认币种（三位代码）", extra: 'maxlength="3"' }),
    field("address", seller.address, { wide: true }),
    field("beneficiary", seller.beneficiary),
    field("bank", seller.bank),
    field("account", seller.account),
    field("swift", seller.swift),
    field("notes", seller.notes, { area: true, wide: true }),
  ].join("");

  const mode = preferences.mode || "rules";
  const langs = Array.isArray(preferences.languages) && preferences.languages.length ? preferences.languages : [["en", "英语"], ["zh", "简体中文"]];
  const modelInputs = [
    select("mode", "AI 分析与翻译模式", [
      ["rules", "仅本机规则（完全离线，默认）"],
      ["local", "本机模型（127.0.0.1 / Ollama JSON 接口，不出本机）"],
      ["online", "在线模型（OpenAI 兼容 HTTPS 接口，按需确认联网）"],
    ], mode, true),
    field("endpoint", preferences.endpoint, {
      label: "模型接口地址",
      placeholder: mode === "local" ? "http://127.0.0.1:11434/api/chat" : "https://api.example.com/v1/chat/completions",
      wide: true,
    }),
    field("model", preferences.model, {
      label: "模型名称",
      placeholder: mode === "local" ? "qwen2.5:7b" : "gpt-4o-mini",
    }),
    field("key", "", {
      label: "在线模型 API Key" + (preferences.hasKey ? "（已由系统安全存储加密保存，留空保持不变）" : "（仅在线模式需要）"),
      type: "password",
      placeholder: preferences.hasKey ? "••••••••" : "sk-...",
    }),
    field("proxy", preferences.proxy, {
      label: "WTransor 本机代理（可选）",
      placeholder: "http://127.0.0.1:7890 或 socks5://127.0.0.1:7891",
    }),
    select("target", "WTransor 草稿默认目标语言", langs, preferences.target || "en"),
  ].join("");

  return headline("企业与模型设置", "配置本机卖方资料、默认币种、可选 AI 模型以及 WTransor 翻译代理。", button("载入虚构演示数据", "demo-suite")) +
    '<div class="callout" style="margin-bottom:15px"><strong>隐私与离线说明：</strong>客户、产品、询盘和所有单据均保存在本机数据目录。WhatsApp Web 与在线 AI 服务是可选联网功能：在线模型仅在你明确点击并确认后接收当前所需的分析或翻译内容，API Key 使用操作系统安全存储（Keychain / DPAPI）加密保存。</div>' +
    '<div class="split">' +
    panel("卖方公司与收款资料", '<div class="stack" id="seller-form"><div class="fields">' + sellerInputs + '</div><div class="actions">' +
      button("保存卖方设置", "save-seller", "primary") + button("填入虚构卖方示例", "fill-demo-seller", "quiet") + "</div></div>") +
    panel("AI 模型与 WTransor 设置", '<div class="stack" id="prefs-form"><div class="fields">' + modelInputs + '</div><div class="actions">' +
      button("保存模型与代理设置", "save-prefs", "primary") +
      (mode !== "rules" ? button("测试模型连接", "test-model") : "") +
      (preferences.hasKey ? button("清除已存密钥", "clear-key", "quiet danger") : "") +
      "</div></div>") +
    "</div>";
}

function readForm(containerSelector, fields) {
  const box = $(containerSelector);
  if (!box) return {};
  return Object.fromEntries(fields.map(name => [name, box.querySelector(`[name="${name}"]`)?.value ?? ""]));
}

async function savePrefsFromForm(extra = {}) {
  const payload = {
    ...readForm("#prefs-form", ["mode", "endpoint", "model", "key", "proxy", "target"]),
    ...extra,
  };
  preferences = await api("savePrefs", payload);
  return preferences;
}

async function loadDemoSuite() {
  if (!workspace.seller?.company) {
    await api("seller", demoSeller);
  }
  await sync();
  for (const cust of demoCustomers) {
    if (!workspace.customers.some(c => c.company.toLowerCase() === cust.company.toLowerCase())) {
      await api("customer", cust);
    }
  }
  await sync();
  for (const prod of demoProducts) {
    if (!workspace.products.some(p => p.sku.toLowerCase() === prod.sku.toLowerCase())) {
      await api("product", prod);
    }
  }
  await sync();
  render();
  notify("已载入虚构卖方、客户与产品演示数据。");
}

document.addEventListener("click", event => {
  const navBtn = event.target.closest("[data-view]");
  if (navBtn) {
    show(navBtn.dataset.view);
    return;
  }
  const waBtn = event.target.closest("#launch-wa");
  if (waBtn) {
    void task(waBtn, async () => {
      if (!confirm("WTransor（WhatsApp Web）是可选联网功能，将在应用内隔离会话中打开 web.whatsapp.com，不会自动发送消息或后台上传聊天记录。继续打开？")) return;
      await api("whatsapp", { confirmed: true });
    });
    return;
  }
  const btn = event.target.closest("button[data-action]");
  if (!btn) return;
  const action = btn.dataset.action;
  void task(btn, async () => {
    switch (action) {
      case "new-inquiry":
        inquiry = newInquiry();
        analysis = null;
        show("inquiry");
        break;
      case "new-doc":
        installOrder();
        break;
      case "load-document": {
        const doc = workspace.documents.find(item => item.id === btn.dataset.id);
        if (doc) installOrder(structuredClone(doc));
        break;
      }
      case "load-inquiry":
        await loadInquiry(btn.dataset.id);
        break;
      case "add-text":
        inquiry.text = $("#source-text")?.value ?? inquiry.text;
        if (!addText()) throw new Error("请先粘贴或输入文本内容。");
        render();
        break;
      case "import": {
        const res = await api("import");
        inquiry.warnings = res.warnings || [];
        if (res.sources.length) {
          inquiry.sources.push(...res.sources);
          inquiry.confirmed = false;
          await runAnalysis(false);
        } else {
          render();
        }
        break;
      }
      case "example":
        inquiry.text = example;
        addText();
        await runAnalysis(false);
        break;
      case "remove-source":
        inquiry.sources.splice(Number(btn.dataset.index), 1);
        inquiry.confirmed = false;
        if (inquiry.sources.length) await runAnalysis(false);
        else { analysis = null; render(); }
        break;
      case "open-source": {
        const src = inquiry.sources[Number(btn.dataset.index)];
        if (src?.url) await api("openLink", { url: src.url });
        break;
      }
      case "analyse":
        inquiry.text = $("#source-text")?.value ?? inquiry.text;
        await runAnalysis(false);
        break;
      case "model-analyse":
        inquiry.text = $("#source-text")?.value ?? inquiry.text;
        await runAnalysis(true);
        break;
      case "model-settings":
        show("settings");
        break;
      case "fetch-public": {
        inquiry.url = ($("#public-url")?.value ?? inquiry.url).trim();
        if (!inquiry.url) throw new Error("请先输入公开网页地址（https://）。");
        if (!confirm("将按需联网请求该公开网页（" + inquiry.url + "）以补充公司公开信息。继续？")) return;
        const src = await api("enrich", { url: inquiry.url, confirmed: true });
        inquiry.url = src.url;
        inquiry.showPublic = true;
        inquiry.sources.push(src);
        inquiry.confirmed = false;
        await runAnalysis(false);
        notify("已读取公开网页并附加来源链接。");
        break;
      }
      case "add-public": {
        inquiry.url = ($("#public-url")?.value ?? inquiry.url).trim();
        inquiry.excerpt = ($("#public-excerpt")?.value ?? inquiry.excerpt).trim();
        if (!inquiry.url || !inquiry.excerpt) throw new Error("请填写公开网页地址与已核实的摘录文字。");
        let parsed;
        try { parsed = new URL(inquiry.url); } catch { throw new Error("公开网页地址格式无效，请使用 https:// 或 http://。"); }
        if (!["https:", "http:"].includes(parsed.protocol)) throw new Error("公开网页地址须以 https:// 或 http:// 开头。");
        inquiry.sources.push({ kind: "public", label: parsed.hostname || "公开来源", url: parsed.toString(), text: inquiry.excerpt });
        inquiry.excerpt = "";
        inquiry.showPublic = true;
        inquiry.confirmed = false;
        await runAnalysis(false);
        notify("已添加公开来源摘录并更新字段核对。");
        break;
      }
      case "choose-field": {
        const key = btn.dataset.field;
        const option = analysis?.groups?.[key]?.options?.[Number(btn.dataset.index)];
        if (option) {
          inquiry.fields[key] = option.value;
          inquiry.edits.add(key);
          inquiry.confirmed = false;
          analysis.duplicates = await api("duplicates", inquiry.fields);
          render();
        }
        break;
      }
      case "add-inquiry-item":
        inquiry.items.push({ model: "", spec: "", quantity: 1, unit: "pcs" });
        inquiry.manualItems = true;
        inquiry.confirmed = false;
        render();
        break;
      case "remove-inquiry-item":
        inquiry.items.splice(Number(btn.dataset.index), 1);
        inquiry.manualItems = true;
        inquiry.confirmed = false;
        render();
        break;
      case "link-customer":
        inquiry.customerMode = "existing";
        inquiry.customerId = btn.dataset.id;
        render();
        notify("已选择关联该现有客户。");
        break;
      case "save-inquiry": {
        const evidence = Object.values(analysis?.groups || {}).flatMap(group => group.options || []);
        const saved = await api("inquiry", {
          id: inquiry.id,
          fields: inquiry.fields,
          items: inquiry.items,
          sources: inquiry.sources,
          evidence,
          reply: inquiry.reply,
          customerMode: inquiry.customerMode,
          customerId: inquiry.customerId,
          confirm: inquiry.confirmed,
          confirmDuplicate: inquiry.duplicateConfirmed,
        });
        await sync();
        inquiry.id = saved.id;
        inquiry.customerId = saved.customerId || "";
        if (saved.customerId) inquiry.customerMode = "existing";
        render();
        notify("询盘已保存到本机。");
        break;
      }
      case "quote-from-inquiry": {
        const draft = await api("quoteFrom", { inquiryId: inquiry.id });
        installOrder(draft);
        notify("已根据询盘生成报价单草稿，请核对单价后保存。");
        break;
      }
      case "copy-reply":
        await navigator.clipboard.writeText(inquiry.reply || "");
        notify("回复草稿已复制到剪贴板。");
        break;
      case "save-doc": {
        const saved = await api("document", order);
        await sync();
        order = structuredClone(saved);
        render();
        notify("单据 " + saved.number + " 已保存在本机。");
        break;
      }
      case "export-doc": {
        if (order.id) {
          const saved = await api("document", order);
          await sync();
          order = structuredClone(saved);
        }
        const exported = await api("pdf", { id: order.id, type: documentType });
        if (exported) notify("PDF 导出成功。");
        break;
      }
      case "type":
        documentType = btn.dataset.id;
        render();
        break;
      case "add-line":
        order.lines.push({ sku: "", model: "", name: "", spec: "", quantity: 1, unit: "pcs", price: null });
        render();
        break;
      case "remove-line":
        order.lines.splice(Number(btn.dataset.index), 1);
        render();
        break;
      case "new-entity":
        editor = {};
        editorId = "";
        render();
        break;
      case "edit-entity": {
        const list = view === "customers" ? workspace.customers : workspace.products;
        const found = list.find(item => item.id === btn.dataset.id);
        if (found) {
          editor = structuredClone(found);
          editorId = found.id;
          render();
        }
        break;
      }
      case "save-entity": {
        const kind = view === "customers" ? "customer" : "product";
        const saved = await api(kind, { ...editor, id: editorId });
        await sync();
        editor = structuredClone(saved);
        editorId = saved.id;
        render();
        notify((view === "customers" ? "客户档案" : "产品资料") + "已保存到本机。");
        break;
      }
      case "save-seller": {
        const payload = readForm("#seller-form", [...sellerFields, "currency"]);
        await api("seller", payload);
        await sync();
        render();
        notify("卖方公司与币种设置已保存。");
        break;
      }
      case "fill-demo-seller":
        await api("seller", demoSeller);
        await sync();
        render();
        notify("已填入并保存虚构卖方示例信息。");
        break;
      case "demo-suite":
        await loadDemoSuite();
        break;
      case "save-prefs":
        await savePrefsFromForm();
        render();
        notify("AI 模型与 WTransor 代理设置已保存。");
        break;
      case "clear-key":
        await savePrefsFromForm({ key: "", removeKey: true });
        render();
        notify("已清除系统安全存储中的 API Key。");
        break;
      case "test-model":
        await savePrefsFromForm();
        render();
        if (preferences.mode === "online" && !confirm("将向你配置的在线模型发送一条不含客户数据的连接测试请求。继续？")) return;
        await api("probeModel");
        notify("模型连接测试通过。");
        break;
    }
  });
});

root.addEventListener("input", event => {
  const target = event.target;
  if (view === "inquiry") {
    if (target.id === "source-text") { inquiry.text = target.value; return; }
    if (target.id === "public-url") { inquiry.url = target.value; return; }
    if (target.id === "public-excerpt") { inquiry.excerpt = target.value; return; }
    if (target.id === "draft-reply") { inquiry.reply = target.value; inquiry.manualReply = true; return; }
    if (target.dataset.review) {
      const key = target.dataset.review;
      inquiry.fields[key] = target.value;
      inquiry.edits.add(key);
      inquiry.confirmed = false;
      const box = $("#review-confirm");
      if (box) box.checked = false;
      return;
    }
    if (target.dataset.inquiryIndex !== undefined) {
      const row = inquiry.items[Number(target.dataset.inquiryIndex)];
      if (row) {
        row[target.name] = target.value;
        inquiry.manualItems = true;
        inquiry.confirmed = false;
        const box = $("#review-confirm");
        if (box) box.checked = false;
      }
      return;
    }
  }
  if (view === "documents" && target.closest("#order-fields")) {
    if (target.name === "add-product" || target.name === "refreshParties") return;
    if (target.dataset.line !== undefined) {
      const row = order.lines[Number(target.dataset.line)];
      if (row) row[target.name] = target.value;
    } else if (target.name) {
      order[target.name] = target.value;
    }
    schedulePreview();
    return;
  }
  if ((view === "customers" || view === "products") && target.closest("#entity-form") && target.name) {
    editor[target.name] = target.value;
  }
});

root.addEventListener("change", event => {
  const target = event.target;
  if (view === "inquiry") {
    if (target.id === "review-confirm") { inquiry.confirmed = target.checked; return; }
    if (target.id === "dup-confirm") { inquiry.duplicateConfirmed = target.checked; return; }
    if (target.name === "customerMode") { inquiry.customerMode = target.value; render(); return; }
    if (target.name === "customerId") { inquiry.customerId = target.value; return; }
    if (target.dataset.review) {
      void api("duplicates", inquiry.fields).then(dupes => {
        if (analysis) analysis.duplicates = dupes;
      }).catch(() => {});
      return;
    }
  }
  if (view === "documents" && target.closest("#order-fields")) {
    if (target.name === "add-product") {
      const prod = workspace.products.find(p => p.id === target.value);
      if (prod) {
        order.lines.push({ ...structuredClone(prod), productId: prod.id, quantity: 1, cartons: null });
        render();
      }
      return;
    }
    if (target.name === "refreshParties") {
      order.refreshParties = target.checked;
      schedulePreview(true);
      return;
    }
    schedulePreview(true);
    return;
  }
  if (view === "settings" && target.closest("#prefs-form") && target.name === "mode") {
    const draft = readForm("#prefs-form", ["mode", "endpoint", "model", "proxy", "target"]);
    preferences = { ...preferences, ...draft };
    render();
  }
});

root.addEventListener("toggle", event => {
  if (event.target.id === "public-panel") {
    inquiry.showPublic = event.target.open;
  }
}, true);

window.etrady.onSource(async ({ source, intent }) => {
  try {
    if (intent === "customer") {
      const extracted = await api("analyse", { sources: [source], model: false });
      const f = extracted.fields || {};
      const duplicates = await api("duplicates", f);
      show("customers", {
        company: f.company || "",
        contact: f.contact || "",
        email: f.email || "",
        phone: f.phone || "",
        country: f.country || "",
        website: f.website || "",
        address: f.address || "",
        registration: f.registration || "",
        notes: "【WhatsApp 选中消息】\n" + (source.text || ""),
        _duplicates: duplicates,
        _sourceNote: "已从你在 WTransor 选中的 WhatsApp 消息提取客户档案草稿，请核对后点击「保存客户档案」。",
      });
      notify("已从 WhatsApp 选中消息生成客户档案草稿，请核对后保存。");
      return;
    }
    inquiry.sources.push(source);
    inquiry.confirmed = false;
    show("inquiry");
    await runAnalysis(false);
    notify("已导入所选 WhatsApp 消息并完成询盘提取，请核对各字段与来源。");
  } catch (error) {
    notify(error.message || "处理 WhatsApp 消息失败。", true);
  }
});

async function init() {
  try {
    [workspace, preferences] = await Promise.all([api("workspace"), api("prefs")]);
    order = blankOrder();
    show("home");
  } catch (error) {
    notify(error.message || "初始化工作区失败。", true);
  }
}

void init();
