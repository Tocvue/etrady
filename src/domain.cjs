"use strict";

const { randomUUID } = require("node:crypto");

const documentTypes = {
  quote: ["Q", "Quotation", "报价单"],
  pi: ["PI", "Proforma Invoice", "形式发票"],
  ci: ["CI", "Commercial Invoice", "商业发票"],
  invoice: ["INV", "Invoice", "发票"],
  packing: ["PL", "Packing List", "装箱单"],
};
const contactFields = ["company", "contact", "email", "phone", "website", "country", "address", "registration", "notes"];
const sellerFields = [...contactFields, "beneficiary", "bank", "account", "swift"];
const productFields = ["sku", "model", "name", "spec", "unit", "hs", "origin"];
const productNumbers = ["price", "unitsPerCarton", "netKg", "grossKg", "lengthCm", "widthCm", "heightCm"];
const inquiryFields = [...contactFields.filter(field => field !== "notes"), "product", "model", "spec", "quantity", "leadTime", "incoterm", "payment", "destination"];
const trim = (value, max = 500) => typeof value === "string" ? value.trim().slice(0, max) : "";
const pickText = (input, fields) => Object.fromEntries(fields.map(field => [field, trim(input?.[field], field === "notes" ? 4000 : 500)]));
const numberOrNull = value => {
  if (value === "" || value == null || !["string", "number"].includes(typeof value)) return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 && number <= 1e12 ? number : null;
};
const localDate = (d = new Date()) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, "0")).join("-");
const validDate = value => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T00:00:00Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(value);
};
const emailPattern = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

function contact(input) {
  const result = pickText(input, contactFields);
  if (!result.company) throw new Error("请填写公司名称。");
  if (result.email && !emailPattern.test(result.email)) throw new Error("邮箱格式无效。");
  if (result.website) {
    let url;
    try { url = new URL(result.website); } catch { throw new Error("网站请填完整的 https:// 或 http:// 地址。"); }
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) throw new Error("网站地址无效。");
  }
  return result;
}

function product(input, { line = false } = {}) {
  const result = pickText(input, productFields);
  if (!result.sku && !result.model && !result.name && !line) throw new Error("请填写 SKU、型号或品名。");
  result.unit ||= "pcs";
  for (const field of productNumbers) {
    const value = input?.[field];
    result[field] = numberOrNull(value);
    if (value != null && value !== "" && result[field] === null) throw new Error("产品价格、重量和尺寸须为有效的非负数字。");
  }
  if (result.unitsPerCarton !== null && (!Number.isInteger(result.unitsPerCarton) || result.unitsPerCarton === 0)) {
    throw new Error("每箱件数须为正整数。");
  }
  if (result.netKg !== null && result.grossKg !== null && result.grossKg < result.netKg) throw new Error("单件毛重须大于或等于净重。");
  return result;
}

function normalizeDoc(input) {
  const result = pickText(input, ["customerId", "date", "validUntil", "currency", "language", "incoterm", "namedPlace", "leadTime", "payment", "reference", "originPort", "destination", "marks", "notes"]);
  if (!validDate(result.date)) throw new Error("请填写有效的制单日期。");
  if (result.validUntil && !validDate(result.validUntil)) throw new Error("请填写有效的报价期限。");
  result.currency = result.currency.toUpperCase();
  if (!/^[A-Z]{3}$/.test(result.currency)) throw new Error("币种请填写三位代码，如 USD。");
  result.language = result.language === "zh" ? "zh" : "en";
  result.inquiryId = trim(input?.inquiryId, 100);
  for (const field of ["discount", "freight", "insurance", "other"]) {
    result[field] = numberOrNull(input?.[field]);
    if (input?.[field] != null && input[field] !== "" && result[field] === null) throw new Error("金额须为有效的非负数字。");
  }
  if (!Array.isArray(input.lines) || input.lines.length > 200) throw new Error("每张单据最多支持 200 行商品。");
  result.lines = input.lines.map(item => ({
    ...product(item, { line: true }),
    quantity: numberOrNull(item.quantity),
    cartons: numberOrNull(item.cartons),
    productId: trim(item.productId, 100),
  }));
  return result;
}

// The Etrady order calculator supplies one set of figures to all document types.
function calculate(order) {
  const digits = new Intl.NumberFormat("en", { style: "currency", currency: order.currency || "USD" }).resolvedOptions().maximumFractionDigits;
  const scale = 10 ** digits;
  const minor = n => Math.round((n + Number.EPSILON * Math.max(1, Math.abs(n))) * scale);
  const lines = order.lines.map(item => {
    const qty = item.quantity;
    const cartons = item.cartons ?? (qty !== null && item.unitsPerCarton ? Math.ceil(qty / item.unitsPerCarton) : null);
    const net = qty !== null && item.netKg !== null ? qty * item.netKg : null;
    const gross = qty !== null && item.grossKg !== null ? qty * item.grossKg : null;
    const cbm = cartons !== null && item.lengthCm > 0 && item.widthCm > 0 && item.heightCm > 0
      ? cartons * item.lengthCm * item.widthCm * item.heightCm / 1e6 : null;
    const lineMinor = qty !== null && item.price !== null ? minor(qty * item.price) : null;
    return { ...item, cartons, net, gross, cbm, lineMinor, total: lineMinor === null ? null : lineMinor / scale };
  });
  const subtotalMinor = lines.reduce((sum, row) => sum + (row.lineMinor ?? 0), 0);
  const totalMinor = subtotalMinor - minor(order.discount || 0) + minor(order.freight || 0) + minor(order.insurance || 0) + minor(order.other || 0);
  const sum = key => lines.length && lines.every(line => line[key] != null) ? lines.reduce((acc, line) => acc + line[key], 0) : null;
  return {
    lines, digits, subtotal: subtotalMinor / scale, total: totalMinor / scale,
    moneyComplete: lines.length > 0 && lines.every(line => line.lineMinor !== null),
    cartons: sum("cartons"), net: sum("net"), gross: sum("gross"), cbm: sum("cbm"),
  };
}

