"use strict";

const {
  calculate,
  calculatePacking,
  calculatePackingGroup,
  documentTypes,
  themes,
  languages,
  incotermCode,
  fullIncoterm,
} = require("./domain.cjs");

const esc = value => String(value ?? "").replace(/[&<>"']/g, x => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[x]);
const num = v => Number(v || 0);
const fixed = (v, n = 2) => num(v).toLocaleString("en-US", { minimumFractionDigits: n, maximumFractionDigits: n });
const money = (v, c = "USD") => (v == null || v === "" || !Number.isFinite(Number(v))) ? "—" : `${c || "USD"} ${fixed(v, 2)}`;

const DEFAULT_COMPANY_LOGO_SVG = "data:image/svg+xml;utf8," + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 76" fill="none">
    <rect width="72" height="72" rx="14" y="2" fill="#132743"/>
    <path d="M22 18h34l-5 10H30l-3 9h24l-4 9H24l-3 10h26l-5 10H10L22 18z" fill="#ffffff"/>
    <path d="M26 37l12-7-4 10H22l4-3z" fill="#f59e0b"/>
    <path d="M35 37h22l-5 9H30l5-9z" fill="#14b8a6"/>
    <text x="86" y="36" font-family="Arial, sans-serif" font-size="22" font-weight="800" fill="#132743" letter-spacing="0.5">HARBORLIGHT</text>
    <text x="86" y="56" font-family="Arial, sans-serif" font-size="11" font-weight="700" fill="#58677e" letter-spacing="1.6">INDUSTRIAL DEMO CO., LTD</text>
  </svg>`
);

function makeProductSvgDataUrl(code = "SKU", accent = "#1f4b99", title = "PRODUCT") {
  return "data:image/svg+xml;utf8," + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" fill="none">
      <rect width="120" height="120" rx="12" fill="#f4f7fb"/>
      <rect x="10" y="10" width="100" height="100" rx="8" fill="#ffffff" stroke="${accent}" stroke-width="2"/>
      <rect x="22" y="24" width="76" height="44" rx="5" fill="${accent}" fill-opacity="0.12" stroke="${accent}" stroke-width="1.5"/>
      <circle cx="36" cy="46" r="7" fill="${accent}"/>
      <rect x="50" y="38" width="36" height="6" rx="3" fill="${accent}"/>
      <rect x="50" y="49" width="24" height="5" rx="2.5" fill="#71809a"/>
      <text x="60" y="88" text-anchor="middle" font-family="Arial, sans-serif" font-size="14" font-weight="800" fill="#18233a">${code}</text>
      <text x="60" y="102" text-anchor="middle" font-family="Arial, sans-serif" font-size="8.5" font-weight="700" fill="#67778e">${title}</text>
    </svg>`
  );
}

