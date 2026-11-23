"use strict";

const { inquiryFields, normalizeSources, trim, businessKey, findDuplicates } = require("./domain.cjs");

const labels = {
  company: "公司", contact: "联系人", email: "邮箱", phone: "电话", website: "官网",
  country: "国家 / 地区", address: "地址", registration: "登记号", product: "产品需求", model: "型号 / SKU",
  spec: "规格", quantity: "数量", leadTime: "交期", incoterm: "贸易术语", payment: "付款方式", destination: "交付地点",
  targetPrice: "目标价",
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
  targetPrice: /^(?:target\s*price|budget\s*price|目标价(?:格)?|期望单价)\s*[:：]\s*(.+)$/i,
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
const MODEL_REGEX = /\b(?=[A-Z0-9-]{3,24}\b)(?=[A-Z0-9-]*[0-9])(?:[A-Z]{1,12}-[A-Z0-9]{1,12}(?:-[A-Z0-9]+)*|[A-Z]{2,8}\d[A-Z0-9]{1,12})\b/g;
const IGNORED_MODEL_TOKENS = /^(?:20\d{2}|ISO\d+|CRI\d+|IP\d+|DC\d+|AC\d+|USB\d+)$/i;

const quantityValue = token => Number(String(token ?? "").replaceAll(",", "").match(/\d+(?:\.\d+)?/)?.[0] ?? NaN);
const unitKey = unit => /^(?:p(?:c|cs|iece|ieces)|units?|个|件)$/i.test(unit || "") ? "pcs" : /^(?:sets?|套)$/i.test(unit || "") ? "set" : /^(?:cartons?|boxes|箱)$/i.test(unit || "") ? "carton" : (unit || "pcs");
const clean = value => trim(value, 450).replace(/[,，;；。!?]+$/g, "").trim();
const fold = value => String(value || "").normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

function extractModelsFromText(text, skuTerms) {
  const matchingTerms = skuTerms.filter(token =>
    new RegExp("(^|[^\\p{L}\\p{N}-])" + token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?=$|[^\\p{L}\\p{N}-])", "iu").test(text)
  );
  const regexModels = [...text.matchAll(MODEL_REGEX)]
    .map(m => m[0])
    .filter(token => !IGNORED_MODEL_TOKENS.test(token));
  // Preserve order of appearance in text, prioritizing exact catalog matches if overlapping
  const combined = [...new Set([...matchingTerms, ...regexModels])];
  combined.sort((a, b) => text.toLowerCase().indexOf(a.toLowerCase()) - text.toLowerCase().indexOf(b.toLowerCase()));
  return combined;
}

/**
 * Extract unambiguous inline (model, quantity) pairs from a single line such as:
 *   "Please quote AB-12 x 100 pcs, CD-34 x 200 pcs."
 *   "Need 100 pcs AB-12 and 200 sets CD-34"
 *   "AB-12 (100 pcs), CD-34 (200 pcs)"
 */
function extractInlinePairs(line, skuTerms) {
  const pairs = [];
  const usedSpans = [];
  const overlaps = (start, end) => usedSpans.some(([s, e]) => start < e && end > s);

  const modelTokenSource = [
    ...skuTerms.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    "(?=[A-Z0-9-]{3,24}\\b)(?=[A-Z0-9-]*[0-9])(?:[A-Z]{1,12}-[A-Z0-9]{1,12}(?:-[A-Z0-9]+)*|[A-Z]{2,8}\\d[A-Z0-9]{1,12})",
  ].join("|");

  // Pattern A: MODEL x QTY [UNIT]  OR  MODEL (QTY UNIT)
  const patA = new RegExp(
    `(${modelTokenSource})\\s*(?:[x×*]\\s*([\\d,]+(?:\\.\\d+)?)\\s*(pieces?|pcs?|sets?|units?|cartons?|boxes|个|件|套|箱)?|\\(\\s*([\\d,]+(?:\\.\\d+)?)\\s*(pieces?|pcs?|sets?|units?|cartons?|boxes|个|件|套|箱)\\s*\\))`,
    "gi"
  );
  for (const m of line.matchAll(patA)) {
    const model = clean(m[1]);
    if (!model || IGNORED_MODEL_TOKENS.test(model)) continue;
    const rawQty = m[2] || m[4];
    const rawUnit = m[3] || m[5] || "pcs";
    const qtyNum = quantityValue(rawQty);
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (qtyNum > 0 && !overlaps(start, end)) {
      usedSpans.push([start, end]);
      const segQuote = trim(m[0], 450);
      pairs.push({
        model,
        quantity: qtyNum,
        unit: unitKey(rawUnit),
        spec: "",
        modelQuote: segQuote,
        quantityQuote: segQuote,
        specQuote: "",
        quote: segQuote,
      });
    }
  }

  // Pattern B: QTY UNIT [of] MODEL
  const patB = new RegExp(
    `([\\d,]+(?:\\.\\d+)?)\\s*(pieces?|pcs?|sets?|units?|cartons?|boxes|个|件|套|箱)\\s+(?:of\\s+)?(${modelTokenSource})(?=$|[\\s.,，。;；/)\\]])`,
    "gi"
  );
  for (const m of line.matchAll(patB)) {
    const model = clean(m[3]);
    if (!model || IGNORED_MODEL_TOKENS.test(model)) continue;
    const qtyNum = quantityValue(m[1]);
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (qtyNum > 0 && !overlaps(start, end)) {
      usedSpans.push([start, end]);
      const segQuote = trim(m[0], 450);
      pairs.push({
        model,
        quantity: qtyNum,
        unit: unitKey(m[2]),
        spec: "",
        modelQuote: segQuote,
        quantityQuote: segQuote,
        specQuote: "",
        quote: segQuote,
      });
    }
  }

  return pairs;
}

function locallyExtract(rawSources, products = [], customers = []) {
  const sources = normalizeSources(rawSources);
  const allFields = [...new Set([...inquiryFields, "targetPrice"])];
  const candidates = Object.fromEntries(allFields.map(key => [key, []]));
  const items = [];
  const manualReview = [];
  const skuTerms = [...new Set(products.flatMap(p => [p.sku, p.code, p.model]).filter(Boolean))].sort((a, b) => b.length - a.length);

  const push = (field, raw, source, line, quote = line, method = "original") => {
    if (!candidates[field]) return;
    const value = clean(raw);
    const excerpt = trim(quote, 450);
    if (!value || !excerpt) return;
    // Allow keeping same value from different sources, deduplicate exact (sourceId, value)
    if (candidates[field].some(entry => entry.sourceId === source.id && fold(entry.value) === fold(value))) return;
    if (candidates[field].length < 30) {
      candidates[field].push({
        field,
        value,
        sourceId: source.id,
        quote: excerpt,
        method: source.kind === "public" ? "public" : method,
      });
    }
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

      // 1. Try unambiguous multi-product inline pair extraction first (e.g. "Please quote AB-12 x 100 pcs, CD-34 x 200 pcs.")
      const inlinePairs = extractInlinePairs(line, skuTerms);
      if (inlinePairs.length >= 2) {
        for (const pair of inlinePairs) {
          push("model", pair.model, source, line, pair.modelQuote);
          push("quantity", `${pair.quantity} ${pair.unit}`, source, line, pair.quantityQuote);
          items.push({
            ...pair,
            sourceId: source.id,
          });
        }
        pendingItem = null;
        continue;
      }

      const modelLabel = line.match(labelled.model)?.[1];
      const extractedModels = extractModelsFromText(line, skuTerms);
      const namedModels = modelLabel ? [clean(modelLabel)] : extractedModels;
      for (const model of namedModels.slice(0, 8)) push("model", model, source, line);

      const allQuantities = [...line.matchAll(units)];
      for (const match of allQuantities) push("quantity", match[0], source, line);

      // Multiple models on one line that could NOT be paired unambiguously
      if (namedModels.length >= 2) {
        if (inlinePairs.length === 1) {
          const p = inlinePairs[0];
          items.push({ ...p, sourceId: source.id });
        }
        manualReview.push({
          sourceId: source.id,
          reason: "单行包含多个型号，系统未擅自配对数量，请人工核对后再报价。",
          quote: line.slice(0, 450),
          models: namedModels,
        });
        pendingItem = null;
        continue;
      }

      // Single model on this line (table row, bullet, or "Model: ZX-500")
      const cells = line.includes("|")
        ? line.split("|").map(s => s.trim())
        : (line.includes(",") && namedModels.length === 1 ? line.split(",").map(s => s.trim()) : []);

      if (namedModels.length === 1) {
        const currentModel = namedModels[0];
        let qtyNum = null;
        let unitStr = "pcs";
        let inlineSpec = "";
        let specQuote = "";

        if (inlinePairs.length === 1) {
          qtyNum = inlinePairs[0].quantity;
          unitStr = inlinePairs[0].unit;
        } else if (allQuantities.length === 1) {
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
          const specCells = cells.filter(c =>
            c &&
            !c.toLowerCase().includes(currentModel.toLowerCase()) &&
            !/^\d+(?:,\d{3})*(?:\.\d+)?(?:\s*(?:pcs?|sets?|units?|个|件|套))?$/i.test(c)
          );
          inlineSpec = specCells.join(", ");
          if (inlineSpec) specQuote = line.slice(0, 450);
        } else if (!modelLabel) {
          // IMPORTANT: Require spaces around dash (` - `) or explicit `spec:` so hyphens inside SKUs like `ZX-500` NEVER match as specification!
          const dashSpec = line.match(/(?:\s+[-—–]\s+|(?:^|[,;\s])spec(?:ification)?\s*[:：]\s*)([^|;\n]{2,140})$/i);
          if (dashSpec && !dashSpec[1].includes(currentModel)) {
            inlineSpec = clean(dashSpec[1]);
            specQuote = line.slice(0, 450);
          }
        }

        if (qtyNum > 0) {
          const lineQuote = line.slice(0, 450);
          items.push({
            model: currentModel,
            quantity: qtyNum,
            unit: unitStr,
            spec: inlineSpec,
            sourceId: source.id,
            modelQuote: lineQuote,
            quantityQuote: lineQuote,
            specQuote,
            quote: lineQuote,
          });
          pendingItem = items[items.length - 1];
        } else {
          // Multi-line block started with "Model: ZX-500" — keep exact modelQuote and await Quantity/Spec lines
          pendingItem = {
            model: currentModel,
            quantity: null,
            unit: "pcs",
            spec: inlineSpec,
            sourceId: source.id,
            modelQuote: line.slice(0, 450),
            quantityQuote: "",
            specQuote,
            quote: line.slice(0, 450),
          };
        }
      } else if (pendingItem && namedModels.length === 0) {
        // Multi-line block where Quantity or Specification follows Model on subsequent lines
        const qtyLabelMatch = line.match(labelled.quantity);
        if (pendingItem.quantity === null && (allQuantities.length === 1 || qtyLabelMatch)) {
          const numeric = allQuantities.length === 1
            ? quantityValue(allQuantities[0][1])
            : quantityValue(qtyLabelMatch[1]);
          const u = allQuantities.length === 1
            ? unitKey(allQuantities[0][2])
            : unitKey(qtyLabelMatch[1].match(/[a-z\u4e00-\u9fa5]+$/i)?.[0] || "pcs");
          if (numeric > 0) {
            pendingItem.quantity = numeric;
            pendingItem.unit = u;
            pendingItem.quantityQuote = line.slice(0, 450);
            pendingItem.quote = pendingItem.modelQuote && pendingItem.modelQuote !== pendingItem.quantityQuote
              ? `${pendingItem.modelQuote}\n${pendingItem.quantityQuote}`
              : pendingItem.quantityQuote;
            if (!items.includes(pendingItem)) items.push(pendingItem);
          }
        }
        const specMatch = line.match(labelled.spec);
        if (specMatch && !pendingItem.spec) {
          pendingItem.spec = clean(specMatch[1]);
          pendingItem.specQuote = line.slice(0, 450);
        }
      }
    }
  }

  return summarize(sources, candidates, items, customers, "", manualReview);
}