function exportIssues(order, type) {
  if (!documentTypes[type]) throw new Error("单据类型无效。");
  const errors = [];
  if (!order.seller?.company) errors.push("先在设置中填写卖方公司信息。");
  if (!order.buyer?.company) errors.push("请选择买方客户。");
  if (!order.lines.length) errors.push("至少填写一行商品。");
  const totals = calculate(order);
  for (const [i, row] of totals.lines.entries()) {
    const prefix = "第 " + (i + 1) + " 行";
    if (!row.sku && !row.model && !row.name) errors.push(prefix + "缺少商品名称或型号。");
    if (!(row.quantity > 0)) errors.push(prefix + "缺少有效数量。");
    if (type === "packing") {
      if (!Number.isInteger(row.cartons) || row.cartons < 1) errors.push(prefix + "缺少有效箱数。");
    } else if (row.price === null) {
      errors.push(prefix + "缺少单价。");
    }
  }
  if (type !== "packing" && (!Number.isFinite(totals.total) || totals.total < 0 || totals.lines.some(row => row.lineMinor !== null && !Number.isSafeInteger(row.lineMinor)))) {
    errors.push("请检查单价与数量范围，以及折扣是否超过应收金额。");
  }
  return errors;
}

const emailKey = value => trim(value).toLowerCase();
const phoneKey = value => (trim(value).match(/^\D*(\+|00)/) ? "+" : "") + trim(value).replace(/\D/g, "").replace(/^00(?=\d)/, "");
const businessKey = value => trim(value).normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const webKey = value => {
  try { return new URL(value).hostname.toLowerCase().replace(/^www\./, ""); } catch { return ""; }
};

function findDuplicates(fields, customers) {
  const candidate = contactFields.map(field => [field, fields[field] || ""]);
  const checks = { email: emailKey, phone: phoneKey, company: businessKey, website: webKey, registration: businessKey };
  return customers.map(existing => {
    const reasons = candidate.filter(([field, value]) => {
      const normalize = checks[field];
      const key = normalize?.(value);
      return key && (field !== "phone" || key.length >= 7) && key === normalize(existing[field]);
    }).map(([field]) => field);
    return { id: existing.id, company: existing.company, reasons };
  }).filter(match => match.reasons.length).sort((a, b) => b.reasons.length - a.reasons.length).slice(0, 8);
}

function catalogueMatches(model, products) {
  const needle = businessKey(model);
  return needle ? products.filter(p => [p.sku, p.model].some(x => businessKey(x) === needle)) : [];
}

function safeSource(input, index = 0) {
  if (!input || typeof input !== "object") throw new Error("来源无效。");
  const kind = ["text", "mail", "attachment", "whatsapp", "public"].includes(input.kind) ? input.kind : "text";
  return {
    id: "S" + (index + 1), kind,
    label: trim(input.label, 140) || "文本 " + (index + 1),
    text: trim(input.text, 50_000), url: kind === "public" ? trim(input.url, 1600) : "",
    parent: trim(input.parent, 140),
  };
}

function normalizeSources(sources) {
  if (!Array.isArray(sources) || sources.length > 30) throw new Error("一次最多使用 30 个来源。");
  const normalized = sources.map(safeSource).filter(source => source.text);
  if (normalized.reduce((size, source) => size + source.text.length, 0) > 180_000) throw new Error("来源文本总量超过 18 万字符，请分批处理。");
  return normalized;
}

function normalizeInquiry(input) {
  const fields = pickText(input.fields, inquiryFields);
  const rows = Array.isArray(input.items) ? input.items.slice(0, 60).map(row => ({
    model: trim(row?.model), spec: trim(row?.spec), quantity: numberOrNull(row?.quantity), unit: trim(row?.unit, 30) || "pcs",
  })).filter(row => row.model || row.spec || row.quantity !== null) : [];
  const sources = normalizeSources(input.sources);
  const allowedSources = new Map(sources.map(source => [source.id, source]));
  const evidence = Array.isArray(input.evidence) ? input.evidence.slice(0, 160).flatMap(entry => {
    if (!inquiryFields.includes(entry?.field)) return [];
    const source = allowedSources.get(entry.sourceId);
    const quote = trim(entry.quote, 450);
    if (!source || !quote || !source.text.normalize("NFKC").includes(quote.normalize("NFKC"))) return [];
    const value = trim(entry.value);
    return value ? [{ field: entry.field, sourceId: source.id, quote, value, edited: fields[entry.field] !== value }] : [];
  }) : [];
  return { fields, items: rows, sources, evidence, reply: trim(input.reply, 6000) };
}

module.exports = { documentTypes, contactFields, sellerFields, productFields, productNumbers, inquiryFields, trim, pickText, localDate,
  numberOrNull, contact, product, calculate, normalizeDoc, exportIssues, findDuplicates, catalogueMatches, normalizeSources,
  normalizeInquiry, id: () => randomUUID(), businessKey };