const DOCUMENT_STYLESHEET = `
@page { size: A4 portrait; margin: 10mm 12mm; }
* { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
body { margin: 0; background: #fff; color: #24324b; font-family: Inter, Arial, "PingFang SC", "Microsoft YaHei", sans-serif; font-size: 10px; line-height: 1.42; }
.document-paper { --doc: #1f4b99; --doc-alt: #dce5f0; --doc-soft: #f4f7fb; --doc-header-text: #ffffff; width: 794px; min-height: 1123px; margin: 0 auto; background: #fff; padding: 38px 42px; color: #24324b; font-family: Inter, Arial, "PingFang SC", "Microsoft YaHei", sans-serif; font-size: 10px; line-height: 1.42; }
.doc-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 20px; border-bottom: 2px solid var(--doc); padding-bottom: 13px; }
.doc-seller { display: flex; flex-direction: column; gap: 6px; max-width: 60%; }
.doc-logo { width: 165px; height: 38px; object-fit: contain; object-position: left center; }
.seller-block { font-size: 8.8px; color: #58677e; line-height: 1.55; margin-top: 2px; }
.seller-block b { display: block; font-size: 13px; color: #24324b; letter-spacing: .01em; margin-bottom: 2px; }
.doc-title { text-align: right; }
.doc-title h1 { font-size: 24px; color: var(--doc); letter-spacing: .02em; margin: 0 0 7px; line-height: 1.05; }
.doc-title p { margin: 2px 0; font-size: 9px; color: #58677e; }
.party-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 21px; margin: 16px 0 14px; break-inside: avoid; page-break-inside: avoid; }
.party-card { border-left: 3px solid var(--doc); padding-left: 9px; min-height: 74px; background: #fafcfe; padding-top: 4px; padding-bottom: 4px; padding-right: 6px; }
.party-card h4 { margin: 0 0 5px; color: var(--doc); font-size: 9px; letter-spacing: .1em; text-transform: uppercase; }
.party-card strong { font-size: 11px; display: block; color: #18233a; }
.party-card p { margin: 3px 0; color: #57667d; white-space: pre-line; overflow-wrap: anywhere; }
.doc-meta { display: flex; flex-wrap: wrap; gap: 8px 18px; background: var(--doc-soft, #f4f7fb); border: 1px solid #e5ebf3; border-left: 4px solid var(--doc); padding: 8px 11px; margin-bottom: 13px; color: #607087; break-inside: avoid; page-break-inside: avoid; }
.doc-meta b { color: #2e3f5b; }
.doc-table { width: 100%; border-collapse: collapse; margin: 10px 0; table-layout: auto; }
.doc-table thead { display: table-header-group; }
.doc-table tr { break-inside: avoid; page-break-inside: avoid; }
.doc-table th { background: var(--doc) !important; color: var(--doc-header-text, #fff) !important; padding: 7px 6px; text-align: left; font-size: 8.2px; letter-spacing: .02em; font-weight: 700; white-space: nowrap; }
.doc-table td { border-bottom: 1px solid #dce3ec; padding: 7px 6px; vertical-align: top; }
.doc-table td.num, .doc-table th.num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.doc-table .photo-cell { width: 70px; text-align: center; }
.doc-product-image { width: 58px; height: 58px; object-fit: cover; border: 1px solid #e1e6ed; border-radius: 4px; display: block; }
.doc-empty-image { width: 58px; height: 58px; background: #f1f4f8; border-radius: 4px; border: 1px dashed #d5deea; }
.doc-table .description { min-width: 160px; overflow-wrap: anywhere; }
.doc-table .description b { display: block; font-size: 9.5px; color: #18233a; }
.doc-table .description small { display: block; color: #5c6d86; margin-top: 2px; font-size: 8.2px; line-height: 1.42; }
.doc-table .doc-spec { font-size: 8px; color: #67778e; line-height: 1.5; margin-top: 2px; }
.doc-table.tier-table th.tier-pc, .doc-table.tier-table td.tier-pc { border-left: 1px solid #c9d4e4; text-align: center; vertical-align: middle; white-space: nowrap; }
.doc-tier-inline { margin-top: 4px; padding-top: 4px; border-top: 1px dashed #d5deea; display: grid; gap: 1px 6px; font-size: 7.5px; }
.doc-tier-inline-title { grid-column: 1 / -1; color: var(--doc); font-weight: 700; text-align: center; font-size: 7.5px; }
.doc-tier-inline-row { display: grid; grid-template-columns: repeat(var(--tier-cols, 3), minmax(0, 1fr)); gap: 2px 6px; text-align: center; }
.doc-tier-inline-row span { white-space: nowrap; color: #35506f; }
.doc-tier-inline-prices span { font-weight: 700; color: #1f3a5f; }
.doc-totals { width: 255px; margin-left: auto; margin-top: 12px; break-inside: avoid; page-break-inside: avoid; }
.doc-total-row { display: flex; justify-content: space-between; padding: 4px 0; color: #58687e; font-variant-numeric: tabular-nums; }
.doc-total-row.total { border-top: 2px solid var(--doc); margin-top: 3px; padding-top: 7px; font-size: 12px; font-weight: 700; color: var(--doc); }
.doc-reference { font-size: 8.2px; color: #65758b; text-align: right; margin-top: 3px; }
.doc-sections { margin-top: 14px; display: grid; gap: 9px; }
.doc-section { break-inside: avoid; page-break-inside: avoid; }
.doc-section h4 { font-size: 10px; color: var(--doc); margin: 0 0 5px; text-transform: uppercase; letter-spacing: .06em; }
.doc-section p, .doc-section li { color: #536278; margin: 2px 0; font-size: 8.8px; line-height: 1.5; }
.doc-section ol { padding-left: 16px; margin: 0; }
.bank-box { background: #f6f8fb; border-left: 3px solid var(--doc); padding: 9px 11px; white-space: pre-line; color: #2f3f58; font-size: 9.5px; line-height: 1.68; break-inside: avoid; page-break-inside: avoid; }
.doc-protection-notes { grid-column: 1 / -1; margin-top: 3px; padding: 9px 11px; border: 1px solid #d8e1ed; border-left: 4px solid var(--doc); background: #fbfcfe; border-radius: 6px; break-inside: avoid; page-break-inside: avoid; }
.doc-protection-heading { font-size: 9.5px; font-weight: 800; letter-spacing: .08em; color: var(--doc); margin-bottom: 5px; }
.doc-protection-block { padding: 4px 0; border-top: 1px dashed #dfe5ee; }
.doc-protection-block:first-of-type { border-top: 0; padding-top: 0; }
.doc-protection-block b { display: block; font-size: 8.4px; color: #33445e; }
.doc-protection-block p { margin: 2px 0 0; color: #5b6a7f; font-size: 8px; line-height: 1.45; }
.doc-signatures { display: grid; grid-template-columns: 1fr 1fr; gap: 85px; margin-top: 16px; padding-top: 28px; padding-bottom: 10px; position: relative; break-inside: avoid; page-break-inside: avoid; }
.sign-line { border-top: 1px solid #8c99aa; padding-top: 5px; text-align: center; color: #637288; font-size: 8.5px; }
.stamp { position: absolute; left: 16px; top: 2px; width: 56px; height: 56px; border: 2px solid #d65252; color: #cf4242; border-radius: 50%; display: grid; place-items: center; text-align: center; transform: rotate(-15deg); font-size: 7px; line-height: 1.1; font-weight: 700; background: rgba(255,255,255,.72); }
.contract-body { line-height: 1.72; color: #4d5d74; font-size: 9px; }
.contract-body h4 { color: var(--doc); margin: 13px 0 3px; font-size: 10px; }
.customs-doc { font-family: Arial, "Microsoft YaHei", sans-serif; color: #000; }
.customs-head { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 2px solid #000; padding-bottom: 6px; }
.customs-title { font-size: 19px; font-weight: 800; letter-spacing: .18em; text-align: center; flex: 1; }
.customs-order { font-size: 9px; white-space: nowrap; }
.customs-meta { font-size: 9px; color: #222; padding: 6px 0; }
.customs-grid { width: 100%; border-collapse: collapse; margin-bottom: 4px; }
.customs-grid th, .customs-grid td { border: 1px solid #4a4a4a; padding: 4px 5px; font-size: 8px; vertical-align: top; text-align: center; line-height: 1.45; }
.customs-grid th { background: #f0f3f7 !important; color: #000 !important; font-weight: 700; white-space: nowrap; }
.customs-grid td.left, .auth-table td.left { text-align: left; }
.customs-confirm { font-size: 9px; padding: 5px 0; }
.customs-bottom { display: grid; grid-template-columns: 1.1fr 1.2fr .8fr; gap: 12px; margin-top: 8px; font-size: 9px; line-height: 1.7; }
.customs-contact { font-size: 8px; color: #333; }
.customs-declare { font-size: 9px; }
.customs-official { border-left: 1px solid #999; padding-left: 10px; color: #666; }
.auth-doc { font-size: 10px; line-height: 1.8; }
.auth-title { font-size: 21px; font-weight: 800; text-align: center; letter-spacing: .25em; margin: 6px 0 10px; }
.auth-no { font-size: 9px; text-align: right; }
.auth-intro { font-size: 10px; }
.auth-items { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 3px 18px; font-size: 10px; padding: 8px 2px; }
.auth-declare, .auth-valid { font-size: 9px; }
.auth-parties { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; margin: 10px 0; }
.auth-party { border: 1px solid #555; padding: 9px; font-size: 9px; line-height: 1.75; }
.auth-table { width: 100%; border-collapse: collapse; margin: 6px 0; }
.auth-table th, .auth-table td { border: 1px solid #4a4a4a; padding: 6px 8px; font-size: 9px; text-align: center; }
.auth-table th { background: #f0f3f7 !important; color: #000 !important; white-space: nowrap; width: 88px; }
.auth-back { font-size: 8.5px; color: #333; }
.auth-sign { display: grid; grid-template-columns: 1fr 1fr; gap: 40px; margin-top: 24px; font-size: 9px; line-height: 2; }
.auth-foot { font-size: 8px; color: #555; text-align: center; margin-top: 20px; border-top: 1px solid #999; padding-top: 6px; }
@media print {
  body { background: #fff; }
  .document-paper { width: 100% !important; min-height: 0 !important; padding: 0 !important; margin: 0 !important; box-shadow: none !important; }
}
`;

