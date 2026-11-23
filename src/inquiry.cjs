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
  const combined = [...new Set([...matchingTerms, ...regexModels])];
  combined.sort((a, b) => text.toLowerCase().indexOf(a.toLowerCase()) - text.toLowerCase().indexOf(b.toLowerCase()));
  return combined;
}

/**
 * Extract unambiguous inline (model, quantity) pairs from a single line such as:
 *   "Please quote AB-12 x 100 pcs, CD-34 x 200 pcs and EF-56."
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

    // Flush any pending multi-line item when switching to another model or finishing the source
    const flushPendingItem = () => {
      if (pendingItem && !items.includes(pendingItem)) {
        items.push({
          ...pendingItem,
          missingQuantity: pendingItem.quantity == null,
        });
      }
      pendingItem = null;
    };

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
      const extractedModels = extractModelsFromText(line, skuTerms);
      const namedModels = modelLabel ? [clean(modelLabel)] : extractedModels;
      const allQuantities = [...line.matchAll(units)];
      const inlinePairs = extractInlinePairs(line, skuTerms);

      // 1. Multi-model or multi-pair single line (e.g. "Please quote AB-12 x 100 pcs, CD-34 x 200 pcs and EF-56.")
      if (inlinePairs.length >= 2 || namedModels.length >= 2) {
        flushPendingItem();
        const pairedModelKeys = new Set();

        for (const pair of inlinePairs) {
          pairedModelKeys.add(businessKey(pair.model));
          push("model", pair.model, source, line, pair.modelQuote);
          push("quantity", `${pair.quantity} ${pair.unit}`, source, line, pair.quantityQuote);
          items.push({
            ...pair,
            sourceId: source.id,
            missingQuantity: false,
          });
        }

        // Preserve EVERY unpaired model on the line (e.g. EF-56 in "AB-12 x 100 pcs, CD-34 x 200 pcs and EF-56")
        const unpairedModels = namedModels.filter(m => !pairedModelKeys.has(businessKey(m)));
        for (const m of unpairedModels) {
          push("model", m, source, line);
          items.push({
            model: m,
            quantity: null,
            unit: "pcs",
            spec: "",
            missingQuantity: true,
            sourceId: source.id,
            modelQuote: line.slice(0, 450),
            quantityQuote: "",
            specQuote: "",
            quote: line.slice(0, 450),
          });
        }

        // Also record any quantities on the line if none were paired
        if (inlinePairs.length === 0) {
          for (const match of allQuantities) push("quantity", match[0], source, line);
        }

        if (unpairedModels.length > 0) {
          manualReview.push({
            sourceId: source.id,
            reason: inlinePairs.length > 0
              ? `单行中型号 ${unpairedModels.join("、")} 缺少明确数量，已保留空数量行，请人工补充后再报价。`
              : `单行包含多个型号（${unpairedModels.join("、")}），系统未擅自配对数量，已保留空数量行，请人工核对后再报价。`,
            quote: line.slice(0, 450),
            models: unpairedModels,
          });
        }
        continue;
      }

      for (const model of namedModels.slice(0, 8)) push("model", model, source, line);
      for (const match of allQuantities) push("quantity", match[0], source, line);

      // 2. Single model on this line (table row, bullet, or "Model: AB-12")
      const cells = line.includes("|")
        ? line.split("|").map(s => s.trim())
        : (line.includes(",") && namedModels.length === 1 ? line.split(",").map(s => s.trim()) : []);

      if (namedModels.length === 1) {
        // Flush any previous unfinished pending item BEFORE switching to the new model!
        flushPendingItem();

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

        const isPipeRow = line.includes("|");
        if (isPipeRow && cells.length >= 2) {
          const specCells = cells.filter(c =>
            c &&
            !c.toLowerCase().includes(currentModel.toLowerCase()) &&
            !/^\d+(?:,\d{3})*(?:\.\d+)?(?:\s*(?:pcs?|sets?|units?|个|件|套))?$/i.test(c)
          );
          inlineSpec = specCells.join(", ");
          if (inlineSpec) specQuote = line.slice(0, 450);
        } else if (!isPipeRow && !modelLabel && (cells.length >= 3 || (cells.length === 2 && fold(cells[0]) === fold(currentModel)))) {
          const specCells = cells.filter(c =>
            c &&
            !c.toLowerCase().includes(currentModel.toLowerCase()) &&
            !/^\d+(?:,\d{3})*(?:\.\d+)?(?:\s*(?:pcs?|sets?|units?|个|件|套))?$/i.test(c)
          );
          inlineSpec = specCells.join(", ");
          if (inlineSpec) specQuote = line.slice(0, 450);
        } else if (!modelLabel) {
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
            missingQuantity: false,
            sourceId: source.id,
            modelQuote: lineQuote,
            quantityQuote: lineQuote,
            specQuote,
            quote: lineQuote,
          });
          pendingItem = items[items.length - 1];
        } else {
          pendingItem = {
            model: currentModel,
            quantity: null,
            unit: "pcs",
            spec: inlineSpec,
            missingQuantity: true,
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
        if (allQuantities.length === 1 || qtyLabelMatch) {
          const numeric = allQuantities.length === 1
            ? quantityValue(allQuantities[0][1])
            : quantityValue(qtyLabelMatch[1]);
          const u = allQuantities.length === 1
            ? unitKey(allQuantities[0][2])
            : unitKey(qtyLabelMatch[1].match(/[a-z\u4e00-\u9fa5]+$/i)?.[0] || "pcs");
          if (numeric > 0) {
            if (pendingItem.quantity === null) {
              pendingItem.quantity = numeric;
              pendingItem.unit = u;
              pendingItem.missingQuantity = false;
              pendingItem.quantityQuote = line.slice(0, 450);
              pendingItem.quote = pendingItem.modelQuote && pendingItem.modelQuote !== pendingItem.quantityQuote
                ? `${pendingItem.modelQuote}\n${pendingItem.quantityQuote}`
                : pendingItem.quantityQuote;
              if (!items.includes(pendingItem)) items.push(pendingItem);
            } else if (numeric !== pendingItem.quantity || u !== pendingItem.unit) {
              // Subsequent conflicting Quantity on the SAME pending model (e.g. Model: AB-12 / Qty: 100 / Spec: red / Qty: 200)
              const conflictLineQuote = line.slice(0, 450);
              items.push({
                model: pendingItem.model,
                spec: pendingItem.spec || "",
                quantity: numeric,
                unit: u,
                missingQuantity: false,
                sourceId: source.id,
                modelQuote: pendingItem.modelQuote || "",
                quantityQuote: conflictLineQuote,
                specQuote: pendingItem.specQuote || "",
                quote: pendingItem.modelQuote && pendingItem.modelQuote !== conflictLineQuote
                  ? `${pendingItem.modelQuote}\n${conflictLineQuote}`
                  : conflictLineQuote,
              });
            }
          }
        }
        const specMatch = line.match(labelled.spec);
        if (specMatch && !pendingItem.spec) {
          pendingItem.spec = clean(specMatch[1]);
          pendingItem.specQuote = line.slice(0, 450);
        }
      }
    }

    // Flush any remaining pendingItem at end of source so trailing models without quantity are NEVER dropped!
    flushPendingItem();
  }

  return summarize(sources, candidates, items, customers, "", manualReview);
}

/**
 * Reconcile extracted line items by (model, spec):
 * - Distinct non-empty specs under the same model (e.g. ZX-500 EU plug vs US plug) are ALWAYS kept as separate rows,
 *   whether their quantities are identical (100 & 100), different (120 & 500), or partially missing (100 & null)!
 * - Same (model, spec) with identical quantity repeated across sources deduplicates cleanly.
 * - Same (model, spec) with different quantities emits an explicit conflict item (`conflict: true`, `quantity: null`, `quantityOptions`).
 * - Unspecified-spec rows alongside a single spec bucket corroborate (if same qty) or conflict (if different qty).
 * - Unspecified-spec rows alongside multiple spec buckets are NOT silently merged or discarded: preserved + flagged in `ambiguityWarnings`.
 */
