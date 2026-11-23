"use strict";

const { calculate, documentTypes } = require("./domain.cjs");
const esc = value => String(value ?? "").replace(/[&<>"']/g, x => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[x]);

const stylesheet = `
@page{size:A4;margin:13mm 13mm 14mm}*{box-sizing:border-box}body{margin:0;background:white;color:#1d3044;font:10.5pt system-ui,sans-serif;line-height:1.45}
article{max-width:184mm;margin:auto}header{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;border-bottom:3px solid #116956;padding:4mm 0 5mm}
h1,h2,p{margin:0}h1{font-size:24pt;color:#173248;line-height:1.08}h2{font-size:10pt;color:#136350;margin:0 0 4px}.meta{text-align:right;color:#384c5e;font-size:9.5pt;min-width:100px}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:3mm;margin:5mm 0}.box{background:#f0f5f3;padding:3mm 4mm;border-radius:3px;overflow-wrap:anywhere;white-space:pre-line;break-inside:avoid}.party strong{font-size:12pt}
table{border-collapse:collapse;width:100%;table-layout:auto;font-size:9.2pt;margin:5mm 0}thead{display:table-header-group}tr{break-inside:avoid}th,td{padding:2mm 1.4mm;border-bottom:1px solid #dce5e8;text-align:left;vertical-align:top}
th{background:#e6f1ef;color:#123c41;font-weight:650}td.num,th.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}td.desc{min-width:37mm;overflow-wrap:anywhere;white-space:pre-line}.dim{color:#546977;font-size:.93em}.totals{margin:3mm 0 0 auto;width:min(90mm,100%);break-inside:avoid}.totals div{display:flex;justify-content:space-between;gap:12px;padding:1.6mm 2mm}.totals .total{font-size:12pt;background:#e6f1ef;font-weight:bold}
.terms{break-inside:avoid;margin-top:6mm}.terms h2{border-bottom:1px solid #d7e5e1;padding-bottom:1mm}.notes{white-space:pre-wrap;overflow-wrap:anywhere}
@media screen{body{padding:24px}article{min-height:70vh}}
`;

const words = {
  en: {
    seller: "Seller", buyer: "Buyer", number: "Document no.", date: "Date", valid: "Valid until", ref: "Buyer reference", terms: "Trade terms",
    incoterm: "Incoterm", payment: "Payment", lead: "Lead time", from: "Origin / loading port", to: "Destination", mark: "Shipping marks", notes: "Notes",
    item: "Model / description", qty: "Quantity", hs: "HS code", origin: "Origin", price: "Unit price", amount: "Amount", subtotal: "Subtotal",
    discount: "Discount", freight: "Freight", insurance: "Insurance", other: "Other charges", total: "Total", packing: "Packing totals",
    carton: "Cartons", net: "Net, kg", gross: "Gross, kg", cbm: "Volume, m³", bank: "Payment details", beneficiary: "Beneficiary", account: "Account", draft: "DRAFT",
  },
  zh: {
    seller: "卖方", buyer: "买方", number: "单据编号", date: "日期", valid: "有效期至", ref: "买方参考号", terms: "贸易条款",
    incoterm: "贸易术语", payment: "付款方式", lead: "交期", from: "出发地 / 装运港", to: "目的地", mark: "唛头", notes: "备注",
    item: "型号 / 描述", qty: "数量", hs: "HS 编码", origin: "原产地", price: "单价", amount: "金额", subtotal: "商品小计",
    discount: "折扣", freight: "运费", insurance: "保险", other: "其他费用", total: "总金额", packing: "包装合计",
    carton: "箱数", net: "净重（kg）", gross: "毛重（kg）", cbm: "体积（m³）", bank: "收款信息", beneficiary: "受益人", account: "账号", draft: "草稿",
  },
};

function renderDocument(order, type) {
  const cfg = documentTypes[type];
  if (!cfg) throw new Error("单据类型无效。");
  const t = words[order.language] || words.en;
  const title = cfg[order.language === "zh" ? 2 : 1];
  const totals = calculate(order);
  const packing = type === "packing";
  const customs = type === "ci";
  const bank = type === "pi" || type === "invoice";
  const currency = new Intl.NumberFormat("en", { style: "currency", currency: order.currency, currencyDisplay: "code" });
  const format = (value, digits = 3) => value == null ? "—" : new Intl.NumberFormat("en", { maximumFractionDigits: digits }).format(value);
  const cash = value => value == null ? "—" : currency.format(value);
  const datum = (label, value) => value ? esc(label) + " · " + esc(value) + "<br>" : "";
  const td = value => "<td>" + esc(value || "—") + "</td>";
  const numeric = value => '<td class="num">' + esc(value) + "</td>";
  const parties = (label, party = {}) => '<section class="box party"><h2>' + esc(label) + "</h2><strong>" + esc(party.company || "—") +
    "</strong><br>" + [party.contact, party.address, party.country, party.email, party.phone, party.registration].filter(Boolean).map(esc).join("<br>") + "</section>";
  const headers = ["#", t.item, ...(customs ? [t.hs, t.origin] : []), t.qty, ...(packing ? [t.carton, t.net, t.gross, t.cbm] : [t.price, t.amount])];
  const heading = headers.map((name, i) => '<th class="' + (i < (customs ? 4 : 2) ? "" : "num") + '">' + esc(name) + "</th>").join("");
  const rows = totals.lines.map((item, i) => {
    const identity = [item.model || item.sku || item.name, item.model && item.sku && item.model !== item.sku ? item.sku : ""].filter(Boolean).join(" · ");
    const description = [item.name && item.name !== identity ? item.name : "", item.spec].filter(Boolean).join("\n");
    return "<tr>" + td(i + 1) + '<td class="desc"><strong>' + esc(identity || "—") + '</strong><div class="dim">' + esc(description) + "</div></td>" +
      (customs ? td(item.hs) + td(item.origin) : "") +
      numeric(format(item.quantity) + " " + item.unit) +
      (packing ? [item.cartons, item.net, item.gross, item.cbm].map(value => numeric(format(value))).join("") : numeric(cash(item.price)) + numeric(cash(item.total))) + "</tr>";
  }).join("");
  const amountRow = (label, value, total = false) => '<div class="' + (total ? "total" : "") + '"><span>' + esc(label) + "</span><span>" + esc(value) + "</span></div>";
  const figures = packing
    ? amountRow(t.carton, format(totals.cartons)) + amountRow(t.net, format(totals.net)) + amountRow(t.gross, format(totals.gross)) + amountRow(t.cbm, format(totals.cbm))
    : amountRow(t.subtotal, totals.moneyComplete ? cash(totals.subtotal) : "—") +
      ["discount", "freight", "insurance", "other"].filter(field => order[field]).map(field => amountRow(t[field], (field === "discount" ? "− " : "") + cash(order[field]))).join("") +
      amountRow(t.total, totals.moneyComplete ? cash(totals.total) : "—", true);
  const terms = datum(t.incoterm, [order.incoterm, order.namedPlace].filter(Boolean).join(" · ")) + datum(t.lead, order.leadTime) +
    (packing ? "" : datum(t.payment, order.payment)) + datum(t.from, order.originPort) + datum(t.to, order.destination) + datum(t.mark, order.marks);
  const payment = bank ? datum(t.beneficiary, order.seller?.beneficiary) + datum(t.bank, order.seller?.bank) +
    datum(t.account, order.seller?.account) + datum("SWIFT / BIC", order.seller?.swift) : "";
  const no = order.number ? cfg[0] + "-" + order.number : t.draft;
  return `<!doctype html><html lang="${order.language === "zh" ? "zh" : "en"}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${esc(title)} ${esc(no)}</title><style>${stylesheet}</style></head><body><article>
<header><h1>${esc(title)}</h1><p class="meta">${datum(t.number, no)}${datum(t.date, order.date)}${type === "quote" ? datum(t.valid, order.validUntil) : ""}${datum(t.ref, order.reference)}</p></header>
<div class="grid">${parties(t.seller, order.seller)}${parties(t.buyer, order.buyer)}</div>
<table><thead><tr>${heading}</tr></thead><tbody>${rows}</tbody></table>
<div class="totals">${figures}</div>
${terms ? '<section class="terms"><h2>' + esc(t.terms) + "</h2><p>" + terms + "</p></section>" : ""}
${payment ? '<section class="terms"><h2>' + esc(t.bank) + "</h2><p>" + payment + "</p></section>" : ""}
${order.notes ? '<section class="terms"><h2>' + esc(t.notes) + '</h2><p class="notes">' + esc(order.notes) + "</p></section>" : ""}
</article></body></html>`;
}

module.exports = { renderDocument, esc };