const PACKING_STYLESHEET = `
@page { size: A4 landscape; margin: 8mm; }
* { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
body { margin: 0; background: #fff; font-family: Inter, Arial, "PingFang SC", "Microsoft YaHei", sans-serif; color: #182b45; }
.packing-document-paper { width: 279mm; box-sizing: border-box; margin: 0 auto; background: #fff; padding: 0; }
.packing-document-body { --packing-primary: #1f4b99; --packing-secondary: #fff; --packing-soft: #f2f6fc; --packing-header-text: #fff; }
.packing-output-header { display: flex; justify-content: space-between; gap: 8mm; border-bottom: 2px solid var(--packing-primary); padding-bottom: 5mm; }
.packing-output-seller { display: flex; gap: 4mm; max-width: 64%; align-items: flex-start; }
.packing-output-logo { width: 40mm; height: 15mm; object-fit: contain; object-position: left top; }
.packing-output-seller b { display: block; font-size: 13.5pt; font-weight: 800; color: #182b45; }
.packing-output-seller small, .packing-output-meta small, .packing-output-meta span { display: block; color: #617188; font-size: 7.8pt; line-height: 1.55; }
.packing-output-title { text-align: right; }
.packing-output-title h1 { margin: 0; color: var(--packing-primary); font-size: 22pt; letter-spacing: .05em; }
.packing-output-meta { display: grid; grid-template-columns: 1.5fr 1fr 1fr; gap: 6mm; margin: 5mm 0; break-inside: avoid; page-break-inside: avoid; }
.packing-output-meta--two { grid-template-columns: 1.65fr 1fr; }
.packing-output-meta > div { border-left: 3px solid var(--packing-primary); padding-left: 3mm; min-height: 18mm; }
.packing-output-meta b { display: block; font-size: 9.5pt; font-weight: 800; margin: 1mm 0; }
.packing-output-table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 8.5pt; }
.packing-output-table thead { display: table-header-group; }
.packing-output-table tr { break-inside: avoid; page-break-inside: avoid; }
.packing-output-table th { padding: 2.2mm 1mm; background: var(--packing-primary) !important; color: var(--packing-header-text) !important; border: 1px solid #b8c6d7; text-align: center; font-size: 7.6pt; font-weight: 800; line-height: 1.25; }
.packing-output-table td { padding: 2.2mm 1.2mm; border: 1px solid #c9d3e0; vertical-align: middle; line-height: 1.35; }
.packing-output-table .packing-output-num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.packing-output-table .packing-output-group, .packing-output-table .packing-output-size { text-align: center; white-space: nowrap; }
.packing-output-table th:nth-child(1) { width: 5.5%; }
.packing-output-table th:nth-child(2) { width: 21.5%; }
.packing-output-table th:nth-child(3), .packing-output-table th:nth-child(4) { width: 7%; }
.packing-output-table th:nth-child(5) { width: 5.5%; }
.packing-output-table th:nth-child(6), .packing-output-table th:nth-child(7) { width: 7.5%; }
.packing-output-table th:nth-child(8) { width: 13%; }
.packing-output-table th:nth-child(9), .packing-output-table th:nth-child(10), .packing-output-table th:nth-child(11), .packing-output-table th:nth-child(12) { width: 6.375%; }
.packing-output-description { overflow-wrap: anywhere; font-weight: 600; }
.packing-output-total td { background: var(--packing-soft) !important; font-weight: 800; color: var(--packing-primary); }
.packing-output-empty { text-align: center; color: #8190a3; padding: 8mm !important; }
.packing-output-note { margin-top: 4mm; border-left: 3px solid var(--packing-primary); background: var(--packing-soft) !important; padding: 3mm; font-size: 8pt; color: #53667f; break-inside: avoid; }
.packing-output-footer { display: flex; justify-content: space-between; margin-top: 5mm; padding-top: 3mm; border-top: 1px solid #d8e0ea; font-size: 7.4pt; font-weight: 600; color: #718198; break-inside: avoid; }
`;

function dutiesClause(incoterm = "") {
  return incotermCode(incoterm) === "DDP"
    ? "DDP includes destination customs clearance and the local duties/taxes expressly listed in the approved order confirmation; any excluded local charges remain payable by the buyer."
    : "Unless expressly agreed otherwise, destination customs clearance, import duties, VAT/GST, brokerage and related local charges are payable by the buyer.";
}

function documentProtectionClauses(o = {}) {
  const term = fullIncoterm(o.incoterm, o.namedPlace || o.originPort || "");
  const code = incotermCode(term);
  const tradeBody = term
    ? `The transaction is based on ${term}. Risk, delivery point and cost allocation follow the selected Incoterms® 2020 rule and named place. ${dutiesClause(term)}`
    : `Trade term (Incoterms® 2020) and named place are to be confirmed in writing prior to order confirmation. Risk, delivery point and cost allocation follow the mutually confirmed Incoterms® 2020 rule and named place. ${dutiesClause("")}`;
  const exwText = code === "EXW"
    ? "Under EXW, the buyer or its appointed forwarder is responsible for pickup, loading, export and import clearance, freight, insurance, destination handling, duties, taxes and all related charges from the named place."
    : "This notice applies only if EXW is selected. Under EXW, the buyer or its appointed forwarder is responsible for pickup, loading, export and import clearance, freight, insurance, destination handling, duties, taxes and all related charges from the named place.";
  return [
    {
      title: "TRADE, DELIVERY & TAX RESPONSIBILITY",
      body: tradeBody,
    },
    {
      title: "EXW Trade Term Notice:",
      body: exwText,
    },
    {
      title: "Customer Confirmation",
      body: "By signing, paying, replying with written approval, or releasing production or shipment instructions, the customer confirms that the company details, product model/specification, quantity, price, currency, trade term, delivery estimate, packing and payment terms have been reviewed and accepted.",
    },
  ];
}

function protectionClausesHtml(o = {}) {
  return `<div class="doc-protection-notes"><div class="doc-protection-heading">IMPORTANT COMMERCIAL NOTES</div>${documentProtectionClauses(o).map(x => `<div class="doc-protection-block"><b>${esc(x.title)}</b><p>${esc(x.body)}</p></div>`).join("")}</div>`;
}

function docNumberFor(order, type) {
  const cfg = documentTypes[type] || documentTypes.quotation;
  const prefix = cfg[0];
  const raw = String(order?.number || "").trim();
  if (!raw) return order?.language === "zh" ? "草稿" : "DRAFT";
  const digits = raw.replace(/^[A-Z]+-?/i, "");
  return `${prefix}-${digits}`;
}