function reconcileItems(rawItems) {
  const valid = (Array.isArray(rawItems) ? rawItems : []).filter(it => it && it.model);
  const exactMap = new Map();
  for (const it of valid) {
    const qtyKey = it.quantity == null ? "NULL" : String(it.quantity);
    const exactKey = [businessKey(it.model), fold(it.spec), qtyKey, it.unit || "pcs", it.sourceId || ""].join("|");
    if (!exactMap.has(exactKey)) exactMap.set(exactKey, it);
  }
  const deduped = [...exactMap.values()];

  const byModel = new Map();
  for (const it of deduped) {
    const mKey = businessKey(it.model);
    if (!byModel.has(mKey)) byModel.set(mKey, []);
    byModel.get(mKey).push(it);
  }

  const resolvedItems = [];
  const itemConflicts = [];
  const missingQuantityItems = [];
  const ambiguityWarnings = [];

  const resolveBucket = (bucketRows, preferredSpec = "") => {
    const withQty = bucketRows.filter(g => g.quantity != null && g.quantity > 0);
    const withoutQty = bucketRows.filter(g => g.quantity == null || !(g.quantity > 0));

    if (withQty.length === 0) {
      const first = withoutQty[0];
      const missingItem = {
        ...first,
        spec: preferredSpec || first.spec || "",
        quantity: null,
        missingQuantity: true,
      };
      resolvedItems.push(missingItem);
      missingQuantityItems.push(missingItem);
      return;
    }

    const distinctQtys = [...new Map(withQty.map(g => [`${g.quantity}|${g.unit || "pcs"}`, g])).values()];
    if (distinctQtys.length === 1) {
      const richest = withQty.slice().sort((a, b) => (b.spec || "").length - (a.spec || "").length)[0];
      resolvedItems.push({
        ...richest,
        spec: preferredSpec || richest.spec || "",
        missingQuantity: false,
      });
      return;
    }

    const richest = withQty.slice().sort((a, b) => (b.spec || "").length - (a.spec || "").length)[0];
    const conflictItem = {
      model: richest.model,
      spec: preferredSpec || richest.spec || "",
      quantity: null,
      unit: richest.unit || "pcs",
      conflict: true,
      conflictType: "quantity",
      missingQuantity: false,
      sourceId: richest.sourceId || "",
      modelQuote: richest.modelQuote || richest.quote || "",
      quantityQuote: "",
      specQuote: richest.specQuote || "",
      quote: distinctQtys.map(d => d.quote).filter(Boolean).join(" / "),
      quantityOptions: distinctQtys.map(d => ({
        quantity: d.quantity,
        unit: d.unit || "pcs",
        spec: d.spec || preferredSpec || "",
        sourceId: d.sourceId || "",
        modelQuote: d.modelQuote || d.quote || "",
        quantityQuote: d.quantityQuote || d.quote || "",
        specQuote: d.specQuote || "",
        quote: d.quote || "",
      })),
    };
    resolvedItems.push(conflictItem);
    itemConflicts.push(conflictItem);
  };

  for (const group of byModel.values()) {
    const specBuckets = new Map();
    const unspecRows = [];
    for (const row of group) {
      const sKey = fold(row.spec);
      if (sKey) {
        if (!specBuckets.has(sKey)) specBuckets.set(sKey, []);
        specBuckets.get(sKey).push(row);
      } else {
        unspecRows.push(row);
      }
    }

    // Case A: No non-empty specs at all for this model
    if (specBuckets.size === 0) {
      resolveBucket(unspecRows);
      continue;
    }

    // Case B: Exactly 1 non-empty spec bucket
    if (specBuckets.size === 1) {
      const [, specRows] = [...specBuckets.entries()][0];
      const preferredSpec = specRows[0].spec || "";
      const unspecWithQty = unspecRows.filter(r => r.quantity != null && r.quantity > 0);
      // Combine unspecified rows with quantity into the single spec bucket so cross-source qty revision is caught as conflict (or corroboration if identical)
      resolveBucket([...specRows, ...unspecWithQty], preferredSpec);
      continue;
    }

    // Case C: Multiple distinct non-empty spec buckets (e.g. EU plug & US plug) -> resolve EACH spec independently!
    const specNames = [];
    for (const specRows of specBuckets.values()) {
      specNames.push(specRows[0].spec || "");
      resolveBucket(specRows, specRows[0].spec || "");
    }

    // If unspecified-spec rows ALSO exist alongside multiple distinct specs, NEVER silently merge or drop them!
    if (unspecRows.length > 0) {
      const unspecWithQty = unspecRows.filter(r => r.quantity != null && r.quantity > 0);
      const targetUnspec = unspecWithQty.length > 0 ? unspecWithQty : unspecRows;
      resolveBucket(targetUnspec, "");
      ambiguityWarnings.push({
        sourceId: targetUnspec[0]?.sourceId || "",
        reason: `型号 ${group[0].model} 同时存在多个规格（${specNames.join(" / ")}）及未标注规格的记录，系统未擅自合并，请人工核对各行归属。`,
        quote: targetUnspec.map(r => r.quote).filter(Boolean).join(" / ").slice(0, 450),
        models: [group[0].model],
      });
    }
  }

  return { items: resolvedItems.slice(0, 60), itemConflicts, missingQuantityItems, ambiguityWarnings };
}