/**
 * Reconcile extracted line items:
 * - Same (model, spec, quantity, unit): deduplicate exact repeats.
 * - Same (model) with DISTINCT non-empty specifications (e.g. ZX-500 EU plug vs ZX-500 US plug): preserve BOTH legitimate rows.
 * - Same (model) with SAME/empty spec but DIFFERENT quantities (e.g. ZX-500 120 pcs vs 500 pcs):
 *   DO NOT auto-pick one or silently drop the other! Emit a conflict item (`quantity: null`, `conflict: true`, `quantityOptions: [...]`)
 *   requiring explicit user selection or intentional split!
 */
function reconcileItems(rawItems) {
  const valid = (Array.isArray(rawItems) ? rawItems : []).filter(it => it && it.model && it.quantity > 0);
  // Deduplicate exact (model, spec, quantity, unit, sourceId)
  const exactMap = new Map();
  for (const it of valid) {
    const exactKey = [businessKey(it.model), fold(it.spec), it.quantity, it.unit, it.sourceId || ""].join("|");
    if (!exactMap.has(exactKey)) exactMap.set(exactKey, it);
  }
  const deduped = [...exactMap.values()];

  // Group by model first so that ("TV-210", "AU plug", 300) + ("TV-210", "", 500) is detected as a genuine quantity conflict,
  // while ("ZX-500", "EU plug", 120) + ("ZX-500", "US plug", 500) (distinct non-empty specs) is preserved as legitimate multi-row!
  const byModel = new Map();
  for (const it of deduped) {
    const mKey = businessKey(it.model);
    if (!byModel.has(mKey)) byModel.set(mKey, []);
    byModel.get(mKey).push(it);
  }

  const resolvedItems = [];
  const itemConflicts = [];

  for (const group of byModel.values()) {
    const distinctQtys = [...new Map(group.map(g => [`${g.quantity}|${g.unit}`, g])).values()];
    if (distinctQtys.length === 1) {
      // Same quantity across all occurrences — pick the one with the richest spec
      const richest = group.slice().sort((a, b) => (b.spec || "").length - (a.spec || "").length)[0];
      resolvedItems.push(richest);
      continue;
    }

    // Multiple quantities for the same SKU: check if EVERY row has a distinct NON-EMPTY specification (legitimate variants)
    const allHaveNonEmptySpec = group.every(g => fold(g.spec).length > 0);
    const distinctSpecs = new Set(group.map(g => fold(g.spec)));
    if (allHaveNonEmptySpec && distinctSpecs.size === group.length) {
      resolvedItems.push(...group);
      continue;
    }

    // Genuine quantity conflict for the same SKU
    const richest = group.slice().sort((a, b) => (b.spec || "").length - (a.spec || "").length)[0];
    const conflictItem = {
      model: richest.model,
      spec: richest.spec || "",
      quantity: null, // Explicitly unresolved until user picks or splits
      unit: richest.unit || "pcs",
      conflict: true,
      conflictType: "quantity",
      sourceId: richest.sourceId || "",
      modelQuote: richest.modelQuote || richest.quote || "",
      quantityQuote: "",
      specQuote: richest.specQuote || "",
      quote: distinctQtys.map(d => d.quote).filter(Boolean).join(" / "),
      quantityOptions: distinctQtys.map(d => ({
        quantity: d.quantity,
        unit: d.unit || "pcs",
        spec: d.spec || "",
        sourceId: d.sourceId || "",
        modelQuote: d.modelQuote || d.quote || "",
        quantityQuote: d.quantityQuote || d.quote || "",
        specQuote: d.specQuote || "",
        quote: d.quote || "",
      })),
    };
    resolvedItems.push(conflictItem);
    itemConflicts.push(conflictItem);
  }

  return { items: resolvedItems.slice(0, 60), itemConflicts };
}