function normalizeSeller(order) {
  const s = order?.seller || order?.company || {};
  const bank = s.bank && typeof s.bank === "object" ? s.bank : {
    beneficiary: s.beneficiary || s.company || s.name || "",
    name: typeof s.bank === "string" ? s.bank : "",
    account: s.account || "",
    swift: s.swift || "",
    address: s.bankAddress || "",
    notes: s.bankNotes || "",
  };
  return {
    name: s.company || s.name || "",
    company: s.company || s.name || "",
    zhName: s.zhName || s.company || s.name || "",
    address: s.address || "",
    contact: order?.salesperson || s.contact || "",
    phone: s.phone || "",
    email: s.email || "",
    website: s.website || "",
    taxId: s.taxId || s.registration || "",
    exporterCode: s.exporterCode || "",
    logo: s.logo || "",
    stamp: s.stamp || "",
    bank,
  };
}

function normalizeBuyer(order) {
  const b = order?.buyer || {};
  return {
    company: b.company || "—",
    contact: b.contact || "",
    address: b.address || "",
    country: b.country || "",
    email: b.email || "",
    phone: b.phone || "",
    taxId: b.taxId || b.registration || "",
  };
}

function docDescriptionHtml(x, o, { showHs = false, showMoq = false } = {}) {
  const model = String(x.model || x.sku || x.code || x.name || "").trim();
  const secondarySku = x.sku && x.model && x.sku !== x.model ? ` (${x.sku})` : "";
  const nameLine = x.name && x.name !== model ? x.name : "";
  const description = String(x.description || x.nameEn || x.spec || "").trim();
  const fitting = String(x.fitting || "").trim();
  const details = [nameLine, description !== nameLine ? description : "", fitting].filter(Boolean).map(v => `<small>${esc(v).replace(/\n/g, "<br>")}</small>`);
  const hs = x.hsCode || x.hs || "";
  const extras = [showHs && hs ? `HS ${hs}` : "", showMoq && x.moq ? `MOQ ${x.moq}` : ""].filter(Boolean);
  if (extras.length) details.push(`<small>${extras.map(esc).join(" · ")}</small>`);
  return `<b>${esc((model + secondarySku) || "—")}</b>${details.join("")}`;
}

function tierRangeLabel(r) {
  const lo = r.min != null ? r.min : 1;
  const hi = r.max;
  if (hi == null || hi === "") return lo + "+";
  return lo === hi ? String(lo) : lo + "-" + hi;
}

function headerTiersFor(o, lines) {
  for (const x of lines) {
    const ts = (Array.isArray(x.priceTiers) && x.priceTiers.length ? x.priceTiers : Array.isArray(x.priceRanges) ? x.priceRanges : [])
      .filter(r => r && r.price != null && String(r.price).trim() !== "");
    if ((x.tierEnabled || o._docType === "quotation-tier") && ts.length) return ts;
  }
  return [];
}