function summarize(sources, candidates, rawItems, customers, modelReply = "", manualReviewInput = []) {
  const order = { original: 0, "model-quote": 1, public: 2, inference: 3 };
  const manualReview = Array.isArray(manualReviewInput) ? manualReviewInput.slice() : [];
  const { items, itemConflicts, missingQuantityItems, ambiguityWarnings } = reconcileItems(rawItems);
  const allFields = [...new Set([...inquiryFields, "targetPrice"])];

  for (const aw of ambiguityWarnings) {
    manualReview.push(aw);
  }

  // Ensure every missing-quantity item (including spec-specific missing items like ZX-500 US plug) has an explicit manualReview entry
  for (const mi of missingQuantityItems) {
    const labelWithSpec = mi.spec ? `${mi.model}（${mi.spec}）` : mi.model;
    const alreadyWarned = manualReview.some(mr =>
      Array.isArray(mr.models) &&
      mr.models.some(m => businessKey(m) === businessKey(mi.model)) &&
      (!mi.spec || mr.reason.includes(mi.spec))
    );
    if (!alreadyWarned) {
      manualReview.push({
        sourceId: mi.sourceId || "",
        reason: `型号 ${labelWithSpec} 缺少明确数量，已保留空数量行，请人工补充后再生成正式报价。`,
        quote: mi.specQuote || mi.modelQuote || mi.quote || "",
        models: [mi.model],
      });
    }
  }

  // First pass: check if there is a single-SKU inquiry whose field-level quantity options conflict (e.g. bare Quantity line in another source)
  const rawQtyOptions = [];
  const seenQtyTokens = new Set();
  for (const entry of (candidates.quantity || []).slice().sort((a, b) => order[a.method] - order[b.method])) {
    const token = fold(entry.value);
    if (!seenQtyTokens.has(token)) {
      seenQtyTokens.add(token);
      if (entry.method !== "inference") rawQtyOptions.push(entry);
    }
  }
  if (items.length === 1 && !items[0].conflict && !items[0].missingQuantity && rawQtyOptions.length > 1) {
    const parsedOpts = rawQtyOptions
      .map(o => ({
        quantity: quantityValue(o.value),
        unit: unitKey(o.value.match(/[\p{L}]+$/u)?.[0] || items[0].unit || "pcs"),
        spec: items[0].spec || "",
        sourceId: o.sourceId || "",
        modelQuote: items[0].modelQuote || "",
        quantityQuote: o.quote || "",
        specQuote: items[0].specQuote || "",
        quote: o.quote || "",
      }))
      .filter(o => o.quantity > 0);
    const distinctParsed = [...new Map(parsedOpts.map(o => [`${o.quantity}|${o.unit}`, o])).values()];
    if (distinctParsed.length > 1) {
      items[0].conflict = true;
      items[0].conflictType = "quantity";
      items[0].quantity = null;
      items[0].quantityOptions = distinctParsed;
      itemConflicts.push(items[0]);
    }
  }

  const hasItemConflict = itemConflicts.length > 0;
  const hasMissingQtyItem = missingQuantityItems.length > 0;
  const distinctQtyItems = items.filter(i => i.quantity != null && i.quantity > 0);
  const isMultiModelOrder = items.length > 1 && !hasItemConflict;

  const groups = Object.fromEntries(allFields.map(key => {
    const seen = new Set();
    const options = (candidates[key] || []).slice().sort((a, b) => order[a.method] - order[b.method]).filter(entry => {
      const token = fold(entry.value);
      if (seen.has(token)) return false;
      seen.add(token);
      return true;
    });
    const grounded = options.filter(entry => entry.method !== "inference");

    if (items.length > 1 && key === "model") {
      return [key, { options, status: "found", proposed: [...new Set(items.map(i => i.model))].join(", ") }];
    }

    if (items.length > 1 && key === "spec") {
      const itemSpecs = [...new Set(items.map(i => i.spec).filter(Boolean))];
      const itemSpecKeys = new Set(itemSpecs.map(fold));
      if (itemSpecs.length > 1 && grounded.every(o => itemSpecKeys.has(fold(o.value)))) {
        return [key, { options, status: "found", proposed: itemSpecs.join(", ") }];
      }
    }

    if (key === "quantity" && hasItemConflict) {
      return [key, { options, status: "conflict", proposed: "" }];
    }

    if (isMultiModelOrder && key === "quantity" && distinctQtyItems.length >= 1) {
      // Only summarize non-conflicting multi-row quantities when every quantity on the line belongs to a paired item
      if (distinctQtyItems.length === items.length) {
        return [key, { options, status: "found", proposed: items.map(i => `${i.quantity} ${i.unit}`).join(", ") }];
      }
      // Some models have quantities and some are missing quantities -> do NOT falsely claim complete quantity!
      return [key, { options, status: "missing", proposed: "" }];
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
  if (items.length && !hasItemConflict && !hasMissingQtyItem && !fields.quantity && !groups.quantity.options.length && checks.includes("quantity")) {
    checks.splice(checks.indexOf("quantity"), 1);
  }

  const questions = checks.map(key => {
    const state = groups[key].status;
    return state === "conflict" ? "请核实" + labels[key] + "的不同记录。" : "请确认" + labels[key] + "。";
  });

  for (const ci of itemConflicts) {
    const labelWithSpec = ci.spec ? `${ci.model}（${ci.spec}）` : ci.model;
    const optsText = ci.quantityOptions.map(o => `${o.quantity} ${o.unit}`).join(" / ");
    questions.unshift(`请核实型号 ${labelWithSpec} 的冲突数量（${optsText}），选择采用项或明确拆分为多行。`);
  }
  for (const mi of missingQuantityItems) {
    const labelWithSpec = mi.spec ? `${mi.model}（${mi.spec}）` : mi.model;
    questions.unshift(`请为型号 ${labelWithSpec} 补充采购数量（原文未给出数量）。`);
  }
  for (const mr of manualReview) {
    if (!questions.some(q => q.includes(mr.reason))) {
      questions.unshift(`${mr.reason} 原文：“${mr.quote}”`);
    }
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
          missingQuantity: !(singleQty > 0),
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
    missingQuantityItems,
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
    } else if (row.sourceId) {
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
