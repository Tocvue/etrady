"use strict";

const { inquiryFields, normalizeSources, trim, businessKey, findDuplicates } = require("./domain.cjs");

const labels = {
  company: "公司", contact: "联系人", email: "邮箱", phone: "电话", website: "官网",
  country: "国家 / 地区", address: "地址", registration: "登记号", product: "产品需求", model: "型号 / SKU",
  spec: "规格", quantity: "数量", leadTime: "交期", incoterm: "贸易术语", payment: "付款方式", destination: "交付地点",
};
const labelled = {
  company: /^(?:company(?:\s+name)?|organisation|organization|buyer|empresa|société|公司(?:名称)?|单位|买方|客户)\s*[:：]\s*(.+)$/i,
  contact: /^(?:contact(?:\s+person)?|attention|attn|name|contacto|联系人|姓名)\s*[:：]\s*(.+)$/i,
  country: /^(?:country(?:\s*\/\s*region)?|pays|país|国家(?:\/地区)?|地区)\s*[:：]\s*(.+)$/i,
  address: /^(?:address|direccion|adresse|地址)\s*[:：]\s*(.+)$/i,
  registration: /^(?:registration(?:\s+(?:number|no\.?))?|company\s+(?:no\.?|number)|VAT(?:\s+(?:ID|number))?|Tax ID|SIREN|登记号|注册号|税号|统一社会信用代码)\s*[:：]\s*(.+)$/i,
  product: /^(?:product(?:s|\s+name)?|item|goods|producto|produit|品名|所需产品|产品需求|商品|产品)\s*[:：]\s*(.+)$/i,
  model: /^(?:model(?:\s+(?:no\.?|number))?|sku|part(?:\s+number)?|型号|货号|料号)\s*[:：]\s*([^,，;；|]+)$/i,
  spec: /^(?:spec(?:ification)?s?|requirements?|规格(?:要求)?|技术要求)\s*[:：]\s*(.+)$/i,
  quantity: /^(?:qty\.?|quantity|数量|订购量)\s*[:：]\s*([\d,]+(?:\.\d+)?\s*(?:pcs?|pieces?|sets?|units?|cartons?|boxes|个|件|套|箱)?)(?:\b|$)/i,
  leadTime: /^(?:lead\s*time|delivery\s+(?:time|date)|shipping\s+date|entrega|交期|交货日期|发货日期)\s*[:：]\s*(.+)$/i,
  incoterm: /^(?:incoterms?(?:\s*2020)?|trade\s+term|贸易术语|贸易条款)\s*[:：]\s*(.+)$/i,
  payment: /^(?:payment(?:\s+terms?)?|付款(?:方式|条款)?|支付方式)\s*[:：]\s*(.+)$/i,
  destination: /^(?:ship\s+to|destination(?:\s+port)?|delivery\s+(?:address|location)|port\s+of\s+discharge|目的(?:地|港)|收货地址)\s*[:：]\s*(.+)$/i,
};
const email = /\b[A-Z0-9][A-Z0-9.!#$%&'*+/=?^_{|}~-]*@[A-Z0-9-]+(?:\.[A-Z0-9-]+)+\b/gi;
const web = /https?:\/\/[^\s<>"'，。；）\]]+/gi;
const term = /\b(EXW|FCA|CPT|CIP|DAP|DPU|DDP|FAS|FOB|CFR|CIF)\b(?:\s+([A-Z][\p{L}\p{N} .'-]{1,45}?)(?=[,.!?\n;]|$))?/giu;
const phone = /(?:\+|00)\d[\d() .-]{6,21}\d/g;
const units = /([\d,]+(?:\.\d+)?)\s*(pieces?|pcs?|sets?|units?|cartons?|boxes|个|件|套|箱)(?=$|[\s.,，。;；/)|\]])/ig;
const multQty = /(?:[x×*]\s*)([\d,]+(?:\.\d+)?)\s*(pieces?|pcs?|sets?|units?|cartons?|boxes|个|件|套|箱)?(?=$|[\s.,，。;；/)|\]])/i;
const phoneLabel = /(?:tel(?:ephone)?|phone|mobile|whatsapp|电话|手机)\s*[:：]?\s*([+\d][\d(). \-]{5,24}\d)/gi;
const quantityValue = token => Number(String(token ?? "").replaceAll(",", "").match(/\d+(?:\.\d+)?/)?.[0] ?? NaN);
const unitKey = unit => /^(?:p(?:c|cs|iece|ieces)|units?|个|件)$/i.test(unit || "") ? "pcs" : /^(?:sets?|套)$/i.test(unit || "") ? "set" : /^(?:cartons?|boxes|箱)$/i.test(unit || "") ? "carton" : (unit || "pcs");
const clean = value => trim(value, 450).replace(/[,，;；。!?]+$/g, "").trim();
const fold = value => String(value || "").normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

function locallyExtract(rawSources, products = [], customers = []) {
  const sources = normalizeSources(rawSources);
  const candidates = Object.fromEntries(inquiryFields.map(key => [key, []]));
  const items = [];
  const skuTerms = [...new Set(products.flatMap(p => [p.sku, p.code, p.model]).filter(Boolean))].sort((a, b) => b.length - a.length);
  const push = (field, raw, source, line, quote = line, method = "original") => {
    const value = clean(raw);
    const excerpt = trim(quote, 450);
    if (!value || !excerpt || candidates[field].some(entry => entry.sourceId === source.id && fold(entry.value) === fold(value))) return;
    if (candidates[field].length < 20) candidates[field].push({ field, value, sourceId: source.id, quote: excerpt, method: source.kind === "public" ? "public" : method });
  };

  for (const source of sources) {
    const lines = source.text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    let quotedThread = false;
    let pendingItem = null;

    for (const line of lines) {
      const publicInfo = source.kind === "public";
      if (!publicInfo && /^(?:[-_ ]*(?:Forwarded message|Original message)|On .+ wrote:|={4,}|-----\s*发件人)/i.test(line)) quotedThread = true;
      if (quotedThread || /^>/.test(line)) continue;
      const sender = source.kind === "mail" && /^from:/i.test(line);
      const otherHeader = source.kind === "mail" && /^(?:to|cc|bcc|reply-to|subject|date):/i.test(line);
      if (otherHeader) continue;
      if (sender) {
        for (const m of line.matchAll(email)) push("email", m[0], source, line);
        const name = line.match(/^from:\s*"?([^<@"\n]+?)"?\s*</i)?.[1];
        if (name) push("contact", name, source, line);
        continue;
      }
      for (const m of line.matchAll(email)) push("email", m[0], source, line);
      for (const m of line.matchAll(web)) {
        const value = m[0].replace(/[.),;:!?]+$/g, "");
        push("website", value, source, line);
      }
      for (const m of [...line.matchAll(phoneLabel), ...line.matchAll(phone)]) {
        const value = m[1] || m[0];
        const digits = value.replace(/\D/g, "");
        if (digits.length >= 7 && digits.length <= 15 && !/^\d{4}-\d{2}-\d{2}$/.test(value)) push("phone", value, source, line);
      }
      for (const [field, expression] of Object.entries(labelled)) {
        if (publicInfo && !["company", "contact", "country", "address", "registration"].includes(field)) continue;
        const m = line.match(expression);
        if (m) push(field, m[1], source, line);
      }
      const namedCompany = line.match(/(?:^|[,:]\s*|\b(?:from|at)\s+)([\p{L}\p{N}][\p{L}\p{N}& .'-]{1,64}\s(?:Ltd\.?|Limited|LLC|Inc\.?|GmbH|Pte\.?\s+Ltd\.?|S\.A\.|Corp\.?))(?=$|[,.!;\n])/iu);
      if (namedCompany) push("company", namedCompany[1], source, line);
      if (publicInfo) continue;

      const deadline = line.match(/(?:deliver(?:y)?|ship|arrive|交货|到货|发货)(?:\s+(?:by|before|within|on))?\s*(\d{4}-\d{2}-\d{2}|\d+\s*(?:business\s+|working\s+)?(?:days?|weeks?|months?|天|周|个月))/i);
      if (deadline) push("leadTime", deadline[1], source, line);
      for (const m of line.matchAll(term)) push("incoterm", m[1].toUpperCase() + (m[2] ? " " + m[2].trim() : ""), source, line);

      const modelLabel = line.match(labelled.model)?.[1];
      const matchingTerms = skuTerms.filter(token => new RegExp("(^|[^\\p{L}\\p{N}-])" + token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?=$|[^\\p{L}\\p{N}-])", "iu").test(line));
      const regexModels = [...line.matchAll(/\b(?=[A-Z0-9-]{3,24}\b)(?=[A-Z0-9-]*[0-9])(?:[A-Z]{1,12}-[A-Z0-9]{1,12}(?:-[A-Z0-9]+)*|[A-Z]{2,8}\d[A-Z0-9]{1,12})\b/g)]
        .map(m => m[0])
        .filter(token => !/^(?:20\d{2}|ISO\d+|CRI\d+|IP\d+|DC\d+|AC\d+|USB\d+)$/i.test(token));
      const namedModels = modelLabel ? [clean(modelLabel)] : matchingTerms.length ? matchingTerms : regexModels;
      for (const model of namedModels.slice(0, 5)) push("model", model, source, line);

      const allQuantities = [...line.matchAll(units)];
      for (const match of allQuantities) push("quantity", match[0], source, line);

      // Check pipe/tab/comma table row format: e.g. "ST-220 | 250 | Matte Finish" or "LED-410,120 pcs,4000K CRI90"
      const cells = line.includes("|") ? line.split("|").map(s => s.trim()) : (line.includes(",") && namedModels.length === 1 ? line.split(",").map(s => s.trim()) : []);

      if (namedModels.length === 1) {
        const currentModel = namedModels[0];
        let qtyNum = null;
        let unitStr = "pcs";
        let inlineSpec = "";

        if (allQuantities.length === 1) {
          qtyNum = quantityValue(allQuantities[0][1]);
          unitStr = unitKey(allQuantities[0][2]);
        } else {
          const mult = line.match(multQty);
          if (mult) {
            qtyNum = quantityValue(mult[1]);
            unitStr = unitKey(mult[2] || "pcs");
          } else if (cells.length >= 2) {
            const numCell = cells.find(c => /^\d+(?:,\d{3})*(?:\.\d+)?(?:\s*(?:pcs?|sets?|units?|个|件|套))?$/i.test(c));
            if (numCell) {
              qtyNum = quantityValue(numCell);
              unitStr = unitKey(numCell.match(/[a-z\u4e00-\u9fa5]+$/i)?.[0] || "pcs");
            }
          }
        }

        if (cells.length >= 3) {
          const specCells = cells.filter(c => c && !c.toLowerCase().includes(currentModel.toLowerCase()) && !/^\d+(?:,\d{3})*(?:\.\d+)?(?:\s*(?:pcs?|sets?|units?|个|件|套))?$/i.test(c));
          inlineSpec = specCells.join(", ");
        } else {
          const dashSpec = line.match(/(?:[-—–]|spec(?:ification)?\s*[:：])\s*([^|;\n]{3,120})$/i);
          if (dashSpec && !dashSpec[1].includes(currentModel)) inlineSpec = clean(dashSpec[1]);
        }

        if (qtyNum > 0) {
          items.push({ model: currentModel, quantity: qtyNum, unit: unitStr, spec: inlineSpec, sourceId: source.id, quote: line.slice(0, 450) });
          pendingItem = items[items.length - 1];
        } else {
          pendingItem = { model: currentModel, quantity: null, unit: "pcs", spec: inlineSpec, sourceId: source.id, quote: line.slice(0, 450) };
        }
      } else if (pendingItem && namedModels.length === 0) {
        // Multi-line block where Quantity or Specification follows Model on subsequent lines
        if (pendingItem.quantity === null && allQuantities.length === 1) {
          const numeric = quantityValue(allQuantities[0][1]);
          if (numeric > 0) {
            pendingItem.quantity = numeric;
            pendingItem.unit = unitKey(allQuantities[0][2]);
            if (!items.includes(pendingItem)) items.push(pendingItem);
          }
        }
        const specMatch = line.match(labelled.spec);
        if (specMatch && !pendingItem.spec) {
          pendingItem.spec = clean(specMatch[1]);
        }
      }
    }
  }

  const uniqueItems = [...new Map(
    items.filter(item => item.model && item.quantity > 0).map(item => [[businessKey(item.model), item.quantity, item.unit].join("|"), item])
  ).values()].slice(0, 60);

  return summarize(sources, candidates, uniqueItems, customers);
}

function summarize(sources, candidates, items, customers, modelReply = "") {
  const order = { original: 0, "model-quote": 1, public: 2, inference: 3 };
  const distinctItemModels = new Set(items.map(i => businessKey(i.model)).filter(Boolean));
  const modelOccurrences = new Map();
  for (const i of items) {
    const k = businessKey(i.model);
    if (k) modelOccurrences.set(k, (modelOccurrences.get(k) || 0) + 1);
  }
  const hasSameModelConflict = [...modelOccurrences.values()].some(count => count > 1);
  const isMultiProductOrder = distinctItemModels.size > 1;

  const groups = Object.fromEntries(inquiryFields.map(key => {
    const seen = new Set();
    const options = (candidates[key] || []).slice().sort((a, b) => order[a.method] - order[b.method]).filter(entry => {
      const token = fold(entry.value);
      if (seen.has(token)) return false;
      seen.add(token);
      return true;
    });
    const grounded = options.filter(entry => entry.method !== "inference");
    if (isMultiProductOrder && (key === "model" || (key === "quantity" && !hasSameModelConflict))) {
      const joined = key === "model"
        ? [...new Set(items.map(i => i.model))].join(", ")
        : items.map(i => `${i.quantity} ${i.unit}`).join(", ");
      return [key, { options, status: "found", proposed: joined }];
    }
    return [key, {
      options,
      status: options.length === 0 ? "missing" : grounded.length > 1 ? "conflict" : grounded.length ? "found" : "inferred",
      proposed: grounded.length === 1 ? grounded[0].value : "",
    }];
  }));

  const fields = Object.fromEntries(Object.entries(groups).map(([key, item]) => [key, item.proposed]));
  const checks = ["company", "email", "product", "quantity", "destination", "leadTime", "incoterm"].filter(key => !fields[key]);
  if (fields.model && !fields.product && checks.includes("product")) checks.splice(checks.indexOf("product"), 1);
  if (items.length && !fields.quantity && !groups.quantity.options.length && checks.includes("quantity")) checks.splice(checks.indexOf("quantity"), 1);
  const questions = checks.map(key => {
    const state = groups[key].status;
    return state === "conflict" ? "请核实" + labels[key] + "的不同记录。" : "请确认" + labels[key] + "。";
  });
  const singleQty = quantityValue(fields.quantity);
  const proposedItems = items.length ? items : fields.model || fields.product ? [{
    model: fields.model || fields.product,
    spec: fields.spec,
    quantity: singleQty > 0 ? singleQty : null,
    unit: unitKey(fields.quantity.match(/[\p{L}]+$/u)?.[0] || "pcs"),
  }] : [];
  const customer = fields.contact ? " " + fields.contact : "";
  const englishChecks = {
    company: "company name", email: "business email", product: "product or model",
    quantity: "required quantity", destination: "delivery destination",
    leadTime: "requested delivery date", incoterm: "preferred Incoterm",
  };
  const defaultReply = "Hello" + customer + ",\n\nThank you for your inquiry." +
    (checks.length ? " Could you please confirm the " + checks.map(key => englishChecks[key]).join(", ") + "?" : "") +
    " We will review the details and prepare our quotation for you.\n\nBest regards";
  return {
    sources,
    groups,
    fields,
    items: proposedItems,
    questions,
    duplicates: findDuplicates(fields, customers),
    reply: modelReply || defaultReply,
  };
}

function mergeModel(base, result, customers) {
  if (!result || !Array.isArray(result.fields)) throw new Error("模型未返回可验证的询盘结构。");
  const candidates = Object.fromEntries(inquiryFields.map(key => [key, base.groups[key].options.slice()]));
  for (const row of result.fields.slice(0, 150)) {
    if (!inquiryFields.includes(row?.field)) continue;
    const source = base.sources.find(item => item.id === row.sourceId);
    const quote = trim(row.quote, 450);
    const value = clean(row.value);
    if (!source || !quote || !value || !source.text.includes(quote)) continue;
    const matched = fold(quote).includes(fold(value));
    const method = matched ? source.kind === "public" ? "public" : "model-quote" : "inference";
    candidates[row.field].push({ field: row.field, sourceId: source.id, value, quote, method });
  }
  const items = base.items.filter(row => row.sourceId);
  if (Array.isArray(result.items)) {
    for (const item of result.items.slice(0, 60)) {
      const source = base.sources.find(row => row.id === item?.sourceId);
      const quote = trim(item?.quote, 450);
      const model = clean(item?.model);
      const numeric = quantityValue(item?.quantity);
      if (!source || source.kind === "public" || !quote || !model || !(numeric > 0) || !source.text.includes(quote)) continue;
      if (!fold(quote).includes(fold(model)) || !quote.replaceAll(",", "").includes(String(numeric))) continue;
      const unit = unitKey(clean(item?.unit) || "pcs");
      const key = [businessKey(model), numeric, unit].join("|");
      if (!items.some(existing => [businessKey(existing.model), existing.quantity, existing.unit].join("|") === key)) {
        items.push({ model, spec: clean(item?.spec), quantity: numeric, unit, sourceId: source.id, quote });
      }
    }
  }
  return summarize(base.sources, candidates, items, customers, trim(result.reply, 5000));
}

module.exports = { labels, locallyExtract, mergeModel };