function renderOrderBodyMarkup(order, type = "quotation") {
  const canonicalType = type === "quote" ? "quotation" : type === "invoice" ? "inv" : type === "packing" ? "pl" : type;
  if (!documentTypes[type] && !documentTypes[canonicalType]) throw new Error("单据类型无效。");
  const langKey = languages[order?.language] ? order.language : "en";
  const t = languages[langKey];
  const seller = normalizeSeller(order);
  const buyer = normalizeBuyer(order);
  const c = calculate(order);
  const showImages = order?.showImages !== false;
  const showHs = order?.showHsCode !== false;
  const showMoq = Boolean(order?.showMoq);
  const showStamp = Boolean(order?.showStamp);
  const docNo = docNumberFor(order, canonicalType);
  const title = t[canonicalType] || t.quotation;
  const fullTerm = [order?.incoterm, order?.namedPlace].filter(Boolean).join(" ") || "—";
  const paymentTerm = order?.paymentTerm || order?.payment || "—";
  const leadTime = order?.leadTime || "—";

  const logoHtml = seller.logo ? `<img class="doc-logo" src="${esc(seller.logo)}" alt="${esc(seller.company || "Seller")}">` : "";
  const headerHtml = `<header class="doc-header"><div class="doc-seller">${logoHtml}<div class="seller-block"><b>${esc(seller.company || "—")}</b></div></div><div class="doc-title"><h1>${esc(title)}</h1><p>${esc(t.no)}: <b>${esc(docNo)}</b></p><p>${esc(t.date)}: ${esc(order?.date || "")}</p>${["quotation", "quotation-moq", "quotation-tier"].includes(canonicalType) && order?.validUntil ? `<p>${esc(t.valid)}: ${esc(order.validUntil)}</p>` : ""}${order?.reference ? `<p>REF: ${esc(order.reference)}</p>` : ""}</div></header>`;

  const sellerLines = [
    seller.address,
    [seller.contact, seller.phone].filter(Boolean).join(" · "),
    [seller.email, seller.website].filter(Boolean).join(" · "),
    seller.taxId ? `VAT / Tax ID: ${seller.taxId}` : "",
  ].filter(Boolean).join("\n");

  const buyerLines = [
    buyer.contact,
    buyer.address,
    buyer.country,
    buyer.email,
    buyer.phone,
    buyer.taxId ? `VAT / Reg: ${buyer.taxId}` : "",
  ].filter(Boolean).join("\n");

  const partiesHtml = `<div class="party-grid"><div class="party-card"><h4>${esc(t.seller)}</h4><strong>${esc(seller.company || "—")}</strong><p>${esc(sellerLines)}</p></div><div class="party-card"><h4>${esc(t.buyer)}</h4><strong>${esc(buyer.company)}</strong><p>${esc(buyerLines)}</p></div></div>`;

  const metaHtml = `<div class="doc-meta"><span>${esc(t.incoterm)}: <b>${esc(fullTerm)}</b></span><span>${esc(t.payment)}: <b>${esc(paymentTerm)}</b></span><span>${esc(t.lead)}: <b>${esc(leadTime)}</b></span><span>${esc(t.currency)}: <b>${esc(order?.currency || "USD")}</b></span>${order?.originPort ? `<span>FROM: <b>${esc(order.originPort)}</b></span>` : ""}${order?.destination ? `<span>TO: <b>${esc(order.destination)}</b></span>` : ""}</div>`;

  const qtyText = x => (x.quantity == null || x.quantity === "") ? "—" : fixed(x.quantity, num(x.quantity) % 1 ? 2 : 0);
  const photoCell = x => showImages ? `<td class="photo-cell">${x.image ? `<img class="doc-product-image" src="${esc(x.image)}" alt="">` : '<div class="doc-empty-image"></div>'}</td>` : "";
  const headers = (showPhoto = true) => `<thead><tr><th>#</th>${showImages && showPhoto ? '<th class="photo-cell">PHOTO</th>' : ""}<th>${esc(t.product)} / ${esc(t.description)}</th><th class="num">${esc(t.qty)}</th><th>${esc(t.unit)}</th><th class="num">${esc(t.unitPrice)}</th><th class="num">${esc(t.amount)}</th></tr></thead>`;

  const renderRows = mode => {
    const hTiers = headerTiersFor({ ...order, _docType: canonicalType }, c.lines);
    const hN = hTiers.length;
    return c.lines.map((x, i) => {
      const unitP = x.price ?? x.unitPrice;
      if (mode === "quotation-moq") {
        const moqQty = x.moq ?? x.quantity;
        return `<tr><td>${i + 1}</td>${photoCell(x)}<td class="description">${docDescriptionHtml(x, order, { showHs, showMoq: true })}</td><td class="num">${moqQty == null ? "—" : fixed(moqQty, 0)}</td><td>${esc(x.unit || "pcs")}</td><td class="num">${money(unitP, order?.currency)}</td></tr>`;
      }
      if (mode === "quotation-tier") {
        const rowTiers = (Array.isArray(x.priceTiers) && x.priceTiers.length ? x.priceTiers : Array.isArray(x.priceRanges) ? x.priceRanges : [])
          .filter(r => r && r.price != null && String(r.price).trim() !== "");
        const cells = hTiers.map((_, idx) => {
          const rt = rowTiers[idx];
          return `<td class="tier-pc">${rt ? fixed(rt.price, 2) : "—"}</td>`;
        }).join("");
        const priceCell = rowTiers.length && hN
          ? cells
          : `<td class="tier-pc" colspan="${hN || 1}">${unitP == null ? "—" : `${money(unitP, order?.currency)} / ${esc(x.unit || "pcs")}`}</td>`;
        return `<tr><td>${i + 1}</td>${photoCell(x)}<td class="description">${docDescriptionHtml(x, order, { showHs, showMoq })}</td>${priceCell}</tr>`;
      }
      if (mode === "packing") {
        return `<tr><td>${i + 1}</td><td class="description">${docDescriptionHtml(x, order, { showHs })}</td><td class="num">${qtyText(x)} ${esc(x.unit || "pcs")}</td><td class="num">${x.cartons != null ? fixed(x.cartons, 0) : "—"}</td><td class="num">${x.net != null ? fixed(x.net, 2) + " kg" : "—"}</td><td class="num">${x.gross != null ? fixed(x.gross, 2) + " kg" : "—"}</td><td class="num">${x.cbm != null ? fixed(x.cbm, 3) + " m³" : "—"}</td></tr>`;
      }
      if (mode === "ci") {
        return `<tr><td>${i + 1}</td>${photoCell(x)}<td class="description">${docDescriptionHtml(x, order, { showMoq })}</td><td>${esc(x.hsCode || x.hs || "—")}</td><td>${esc(x.origin || "—")}</td><td class="num">${qtyText(x)}</td><td>${esc(x.unit || "pcs")}</td><td class="num">${money(unitP, order?.currency)}</td><td class="num">${money(x.total, order?.currency)}</td></tr>`;
      }
      return `<tr><td>${i + 1}</td>${photoCell(x)}<td class="description">${docDescriptionHtml(x, order, { showHs, showMoq })}</td><td class="num">${qtyText(x)}</td><td>${esc(x.unit || "pcs")}</td><td class="num">${money(unitP, order?.currency)}</td><td class="num">${money(x.total, order?.currency)}</td></tr>`;
    }).join("");
  };

  const refHtml = c.moneyComplete && order?.referenceCurrency && num(order?.exchangeRate) > 0
    ? `<div class="doc-reference">Reference total: ${money(c.total * num(order.exchangeRate), order.referenceCurrency)} · Rate ${fixed(order.exchangeRate, 4)}</div>`
    : "";

  const isZh = langKey === "zh";
  const subtotalDisplay = c.moneyComplete ? money(c.subtotal, order?.currency) : "—";
  const grandTotalDisplay = c.moneyComplete ? money(c.total, order?.currency) : "—";
  const totalsHtml = `<div class="doc-totals"><div class="doc-total-row"><span>${isZh ? "商品小计" : "Products subtotal"}</span><span>${subtotalDisplay}</span></div>${c.discount ? `<div class="doc-total-row"><span>${isZh ? "折扣" : "Discount"}</span><span>− ${money(c.discount, order?.currency)}</span></div>` : ""}${c.freight ? `<div class="doc-total-row"><span>${isZh ? "运费" : "Freight"}</span><span>${money(c.freight, order?.currency)}</span></div>` : ""}${c.insurance ? `<div class="doc-total-row"><span>${isZh ? "保险" : "Insurance"}</span><span>${money(c.insurance, order?.currency)}</span></div>` : ""}${c.other ? `<div class="doc-total-row"><span>${isZh ? "其他费用" : "Other charges"}</span><span>${money(c.other, order?.currency)}</span></div>` : ""}<div class="doc-total-row total"><span>${isZh ? "总金额" : "GRAND TOTAL"}</span><span>${grandTotalDisplay}</span></div>${refHtml}</div>`;

  const bankLines = [
    seller.bank.beneficiary && `Beneficiary: ${seller.bank.beneficiary}`,
    seller.bank.name && `Bank: ${seller.bank.name}`,
    seller.bank.account && `A/C No.: ${seller.bank.account}`,
    seller.bank.swift && `SWIFT / BIC: ${seller.bank.swift}`,
    seller.bank.address && `Bank Address: ${seller.bank.address}`,
    seller.bank.notes,
  ].filter(Boolean).map(esc).join("\n");

  const termsHtml = ({ includeBank = false } = {}) => `<div class="doc-sections"><div class="doc-section"><h4>${esc(t.terms)}</h4><ol><li>${esc(t.incoterm)}: ${esc(fullTerm)}</li><li>${esc(t.payment)}: ${esc(paymentTerm)}</li><li>${esc(t.lead)}: ${esc(leadTime)}</li><li>${esc(dutiesClause(fullTerm))}</li>${order?.packingTerm ? `<li>Packing: ${esc(order.packingTerm)}</li>` : ""}${order?.shippingMethod ? `<li>Shipping: ${esc(order.shippingMethod)}</li>` : ""}${order?.notes ? `<li>${esc(order.notes)}</li>` : ""}</ol></div>${includeBank ? `<div class="doc-section"><h4>${esc(t.bank)}</h4><div class="bank-box">${bankLines || "Please configure beneficiary bank details in Company Settings."}</div></div>` : ""}${protectionClausesHtml(order)}</div>`;

  const signaturesHtml = `<div class="doc-signatures">${showStamp ? `<div class="stamp">${esc((seller.company || "AUTHORIZED").split(/\s+/)[0].slice(0, 10).toUpperCase())}<br>AUTHORIZED<br>SEAL</div>` : ""}<div class="sign-line">${esc(t.signatureSeller)}<br>${esc(seller.contact || seller.company)}</div><div class="sign-line">${esc(t.signatureBuyer)}<br>${esc(buyer.contact || buyer.company)}</div></div>`;

  if (canonicalType === "customs") {
    return `<div class="customs-doc">
      <div class="customs-head"><span class="customs-title">中华人民共和国出口货物报关单</span><span class="customs-order">单号：${esc(docNo)}</span></div>
      <div class="customs-meta">预录入编号：__________　海关编号：__________　页码/页数：1/1</div>
      <table class="customs-grid">
        <tr><th>境内发货人</th><td colspan="2">${esc(seller.zhName || seller.company || "—")}<br>(${esc(seller.taxId)})(${esc(seller.exporterCode)})</td><th>出境关别</th><td>${esc(order?.customsOffice || "—")}</td><th>出口日期</th><td>${esc(order?.etd || order?.date)}</td><th>申报日期</th><td>${esc(order?.date)}</td></tr>
        <tr><th>境外收货人</th><td colspan="2">${esc(buyer.company)} ${buyer.contact ? "· " + esc(buyer.contact) : ""}</td><th>运输方式</th><td>${esc(order?.transportMode || "—")}</td><th>提运单号</th><td colspan="3">${esc(order?.billOfLading || "—")}</td></tr>
        <tr><th>合同协议号</th><td>${esc(order?.contractNumber || docNo)}</td><th>贸易国（地区）</th><td>${esc(buyer.country || "—")}</td><th>指运港</th><td>${esc(order?.destination || "—")}</td><th>离境口岸</th><td colspan="2">${esc(order?.originPort || "—")}</td></tr>
        <tr><th>件数</th><td>${c.cartons == null ? "—" : fixed(c.cartons, 0)}</td><th>毛重（千克）</th><td>${c.gross == null ? "—" : fixed(c.gross, 2)}</td><th>净重（千克）</th><td>${c.net == null ? "—" : fixed(c.net, 2)}</td><th>成交方式</th><td colspan="2">${esc(incotermCode(fullTerm) || "—")}</td></tr>
      </table>
      <table class="customs-grid">
        <tr><th>项号</th><th>商品编号</th><th>商品名称、规格型号</th><th>数量及单位</th><th>单价</th><th>总价</th><th>币制</th><th>原产国</th><th>最终目的国</th><th>征免</th></tr>
        ${c.lines.map((x, i) => `<tr><td>${i + 1}</td><td>${esc(x.hsCode || x.hs || "—")}</td><td class="left">${esc(x.name || x.model)} | 型号:${esc(x.model || x.sku)} ${x.spec ? "| " + esc(x.spec) : ""}</td><td>${qtyText(x)} ${esc(x.unit || "pcs")}</td><td>${fixed(x.price ?? x.unitPrice, 4)}</td><td>${fixed(x.total, 2)}</td><td>${esc(order?.currency || "USD")}</td><td>${esc(x.origin || "China")}</td><td>${esc(buyer.country || "—")}</td><td>照章征税</td></tr>`).join("")}
      </table>
      <div class="customs-confirm">特殊关系确认：否　价格影响确认：否　支付特许权使用费确认：否</div>
      <div class="customs-bottom">
        <div class="customs-contact">报关联系人：${esc(seller.contact)} · ${esc(seller.phone)}</div>
        <div class="customs-declare">兹申明对以上内容承担如实申报、依法纳税之法律责任<br>申报单位（签章）：${esc(seller.zhName || seller.company)}<br>${esc(order?.date)}</div>
        <div class="customs-official">海关批注及签章</div>
      </div>
    </div>`;
  }

  if (canonicalType === "authorization") {
    const broker = order?.customsBroker || "指定报关行";
    return `<div class="customs-doc auth-doc">
      <div class="auth-title">代理报关委托书</div>
      <div class="auth-no">委托编号：${esc(docNo)}</div>
      <div class="auth-intro">现委托 <b>${esc(broker)}</b>（受托方）代理我方办理以下事宜：</div>
      <div class="auth-items"><span>☑ A、填单申报</span><span>□ B、陪同查验</span><span>□ C、缴纳海关税费</span><span>☑ D、办理海关证明联</span></div>
      <p class="auth-declare">我单位保证遵守《海关法》和国家有关法规，保证所提供的情况真实、完整、单货相符。</p>
      <div class="auth-parties">
        <div class="auth-party"><b>委托方（盖章）：</b>${esc(seller.zhName || seller.company)}<br>${esc(seller.address)}<br>电话：${esc(seller.phone)}<br>日期：${esc(order?.date)}</div>
        <div class="auth-party"><b>被委托方（盖章）：</b>${esc(broker)}<br>单据号：${esc(docNo)}<br>总金额：${money(c.total, order?.currency)}</div>
      </div>
    </div>`;
  }

  if (canonicalType === "contract") {
    return `${headerHtml}${partiesHtml}<div class="contract-body"><p>This Sales Contract is made between the Seller and Buyer stated above. Both parties agree to the following terms for the goods listed herein.</p><h4>1. GOODS AND PRICE</h4><table class="doc-table">${headers()}<tbody>${renderRows("commercial")}</tbody></table>${totalsHtml}<h4>2. TRADE TERMS & PAYMENT</h4><p>Incoterm: ${esc(fullTerm)}. Payment: ${esc(paymentTerm)}. Lead time: ${esc(leadTime)}.</p><h4>3. PACKING AND SHIPMENT</h4><p>${esc(order?.packingTerm || "Export standard carton packing.")} ${order?.shippingMethod ? `Shipping method: ${esc(order.shippingMethod)}.` : ""} ${order?.originPort ? `Port of loading: ${esc(order.originPort)}.` : ""} ${order?.destination ? `Destination: ${esc(order.destination)}.` : ""}</p><h4>4. BANK INFORMATION & OTHER CONDITIONS</h4><div class="bank-box">${bankLines || "See Proforma Invoice for beneficiary bank account."}</div>${order?.notes ? `<p>${esc(order.notes)}</p>` : ""}</div>${signaturesHtml}`;
  }

  if (canonicalType === "pl") {
    return `${headerHtml}${partiesHtml}${metaHtml}<table class="doc-table"><thead><tr><th>#</th><th>${esc(t.product)} / ${esc(t.description)}</th><th class="num">${esc(t.qty)}</th><th class="num">${esc(t.cartons)}</th><th class="num">${esc(t.net)}</th><th class="num">${esc(t.gross)}</th><th class="num">${esc(t.volume)}</th></tr></thead><tbody>${renderRows("packing")}</tbody></table><div class="doc-totals"><div class="doc-total-row"><span>${esc(t.cartons)}</span><span>${c.cartons != null ? fixed(c.cartons, 0) : fixed(c.cartonsSum, 0)}</span></div><div class="doc-total-row"><span>${esc(t.net)}</span><span>${c.net != null ? fixed(c.net, 2) + " kg" : fixed(c.netSum, 2) + " kg"}</span></div><div class="doc-total-row"><span>${esc(t.gross)}</span><span>${c.gross != null ? fixed(c.gross, 2) + " kg" : fixed(c.grossSum, 2) + " kg"}</span></div><div class="doc-total-row total"><span>${esc(t.volume)}</span><span>${c.cbm != null ? fixed(c.cbm, 3) + " m³" : fixed(c.cbmSum, 3) + " m³"}</span></div></div><div class="doc-sections"><div class="doc-section"><h4>SHIPPING MARKS</h4><p>${esc(order?.marks || order?.shippingMark || "N/M")}</p></div>${order?.notes ? `<div class="doc-section"><h4>NOTES</h4><p>${esc(order.notes)}</p></div>` : ""}</div>${signaturesHtml}`;
  }

  if (canonicalType === "ci") {
    const hsHead = isZh ? "HS 编码" : "HS CODE";
    const originHead = isZh ? "原产地" : "ORIGIN";
    return `${headerHtml}${partiesHtml}${metaHtml}<table class="doc-table"><thead><tr><th>#</th>${showImages ? '<th class="photo-cell">PHOTO</th>' : ""}<th>${esc(t.product)} / ${esc(t.description)}</th><th>${hsHead}</th><th>${originHead}</th><th class="num">${esc(t.qty)}</th><th>${esc(t.unit)}</th><th class="num">${esc(t.unitPrice)}</th><th class="num">${esc(t.amount)}</th></tr></thead><tbody>${renderRows("ci")}</tbody></table>${totalsHtml}${termsHtml({ includeBank: false })}${signaturesHtml}`;
  }

  if (canonicalType === "quotation-moq") {
    return `${headerHtml}${partiesHtml}${metaHtml}<table class="doc-table"><thead><tr><th>#</th>${showImages ? '<th class="photo-cell">PHOTO</th>' : ""}<th>${esc(t.product)} / ${esc(t.description)}</th><th class="num">MOQ</th><th>${esc(t.unit)}</th><th class="num">${esc(t.unitPrice)}</th></tr></thead><tbody>${renderRows("quotation-moq")}</tbody></table>${termsHtml({ includeBank: false })}${signaturesHtml}`;
  }

  if (canonicalType === "quotation-tier") {
    const hTiers = headerTiersFor({ ...order, _docType: "quotation-tier" }, c.lines);
    const hN = hTiers.length;
    const cur = (hTiers[0] && hTiers[0].currency) || order?.currency || "USD";
    const priceTitle = isZh ? `阶梯单价（${esc(cur)}）` : `TIER UNIT PRICE (${esc(cur)})`;
    const rangeHead = hN
      ? hTiers.map(r => `<th class="tier-pc">${esc(tierRangeLabel(r))}</th>`).join("")
      : `<th class="tier-pc">${isZh ? "单价" : "UNIT PRICE"}</th>`;
    return `${headerHtml}${partiesHtml}${metaHtml}<table class="doc-table tier-table"><thead><tr><th rowspan="2">#</th>${showImages ? '<th rowspan="2" class="photo-cell">PHOTO</th>' : ""}<th rowspan="2">${esc(t.product)} / ${esc(t.description)}</th><th colspan="${hN || 1}" class="tier-pc">${priceTitle}</th></tr><tr>${rangeHead}</tr></thead><tbody>${renderRows("quotation-tier")}</tbody></table>${termsHtml({ includeBank: false })}${signaturesHtml}`;
  }

  const includeBank = canonicalType === "pi" || canonicalType === "inv";
  return `${headerHtml}${partiesHtml}${metaHtml}<table class="doc-table">${headers()}<tbody>${renderRows(canonicalType)}</tbody></table>${totalsHtml}${termsHtml({ includeBank })}${signaturesHtml}`;
}