function summarize(sources, candidates, rawItems, customers, modelReply = "", manualReview = []) {
  const order = { original: 0, "model-quote": 1, public: 2, inference: 3 };
  const { items, itemConflicts } = reconcileItems(rawItems);
  const hasItemConflict = itemConflicts.length > 0;
  const isMultiRowNonConflicting = items.length > 1 && !hasItemConflict && manualReview.length === 0;
  const allFields = [...new Set([...inquiryFields, "targetPrice"])];

  const groups = Object.fromEntries(allFields.map(key => {
    const seen = new Set();
    const options = (candidates[key] || []).slice().sort((a, b) => order[a.method] - order[b.method]).filter(entry => {
      const token = fold(entry.value);
      if (seen.has(token)) return false;
      seen.add(token);
      return true;
    });
    const grounded = options.filter(entry => entry.method !== "inference");

    // Multi-product or multi-spec non-conflicting order: summarize distinct models/quantities without false conflict
    if (isMultiRowNonConflicting && (key === "model" || key === "quantity")) {
      const joined = key === "model"
        ? [...new Set(items.map(i => i.model))].join(", ")
        : items.map(i => `${i.quantity} ${i.unit}`).join(", ");
      return [key, { options, status: "found", proposed: joined }];
    }

    // Genuine quantity conflict on same model/spec: keep status="conflict" and proposed=""
    if (key === "quantity" && hasItemConflict) {
      return [key, { options, status: "conflict", proposed: "" }];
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
  if (items.length && !hasItemConflict && !fields.quantity && !groups.quantity.options.length && checks.includes("quantity")) {
    checks.splice(checks.indexOf("quantity"), 1);
  }

  const questions = checks.map(key => {
    const state = groups[key].status;
    return state === "conflict" ? "请核实" + labels[key] + "的不同记录。" : "请确认" + labels[key] + "。";
  });

  for (const ci of itemConflicts) {
    const optsText = ci.quantityOptions.map(o => `${o.quantity} ${o.unit}`).join(" / ");
    questions.unshift(`请核实型号 ${ci.model} 的冲突数量（${optsText}），选择采用项或明确拆分为多行。`);
  }
  for (const mr of manualReview) {
    questions.unshift(`${mr.reason} 原文：“${mr.quote}”`);
  }

  const singleQty = quantityValue(fields.quantity);
  const proposedItems = items.length
    ? items
    : (!manualReview.length && (fields.model || fields.product))
      ? [{
          model: fields.model || fields.product,
          spec: fields.spec || "",
          quantity: singleQty > 0 ? singleQty : null,
          unit: unitKey((fields.quantity || "").match(/[\p{L}]+$/u)?.[0] || "pcs"),
          sourceId: groups.model?.options?.[0]?.sourceId || groups.product?.options?.[0]?.sourceId || "",
          modelQuote: groups.model?.options?.[0]?.quote || groups.product?.options?.[0]?.quote || "",
          quantityQuote: groups.quantity?.options?.[0]?.quote || "",
          specQuote: groups.spec?.options?.[0]?.quote || "",
          quote: [groups.model?.options?.[0]?.quote, groups.quantity?.options?.[0]?.quote].filter(Boolean).join("\n"),
        }]
      : [];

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
    itemConflicts,
    manualReview,
    questions,
    duplicates: findDuplicates(fields, customers),
    reply: modelReply || defaultReply,
  };
}

function mergeModel(base, result, customers) {
  if (!result || !Array.isArray(result.fields)) throw new Error("模型未返回可验证的询盘结构。");
  const allFields = [...new Set([...inquiryFields, "targetPrice"])];
  const candidates = Object.fromEntries(allFields.map(key => [key, (base.groups[key]?.options || []).slice()]));

  for (const row of result.fields.slice(0, 150)) {
    if (!allFields.includes(row?.field)) continue;
    const source = base.sources.find(item => item.id === row.sourceId);
    const quote = trim(row.quote, 450);
    const value = clean(row.value);
    if (!source || !quote || !value || !source.text.includes(quote)) continue;
    const matched = fold(quote).includes(fold(value));
    const method = matched ? (source.kind === "public" ? "public" : "model-quote") : "inference";
    candidates[row.field].push({ field: row.field, sourceId: source.id, value, quote, method });
  }

  // Reconstruct raw non-conflict + conflict items from base
  const items = [];
  for (const row of base.items || []) {
    if (row.conflict && Array.isArray(row.quantityOptions)) {
      for (const opt of row.quantityOptions) {
        items.push({
          model: row.model,
          spec: row.spec || "",
          quantity: opt.quantity,
          unit: opt.unit || "pcs",
          sourceId: opt.sourceId || row.sourceId || "",
          modelQuote: opt.modelQuote || row.modelQuote || "",
          quantityQuote: opt.quantityQuote || "",
          specQuote: opt.specQuote || row.specQuote || "",
          quote: opt.quote || "",
        });
      }
    } else if (row.sourceId && row.quantity > 0) {
      items.push(row);
    }
  }

  if (Array.isArray(result.items)) {
    for (const item of result.items.slice(0, 60)) {
      const source = base.sources.find(row => row.id === item?.sourceId);
      const quote = trim(item?.quote, 450);
      const model = clean(item?.model);
      const numeric = quantityValue(item?.quantity);
      if (!source || source.kind === "public" || !quote || !model || !(numeric > 0) || !source.text.includes(quote)) continue;
      if (!fold(quote).includes(fold(model)) || !quote.replaceAll(",", "").includes(String(numeric))) continue;
      const unit = unitKey(clean(item?.unit) || "pcs");
      const spec = clean(item?.spec);
      const key = [businessKey(model), fold(spec), numeric, unit, source.id].join("|");
      if (!items.some(existing => [businessKey(existing.model), fold(existing.spec), existing.quantity, existing.unit, existing.sourceId || ""].join("|") === key)) {
        items.push({
          model,
          spec,
          quantity: numeric,
          unit,
          sourceId: source.id,
          modelQuote: quote,
          quantityQuote: quote,
          specQuote: spec ? quote : "",
          quote,
        });
      }
    }
  }

  return summarize(base.sources, candidates, items, customers, trim(result.reply, 5000), base.manualReview || []);
}

module.exports = { labels, locallyExtract, mergeModel, extractInlinePairs };