function renderDocument(order, type = "quotation") {
  const theme = themes[order?.theme] || themes.navy;
  const langKey = languages[order?.language] ? order.language : "en";
  const dir = langKey === "ar" ? "rtl" : "ltr";
  const styleVars = `--doc:${theme.primary};--doc-alt:${theme.secondary};--doc-soft:${theme.soft};--doc-header-text:${theme.headerText}`;
  const markup = renderOrderBodyMarkup(order, type);
  const docNo = docNumberFor(order, type);
  return `<!doctype html><html lang="${esc(langKey)}" dir="${dir}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' data: blob:; style-src 'unsafe-inline'">
<title>${esc(docNo)}</title><style>${DOCUMENT_STYLESHEET}</style></head><body>
<article class="document-paper" dir="${dir}" style="${styleVars}">${markup}</article>
</body></html>`;
}

const PACKING_COPY = {
  en: { title: "PACKING LIST", shipTo: "SHIP TO", number: "PACKING LIST NO.", date: "DATE", shipmentDate: "SHIPMENT DATE", reference: "REFERENCE", carton: "CTN<br>NO.", description: "DESCRIPTION", qtyPer: "QTY<br>/ CTN", totalQty: "TOTAL<br>QTY", cartons: "CTNS", netPer: "N.W.<br>/ CTN", grossPer: "G.W.<br>/ CTN", size: "SIZE (CM)", cbmPer: "CBM<br>/ CTN", totalNet: "TOTAL<br>N.W.", totalGross: "TOTAL<br>G.W.", totalCbm: "TOTAL<br>CBM", total: "TOTAL", remarks: "REMARKS", generated: "Generated from Etrady Packing Data", pcs: "PCS", ctns: "CTNS", kgs: "KGS", cbm: "CBM", empty: "Please enter carton groups and products first." },
  zh: { title: "装箱单", shipTo: "收货方", number: "装箱单号", date: "日期", shipmentDate: "出货日期", reference: "参考号", carton: "箱号", description: "产品描述", qtyPer: "每箱数量", totalQty: "总数量", cartons: "箱数", netPer: "每箱净重", grossPer: "每箱毛重", size: "外箱尺寸（CM）", cbmPer: "每箱体积", totalNet: "总净重", totalGross: "总毛重", totalCbm: "总体积", total: "合计", remarks: "备注", generated: "由 Etrady 装箱数据生成", pcs: "件", ctns: "箱", kgs: "千克", cbm: "立方米", empty: "请先录入箱组和产品。" },
};

function renderPackingBodyMarkup(packing = {}, sellerInput = {}) {
  const lang = packing.language === "zh" ? "zh" : "en";
  const L = PACKING_COPY[lang];
  const theme = themes[packing.theme] || themes.navy;
  const seller = normalizeSeller({ seller: sellerInput });
  const c = calculatePacking(packing);
  const logo = seller.logo ? `<img class="packing-output-logo" src="${esc(seller.logo)}" alt="${esc(seller.company)}">` : "";
  const vars = `--packing-primary:${theme.primary};--packing-secondary:${theme.secondary};--packing-soft:${theme.soft};--packing-header-text:${theme.headerText}`;
  const metaClass = packing.reference ? "" : " packing-output-meta--two";

  let cartonsBefore = 0;
  let rows = "";
  (packing.groups || []).forEach(group => {
    const gc = calculatePackingGroup(group);
    const items = gc.items.length ? gc.items : [{ sku: "", description: "", qtyPerCarton: 0, unit: "pcs", totalQty: 0 }];
    const rowSpan = items.length;
    const start = cartonsBefore + 1;
    const end = start + Math.max(0, gc.cartons - 1);
    const cartonNo = gc.cartons ? (start === end ? String(start) : `${start}-${end}`) : "—";
    cartonsBefore += gc.cartons;

    items.forEach((item, index) => {
      const cartonCell = index === 0 ? `<td rowspan="${rowSpan}" class="packing-output-group">${cartonNo}</td>` : "";
      const shared = index === 0 ? (
        `<td rowspan="${rowSpan}" class="packing-output-num">${fixed(gc.cartons, 0)}</td>` +
        `<td rowspan="${rowSpan}" class="packing-output-num">${fixed(gc.netPerCarton, 3)}</td>` +
        `<td rowspan="${rowSpan}" class="packing-output-num">${fixed(gc.grossPerCarton, 3)}</td>` +
        `<td rowspan="${rowSpan}" class="packing-output-size">${fixed(gc.length, 1)} × ${fixed(gc.width, 1)} × ${fixed(gc.height, 1)}</td>` +
        `<td rowspan="${rowSpan}" class="packing-output-num">${fixed(gc.unitCbm, 4)}</td>` +
        `<td rowspan="${rowSpan}" class="packing-output-num">${fixed(gc.totalNet, 3)}</td>` +
        `<td rowspan="${rowSpan}" class="packing-output-num">${fixed(gc.totalGross, 3)}</td>` +
        `<td rowspan="${rowSpan}" class="packing-output-num">${fixed(gc.totalCbm, 3)}</td>`
      ) : "";
      const desc = [item.sku, item.description].filter(Boolean).map(esc).join(item.sku && item.description ? " · " : "") || "—";
      const unit = lang === "zh" && /^(pcs?|pieces?)$/i.test(String(item.unit || "")) ? "件" : (item.unit || "pcs");
      rows += `<tr>${cartonCell}<td class="packing-output-description">${desc}</td><td class="packing-output-num">${fixed(item.qtyPerCarton, 0)} ${esc(unit)}</td><td class="packing-output-num">${fixed(item.totalQty, 0)} ${esc(unit)}</td>${shared}</tr>`;
    });
  });

  return `<div class="packing-document-body" style="${vars}">
    <div class="packing-output-header">
      <div class="packing-output-seller">${logo}<div><b>${esc(seller.company)}</b><small>${esc(seller.address)}</small><small>${esc([seller.phone, seller.email].filter(Boolean).join(" · "))}</small></div></div>
      <div class="packing-output-title"><h1>${L.title}</h1></div>
    </div>
    <div class="packing-output-meta${metaClass}">
      <div><small>${L.shipTo}</small><b>${esc(packing.shipTo || "—")}</b><span>${esc([packing.contact, packing.phone].filter(Boolean).join(" · "))}</span><span>${esc(packing.address || "")}</span></div>
      <div><small>${L.number}</small><b>${esc(packing.number || "—")}</b><span>${L.date}: ${esc(packing.date || "—")}</span><span>${L.shipmentDate}: ${esc(packing.shipmentDate || "—")}</span></div>
      ${packing.reference ? `<div><small>${L.reference}</small><b>${esc(packing.reference)}</b><span>${esc(packing.terms || "")}</span></div>` : ""}
    </div>
    <table class="packing-output-table">
      <thead><tr><th>${L.carton}</th><th>${L.description}</th><th>${L.qtyPer}</th><th>${L.totalQty}</th><th>${L.cartons}</th><th>${L.netPer}</th><th>${L.grossPer}</th><th>${L.size}</th><th>${L.cbmPer}</th><th>${L.totalNet}</th><th>${L.totalGross}</th><th>${L.totalCbm}</th></tr></thead>
      <tbody>
        ${rows || `<tr><td colspan="12" class="packing-output-empty">${L.empty}</td></tr>`}
        <tr class="packing-output-total"><td colspan="3">${L.total}</td><td class="packing-output-num">${fixed(c.qty, 0)} ${L.pcs}</td><td class="packing-output-num">${fixed(c.cartons, 0)}</td><td colspan="4"></td><td class="packing-output-num">${fixed(c.net, 3)}</td><td class="packing-output-num">${fixed(c.gross, 3)}</td><td class="packing-output-num">${fixed(c.cbm, 3)}</td></tr>
      </tbody>
    </table>
    ${packing.terms ? `<div class="packing-output-note"><b>${L.remarks}:</b> ${esc(packing.terms)}</div>` : ""}
    <div class="packing-output-footer"><span>${L.generated}</span><span>${L.total}: ${fixed(c.cartons, 0)} ${L.ctns} · ${fixed(c.gross, 3)} ${L.kgs} · ${fixed(c.cbm, 3)} ${L.cbm}</span></div>
  </div>`;
}

function renderPackingDocument(packing = {}, sellerInput = {}) {
  const lang = packing.language === "zh" ? "zh" : "en";
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' data: blob:; style-src 'unsafe-inline'">
<title>${esc(packing.number || "Packing List")}</title><style>${PACKING_STYLESHEET}</style></head><body>
<article class="packing-document-paper">${renderPackingBodyMarkup(packing, sellerInput)}</article>
</body></html>`;
}

module.exports = {
  renderDocument,
  renderOrderBodyMarkup,
  renderPackingDocument,
  renderPackingBodyMarkup,
  DEFAULT_COMPANY_LOGO_SVG,
  makeProductSvgDataUrl,
  DOCUMENT_STYLESHEET,
  PACKING_STYLESHEET,
  esc,
};
