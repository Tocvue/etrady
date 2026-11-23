"use strict";

const { randomUUID } = require("node:crypto");

const documentTypes = {
  "quotation-moq": ["Q", "Quotation (By MOQ)", "报价单（按MOQ）"],
  quotation: ["Q", "Quotation (By Quantity)", "报价单（按实际数量）"],
  "quotation-tier": ["Q", "Quotation (By Tier)", "报价单（按阶梯）"],
  quote: ["Q", "Quotation", "报价单"],
  pi: ["PI", "Proforma Invoice", "形式发票"],
  contract: ["SC", "Sales Contract", "销售合同"],
  ci: ["CI", "Commercial Invoice", "商业发票"],
  inv: ["INV", "Invoice", "发票"],
  invoice: ["INV", "Invoice", "发票"],
  pl: ["PL", "Packing List", "装箱单"],
  packing: ["PL", "Packing List", "装箱单"],
  customs: ["CUS", "Customs Declaration Draft", "报关单预录单"],
  authorization: ["AUTH", "Customs Declaration Authorization", "报关委托书"],
};

const themes = {
  navy: { label: "蓝 + 白", primary: "#1f4b99", secondary: "#ffffff", soft: "#f2f6fc", headerText: "#ffffff" },
  cobalt: { label: "蓝 + 灰", primary: "#215bb6", secondary: "#dbe5f2", soft: "#f1f5fa", headerText: "#ffffff" },
  teal: { label: "青绿 + 白", primary: "#0c7b74", secondary: "#ffffff", soft: "#eff9f7", headerText: "#ffffff" },
  emerald: { label: "翡翠绿 + 米白", primary: "#178061", secondary: "#eadfca", soft: "#f4f8f2", headerText: "#ffffff" },
  forest: { label: "深绿 + 金", primary: "#2c6b4d", secondary: "#d3a84c", soft: "#f5f5ec", headerText: "#ffffff" },
  redBlack: { label: "红 + 黑", primary: "#c62828", secondary: "#171717", soft: "#fff3f3", headerText: "#ffffff" },
  redWhite: { label: "红 + 白", primary: "#bd2d38", secondary: "#ffffff", soft: "#fff3f4", headerText: "#ffffff" },
  orangeNavy: { label: "橙 + 藏蓝", primary: "#c76a22", secondary: "#142b4d", soft: "#fff6ed", headerText: "#ffffff" },
  yellowBlack: { label: "黄 + 黑", primary: "#d2a900", secondary: "#171717", soft: "#fffbea", headerText: "#171717" },
  blackYellow: { label: "黑 + 黄", primary: "#1b1b1b", secondary: "#e7b900", soft: "#f7f7f2", headerText: "#ffffff" },
  purpleGold: { label: "紫 + 金", primary: "#6d4bc1", secondary: "#d6aa38", soft: "#f7f3ff", headerText: "#ffffff" },
  violetPink: { label: "紫 + 粉", primary: "#7b3fa1", secondary: "#e75686", soft: "#fbf2fb", headerText: "#ffffff" },
  wineCream: { label: "酒红 + 奶油", primary: "#8d3b55", secondary: "#f1dfc7", soft: "#fbf5ef", headerText: "#ffffff" },
  brownBlue: { label: "棕 + 蓝", primary: "#7a4b2a", secondary: "#2d71a8", soft: "#faf5f0", headerText: "#ffffff" },
  blueOrange: { label: "蓝 + 橙", primary: "#1269a6", secondary: "#ed8b2f", soft: "#f0f7fc", headerText: "#ffffff" },
  cyanNavy: { label: "青 + 藏蓝", primary: "#007f9e", secondary: "#172b4d", soft: "#eef9fb", headerText: "#ffffff" },
  indigoMint: { label: "靛蓝 + 薄荷", primary: "#3f51b5", secondary: "#62c6b3", soft: "#f1f3ff", headerText: "#ffffff" },
  charcoalLime: { label: "炭黑 + 青柠", primary: "#343a40", secondary: "#a3c635", soft: "#f4f8e9", headerText: "#ffffff" },
  blackGold: { label: "黑 + 金", primary: "#242424", secondary: "#c69214", soft: "#f8f6ee", headerText: "#ffffff" },
  coralNavy: { label: "珊瑚红 + 藏蓝", primary: "#d05a5a", secondary: "#223a5e", soft: "#fff3f1", headerText: "#ffffff" },
};

const languages = {
  en: { name: "English", quotation: "QUOTATION", "quotation-moq": "QUOTATION", "quotation-tier": "QUOTATION", quote: "QUOTATION", pi: "PROFORMA INVOICE", contract: "SALES CONTRACT", ci: "COMMERCIAL INVOICE", inv: "INVOICE", invoice: "INVOICE", pl: "PACKING LIST", packing: "PACKING LIST", customs: "CUSTOMS DECLARATION DRAFT", authorization: "CUSTOMS DECLARATION AUTHORIZATION", seller: "SELLER", buyer: "BUYER", date: "DATE", no: "NO.", valid: "VALID UNTIL", incoterm: "INCOTERM", payment: "PAYMENT", lead: "LEAD TIME", currency: "CURRENCY", product: "PRODUCT", description: "DESCRIPTION", qty: "QTY", unit: "UNIT", unitPrice: "UNIT PRICE", amount: "AMOUNT", net: "NET WT.", gross: "GROSS WT.", cartons: "CARTONS", volume: "VOLUME", total: "TOTAL", terms: "TERMS & CONDITIONS", bank: "BANK INFORMATION", signatureSeller: "AUTHORIZED SELLER", signatureBuyer: "AUTHORIZED BUYER" },
  zh: { name: "简体中文", quotation: "报价单", "quotation-moq": "报价单", "quotation-tier": "报价单", quote: "报价单", pi: "形式发票", contract: "销售合同", ci: "商业发票", inv: "发票", invoice: "发票", pl: "装箱单", packing: "装箱单", customs: "报关单预录单", authorization: "报关委托书", seller: "卖方", buyer: "买方", date: "日期", no: "单据编号", valid: "有效期", incoterm: "贸易术语", payment: "付款方式", lead: "交货期", currency: "币种", product: "产品", description: "规格描述", qty: "数量", unit: "单位", unitPrice: "单价", amount: "金额", net: "净重", gross: "毛重", cartons: "箱数", volume: "体积", total: "合计", terms: "条款", bank: "银行信息", signatureSeller: "卖方授权签字", signatureBuyer: "买方授权签字" },
  es: { name: "Español", quotation: "COTIZACIÓN", "quotation-moq": "COTIZACIÓN", "quotation-tier": "COTIZACIÓN", quote: "COTIZACIÓN", pi: "FACTURA PROFORMA", contract: "CONTRATO DE VENTA", ci: "FACTURA COMERCIAL", inv: "FACTURA", invoice: "FACTURA", pl: "LISTA DE EMPAQUE", packing: "LISTA DE EMPAQUE", customs: "BORRADOR DE DECLARACIÓN ADUANERA", authorization: "AUTORIZACIÓN ADUANERA", seller: "VENDEDOR", buyer: "COMPRADOR", date: "FECHA", no: "NÚMERO", valid: "VÁLIDO HASTA", incoterm: "INCOTERM", payment: "PAGO", lead: "PLAZO", currency: "MONEDA", product: "PRODUCTO", description: "DESCRIPCIÓN", qty: "CANT.", unit: "UNIDAD", unitPrice: "PRECIO UNIT.", amount: "IMPORTE", net: "PESO NETO", gross: "PESO BRUTO", cartons: "CAJAS", volume: "VOLUMEN", total: "TOTAL", terms: "TÉRMINOS Y CONDICIONES", bank: "INFORMACIÓN BANCARIA", signatureSeller: "VENDEDOR AUTORIZADO", signatureBuyer: "COMPRADOR AUTORIZADO" },
  fr: { name: "Français", quotation: "DEVIS", "quotation-moq": "DEVIS", "quotation-tier": "DEVIS", quote: "DEVIS", pi: "FACTURE PROFORMA", contract: "CONTRAT DE VENTE", ci: "FACTURE COMMERCIALE", inv: "FACTURE", invoice: "FACTURE", pl: "LISTE DE COLISAGE", packing: "LISTE DE COLISAGE", customs: "PROJET DE DÉCLARATION EN DOUANE", authorization: "AUTORISATION EN DOUANE", seller: "VENDEUR", buyer: "ACHETEUR", date: "DATE", no: "N°", valid: "VALIDITÉ", incoterm: "INCOTERM", payment: "PAIEMENT", lead: "DÉLAI", currency: "DEVISE", product: "PRODUIT", description: "DESCRIPTION", qty: "QTÉ", unit: "UNITÉ", unitPrice: "PRIX UNIT.", amount: "MONTANT", net: "POIDS NET", gross: "POIDS BRUT", cartons: "CARTONS", volume: "VOLUME", total: "TOTAL", terms: "CONDITIONS", bank: "INFORMATIONS BANCAIRES", signatureSeller: "VENDEUR AUTORISÉ", signatureBuyer: "ACHETEUR AUTORISÉ" },
  de: { name: "Deutsch", quotation: "ANGEBOT", "quotation-moq": "ANGEBOT", "quotation-tier": "ANGEBOT", quote: "ANGEBOT", pi: "PROFORMARECHNUNG", contract: "KAUFVERTRAG", ci: "HANDELSRECHNUNG", inv: "RECHNUNG", invoice: "RECHNUNG", pl: "PACKLISTE", packing: "PACKLISTE", customs: "ZOLLANMELDUNGSENTWURF", authorization: "ZOLLVOLLMACHT", seller: "VERKÄUFER", buyer: "KÄUFER", date: "DATUM", no: "NR.", valid: "GÜLTIG BIS", incoterm: "INCOTERM", payment: "ZAHLUNG", lead: "LIEFERZEIT", currency: "WÄHRUNG", product: "PRODUKT", description: "BESCHREIBUNG", qty: "MENGE", unit: "EINHEIT", unitPrice: "STÜCKPREIS", amount: "BETRAG", net: "NETTOGEW.", gross: "BRUTTOGEW.", cartons: "KARTONS", volume: "VOLUMEN", total: "GESAMT", terms: "BEDINGUNGEN", bank: "BANKINFORMATIONEN", signatureSeller: "BEVOLLMÄCHTIGTER VERKÄUFER", signatureBuyer: "BEVOLLMÄCHTIGTER KÄUFER" },
  pt: { name: "Português", quotation: "COTAÇÃO", "quotation-moq": "COTAÇÃO", "quotation-tier": "COTAÇÃO", quote: "COTAÇÃO", pi: "FATURA PROFORMA", contract: "CONTRATO DE VENDA", ci: "FATURA COMERCIAL", inv: "FATURA", invoice: "FATURA", pl: "LISTA DE EMBALAGEM", packing: "LISTA DE EMBALAGEM", customs: "RASCUNHO DE DECLARAÇÃO ADUANEIRA", authorization: "AUTORIZAÇÃO ADUANEIRA", seller: "VENDEDOR", buyer: "COMPRADOR", date: "DATA", no: "Nº", valid: "VÁLIDO ATÉ", incoterm: "INCOTERM", payment: "PAGAMENTO", lead: "PRAZO", currency: "MOEDA", product: "PRODUTO", description: "DESCRIÇÃO", qty: "QTD.", unit: "UN.", unitPrice: "PREÇO UNIT.", amount: "VALOR", net: "PESO LÍQ.", gross: "PESO BRUTO", cartons: "CAIXAS", volume: "VOLUME", total: "TOTAL", terms: "TERMOS E CONDIÇÕES", bank: "INFORMAÇÕES BANCÁRIAS", signatureSeller: "VENDEDOR AUTORIZADO", signatureBuyer: "COMPRADOR AUTORIZADO" },
  ru: { name: "Русский", quotation: "КОММЕРЧЕСКОЕ ПРЕДЛОЖЕНИЕ", "quotation-moq": "КОММЕРЧЕСКОЕ ПРЕДЛОЖЕНИЕ", "quotation-tier": "КОММЕРЧЕСКОЕ ПРЕДЛОЖЕНИЕ", quote: "КОММЕРЧЕСКОЕ ПРЕДЛОЖЕНИЕ", pi: "ПРОФОРМА-ИНВОЙС", contract: "ДОГОВОР КУПЛИ-ПРОДАЖИ", ci: "КОММЕРЧЕСКИЙ ИНВОЙС", inv: "СЧЁТ", invoice: "СЧЁТ", pl: "УПАКОВОЧНЫЙ ЛИСТ", packing: "УПАКОВОЧНЫЙ ЛИСТ", customs: "ПРОЕКТ ТАМОЖЕННОЙ ДЕКЛАРАЦИИ", authorization: "ТАМОЖЕННОЕ ПОРУЧЕНИЕ", seller: "ПРОДАВЕЦ", buyer: "ПОКУПАТЕЛЬ", date: "ДАТА", no: "№", valid: "ДЕЙСТВИТЕЛЬНО ДО", incoterm: "ИНКОТЕРМС", payment: "ОПЛАТА", lead: "СРОК ПОСТАВКИ", currency: "ВАЛЮТА", product: "ТОВАР", description: "ОПИСАНИЕ", qty: "КОЛ-ВО", unit: "ЕД.", unitPrice: "ЦЕНА", amount: "СУММА", net: "НЕТТО", gross: "БРУТТО", cartons: "КОР.", volume: "ОБЪЕМ", total: "ИТОГО", terms: "УСЛОВИЯ", bank: "БАНКОВСКИЕ РЕКВИЗИТЫ", signatureSeller: "ПРОДАВЕЦ", signatureBuyer: "ПОКУПАТЕЛЬ" },
  ar: { name: "العربية", quotation: "عرض أسعار", "quotation-moq": "عرض أسعار", "quotation-tier": "عرض أسعار", quote: "عرض أسعار", pi: "فاتورة أولية", contract: "عقد بيع", ci: "فاتورة تجارية", inv: "فاتورة", invoice: "فاتورة", pl: "قائمة التعبئة", packing: "قائمة التعبئة", customs: "مسودة البيان الجمركي", authorization: "تفويض التخليص الجمركي", seller: "البائع", buyer: "المشتري", date: "التاريخ", no: "الرقم", valid: "صالح حتى", incoterm: "إنكوتيرمز", payment: "الدفع", lead: "مدة التسليم", currency: "العملة", product: "المنتج", description: "الوصف", qty: "الكمية", unit: "الوحدة", unitPrice: "سعر الوحدة", amount: "المبلغ", net: "الوزن الصافي", gross: "الوزن الإجمالي", cartons: "الكراتين", volume: "الحجم", total: "الإجمالي", terms: "الشروط والأحكام", bank: "معلومات البنك", signatureSeller: "البائع المفوض", signatureBuyer: "المشتري المفوض" },
};

const contactFields = ["company", "contact", "email", "phone", "website", "country", "address", "registration", "taxId", "code", "notes"];
const sellerFields = [...contactFields, "name", "zhName", "zhAddress", "exporterCode", "beneficiary", "bank", "account", "swift", "bankAddress", "bankNotes", "bankInternalNotes"];
const productFields = ["sku", "code", "model", "name", "nameEn", "spec", "description", "fitting", "tech", "unit", "currency", "hs", "hsCode", "origin"];
const productNumbers = ["price", "cost", "basePrice", "peerPrice", "usdBig", "usdReg", "usdSample", "rmbBig", "rmbReg", "rmbSample", "moq", "unitsPerCarton", "perCarton", "netKg", "netWeight", "grossKg", "grossWeight", "lengthCm", "length", "widthCm", "width", "heightCm", "height"];
const inquiryFields = ["company", "contact", "email", "phone", "website", "country", "address", "registration", "product", "model", "spec", "quantity", "leadTime", "incoterm", "payment", "destination"];

const trim = (value, max = 500) => typeof value === "string" ? value.trim().slice(0, max) : "";
const pickText = (input, fields) => Object.fromEntries(fields.map(field => [field, trim(input?.[field], ["notes", "description", "fitting", "tech", "spec"].includes(field) ? 4000 : 500)]));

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

function incotermCode(value = "") {
  return String(value || "").trim().match(/^(FCA|EXW|FOB|CIF|DDP|DAP|CPT|CIP|DPU|FAS|CFR)\b/i)?.[1].toUpperCase() || "";
}
function incotermPlace(value = "") {
  const s = String(value || "").replace(/\s*,?\s*Incoterms®?\s*2020\s*$/i, "").trim();
  return s.replace(/^(FCA|EXW|FOB|CIF|DDP|DAP|CPT|CIP|DPU|FAS|CFR)\s*/i, "").replace(/^,\s*/, "").trim();
}
function fullIncoterm(value = "", fallback = "") {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const code = incotermCode(raw);
  const place = incotermPlace(raw) || String(fallback || "").trim();
  if (!code) return raw;
  return place ? `${code} ${place}, Incoterms® 2020` : `${code}, Incoterms® 2020`;
}

function contact(input) {
  const result = pickText(input, contactFields);
  result.company = result.company || trim(input?.name, 500);
  if (!result.company) throw new Error("请填写公司名称。");
  if (result.email && !emailPattern.test(result.email)) throw new Error("邮箱格式无效。");
  if (result.website) {
    let rawWeb = result.website;
    if (!/^https?:\/\//i.test(rawWeb) && /^[\w.-]+\.[a-z]{2,}/i.test(rawWeb)) {
      rawWeb = "https://" + rawWeb;
    }
    let url;
    try { url = new URL(rawWeb); } catch { throw new Error("网站请填完整的 https:// 或 http:// 地址。"); }
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) throw new Error("网站地址无效。");
    result.website = url.toString().replace(/\/$/, "");
  }
  result.taxId = result.taxId || result.registration || "";
  result.registration = result.registration || result.taxId || "";
  if (input?.crm && typeof input.crm === "object") {
    result.crm = {
      stage: trim(input.crm.stage, 40) || "lead",
      ownerId: trim(input.crm.ownerId, 100),
      source: trim(input.crm.source, 120),
      nextFollowUp: trim(input.crm.nextFollowUp, 20),
      closed: Boolean(input.crm.closed),
      activities: Array.isArray(input.crm.activities) ? input.crm.activities.slice(0, 100).map(a => ({
        id: trim(a?.id, 80) || randomUUID(),
        type: trim(a?.type, 40) || "follow_up",
        date: trim(a?.date, 20) || localDate(),
        note: trim(a?.note, 1000),
        trackingNo: trim(a?.trackingNo, 120),
        orderNumber: trim(a?.orderNumber, 120),
      })) : [],
    };
  }
  return result;
}

function normalizePriceRanges(ranges, defaultCurrency = "USD") {
  if (!Array.isArray(ranges)) return [];
  return ranges.slice(0, 12).map(r => ({
    min: numberOrNull(r?.min) ?? 1,
    max: r?.max === "" || r?.max == null ? null : numberOrNull(r?.max),
    price: numberOrNull(r?.price),
    currency: trim(r?.currency, 3).toUpperCase() || defaultCurrency,
  })).filter(r => r.price !== null && r.price >= 0);
}

function rangePriceFor(productOrLine, qty) {
  const ranges = Array.isArray(productOrLine?.priceRanges) && productOrLine.priceRanges.length
    ? productOrLine.priceRanges
    : Array.isArray(productOrLine?.priceTiers) ? productOrLine.priceTiers : [];
  if (!ranges.length) return null;
  const q = Math.max(1, Number(qty) || 1);
  const hit = ranges.find(r => (!r.min || q >= Number(r.min)) && (!r.max || q <= Number(r.max)));
  if (!hit || hit.price == null) return null;
  return {
    price: Number(hit.price),
    label: String(hit.min || 1) + (hit.max ? "-" + hit.max : "+"),
    currency: hit.currency || productOrLine.currency || "USD",
  };
}

function product(input, { line = false } = {}) {
  const result = pickText(input, productFields);
  result.sku = result.sku || result.code || "";
  result.code = result.code || result.sku || result.model || "";
  result.model = result.model || result.sku || result.code || "";
  result.hs = result.hs || result.hsCode || "";
  result.hsCode = result.hsCode || result.hs || "";
  if (!result.sku && !result.model && !result.name && !line) throw new Error("请填写 SKU、型号或品名。");
  result.unit = trim(input?.unit, 30) || (line ? "pcs" : "");
  result.currency = /^[A-Z]{3}$/.test(result.currency.toUpperCase()) ? result.currency.toUpperCase() : "";

  for (const field of productNumbers) {
    const value = input?.[field];
    result[field] = numberOrNull(value);
    if (value != null && value !== "" && result[field] === null) throw new Error("产品价格、重量和尺寸须为有效的非负数字。");
  }

  // Sync dual property names strictly preserving null (missing) vs explicit 0
  const upc = result.unitsPerCarton ?? result.perCarton;
  result.unitsPerCarton = upc;
  result.perCarton = upc;

  const net = result.netKg ?? result.netWeight;
  result.netKg = net;
  result.netWeight = net;

  const gross = result.grossKg ?? result.grossWeight;
  result.grossKg = gross;
  result.grossWeight = gross;

  const len = result.lengthCm ?? result.length;
  result.lengthCm = len;
  result.length = len;

  const wid = result.widthCm ?? result.width;
  result.widthCm = wid;
  result.width = wid;

  const hei = result.heightCm ?? result.height;
  result.heightCm = hei;
  result.height = hei;

  const unitPrice = numberOrNull(input?.unitPrice);
  if (result.price === null && unitPrice !== null) result.price = unitPrice;
  result.unitPrice = result.price;

  if (result.unitsPerCarton !== null && (!Number.isInteger(result.unitsPerCarton) || result.unitsPerCarton === 0)) {
    throw new Error("每箱件数须为正整数。");
  }
  if (result.netKg !== null && result.grossKg !== null && result.grossKg < result.netKg) {
    throw new Error("单件毛重须大于或等于净重。");
  }

  result.image = typeof input?.image === "string" && input.image.length <= 2_500_000 ? input.image.trim() : "";
  result.priceRanges = normalizePriceRanges(input?.priceRanges || input?.priceTiers, result.currency);
  result.priceTiers = structuredClone(result.priceRanges);
  result.tierEnabled = Boolean(input?.tierEnabled);
  result.priceEdited = Boolean(input?.priceEdited);
  result.cartonsEdited = Boolean(input?.cartonsEdited);
  result.rangeLabel = trim(input?.rangeLabel, 60);
  return result;
}

function normalizeDoc(input) {
  const textFields = [
    "customerId", "number", "date", "validUntil", "salesperson", "currency", "referenceCurrency",
    "language", "theme", "incoterm", "namedPlace", "leadTime", "payment", "paymentTerm",
    "shippingMethod", "packingTerm", "reference", "invoiceNumber", "contractNumber",
    "originPort", "portOfLoading", "destination", "portOfDischarge", "transportMode", "etd",
    "billOfLading", "containerNumber", "sealNumber", "customsBroker", "customsBrokerAddress",
    "customsOffice", "supervisionMode", "taxExemption", "goodsOrigin", "customsCurrency",
    "customsValueBasis", "marks", "shippingMark", "notes", "analysisNotes", "crmStage", "logisticsNo", "status",
  ];
  const result = pickText(input, textFields);
  result.date = result.date || localDate();
  if (!validDate(result.date)) throw new Error("请填写有效的制单日期。");
  if (result.validUntil && !validDate(result.validUntil)) throw new Error("请填写有效的报价期限。");
  result.currency = (result.currency || "USD").toUpperCase();
  if (!/^[A-Z]{3}$/.test(result.currency)) throw new Error("币种请填写三位代码，如 USD。");
  result.referenceCurrency = /^[A-Z]{3}$/.test(result.referenceCurrency.toUpperCase()) ? result.referenceCurrency.toUpperCase() : "";
  result.language = languages[result.language] ? result.language : "en";
  result.theme = themes[result.theme] ? result.theme : "navy";
  result.inquiryId = trim(input?.inquiryId, 100);

  // Sync aliased trade fields
  result.payment = result.payment || result.paymentTerm || "";
  result.paymentTerm = result.paymentTerm || result.payment || "";
  result.originPort = result.originPort || result.portOfLoading || "";
  result.portOfLoading = result.portOfLoading || result.originPort || "";
  result.destination = result.destination || result.portOfDischarge || "";
  result.portOfDischarge = result.portOfDischarge || result.destination || "";
  result.marks = result.marks || result.shippingMark || "";
  result.shippingMark = result.shippingMark || result.marks || "";
  result.reference = result.reference || result.contractNumber || result.invoiceNumber || "";

  result.showImages = input?.showImages !== undefined ? Boolean(input.showImages) : true;
  result.showHsCode = input?.showHsCode !== undefined ? Boolean(input.showHsCode) : true;
  result.showMoq = Boolean(input?.showMoq);
  result.showStamp = Boolean(input?.showStamp);

  for (const field of ["discount", "freight", "shippingCost", "insurance", "other", "otherCost", "exchangeRate", "customsValue"]) {
    result[field] = numberOrNull(input?.[field]);
    if (input?.[field] != null && input[field] !== "" && result[field] === null) throw new Error("金额须为有效的非负数字。");
  }
  const freight = result.freight ?? result.shippingCost;
  result.freight = freight;
  result.shippingCost = freight ?? 0;

  const other = result.other ?? result.otherCost;
  result.other = other;
  result.otherCost = other ?? 0;

  const rawLines = Array.isArray(input?.lines) ? input.lines : Array.isArray(input?.items) ? input.items : null;
  if (!Array.isArray(rawLines) || rawLines.length > 200) throw new Error("每张单据最多支持 200 行商品。");
  result.lines = rawLines.map(item => {
    const p = product(item, { line: true });
    const qty = numberOrNull(item.quantity);
    let price = p.price;
    if (price === null && !p.priceEdited) {
      const rp = rangePriceFor(p, qty || 1);
      if (rp) price = rp.price;
    }
    return {
      ...p,
      id: trim(item.id, 100) || randomUUID(),
      price,
      unitPrice: price,
      quantity: qty,
      cartons: numberOrNull(item.cartons),
      productId: trim(item.productId, 100),
    };
  });
  result.items = result.lines;
  return result;
}

function calculate(order) {
  const currencyCode = /^[A-Z]{3}$/.test(order?.currency || "") ? order.currency : "USD";
  const digits = new Intl.NumberFormat("en", { style: "currency", currency: currencyCode }).resolvedOptions().maximumFractionDigits;
  const scale = 10 ** digits;
  const minor = n => Math.round((n + Number.EPSILON * Math.max(1, Math.abs(n))) * scale);
  const rawLines = Array.isArray(order?.lines) ? order.lines : Array.isArray(order?.items) ? order.items : [];
  const lines = rawLines.map(item => {
    const qty = numberOrNull(item.quantity);
    const price = numberOrNull(item.price ?? item.unitPrice);
    const upc = numberOrNull(item.unitsPerCarton ?? item.perCarton);
    const netUnit = numberOrNull(item.netKg ?? item.netWeight);
    const grossUnit = numberOrNull(item.grossKg ?? item.grossWeight);
    const len = numberOrNull(item.lengthCm ?? item.length) || 0;
    const wid = numberOrNull(item.widthCm ?? item.width) || 0;
    const hei = numberOrNull(item.heightCm ?? item.height) || 0;
    const explicitCartons = numberOrNull(item.cartons);
    const cartons = (item.cartonsEdited && explicitCartons !== null)
      ? explicitCartons
      : (explicitCartons ?? (qty !== null && upc ? Math.ceil(qty / upc) : null));
    const net = qty !== null && netUnit !== null ? qty * netUnit : null;
    const gross = qty !== null && grossUnit !== null ? qty * grossUnit : null;
    const cbm = cartons !== null && len > 0 && wid > 0 && hei > 0
      ? cartons * len * wid * hei / 1e6 : null;
    const lineMinor = qty !== null && price !== null ? minor(qty * price) : null;
    return {
      ...item,
      quantity: qty,
      price,
      unitPrice: price,
      cartons,
      net,
      gross,
      cbm,
      lineMinor,
      total: lineMinor === null ? null : lineMinor / scale,
    };
  });
  const subtotalMinor = lines.reduce((sum, row) => sum + (row.lineMinor ?? 0), 0);
  const discount = numberOrNull(order?.discount) || 0;
  const freight = numberOrNull(order?.freight ?? order?.shippingCost) || 0;
  const insurance = numberOrNull(order?.insurance) || 0;
  const other = numberOrNull(order?.other ?? order?.otherCost) || 0;
  const totalMinor = subtotalMinor - minor(discount) + minor(freight) + minor(insurance) + minor(other);
  const sum = key => lines.length && lines.every(line => line[key] != null) ? lines.reduce((acc, line) => acc + line[key], 0) : null;
  const sumLoose = key => lines.reduce((acc, line) => acc + (Number(line[key]) || 0), 0);
  return {
    lines,
    digits,
    subtotal: subtotalMinor / scale,
    discount,
    shipping: freight,
    freight,
    insurance,
    other,
    total: totalMinor / scale,
    moneyComplete: lines.length > 0 && lines.every(line => line.lineMinor !== null),
    qty: sumLoose("quantity"),
    cartons: sum("cartons"),
    net: sum("net"),
    gross: sum("gross"),
    cbm: sum("cbm"),
    cartonsSum: sumLoose("cartons"),
    netSum: sumLoose("net"),
    grossSum: sumLoose("gross"),
    cbmSum: sumLoose("cbm"),
  };
}

function calculatePackingGroup(group = {}) {
  const cartons = Math.max(0, Number(group.cartonCount) || 0);
  const length = Math.max(0, Number(group.length) || 0);
  const width = Math.max(0, Number(group.width) || 0);
  const height = Math.max(0, Number(group.height) || 0);
  const netPerCarton = Math.max(0, Number(group.netPerCarton) || 0);
  const grossPerCarton = Math.max(0, Number(group.grossPerCarton) || 0);
  const unitCbm = (length * width * height) / 1_000_000;
  const items = (Array.isArray(group.items) ? group.items : []).map(item => {
    const qtyPerCarton = Math.max(0, Number(item.qtyPerCarton) || 0);
    const unitNetWeight = numberOrNull(item.unitNetWeight);
    return {
      ...item,
      qtyPerCarton,
      unitNetWeight,
      totalQty: cartons * qtyPerCarton,
      itemNetPerCarton: unitNetWeight !== null ? qtyPerCarton * unitNetWeight : null,
    };
  });
  const hasAllUnitWeights = items.length > 0 && items.every(i => i.itemNetPerCarton !== null && i.itemNetPerCarton > 0);
  const expectedNetPerCarton = hasAllUnitWeights
    ? items.reduce((s, i) => s + i.itemNetPerCarton, 0)
    : null;
  return {
    cartons,
    length,
    width,
    height,
    netPerCarton,
    grossPerCarton,
    unitCbm,
    totalCbm: unitCbm * cartons,
    totalNet: netPerCarton * cartons,
    totalGross: grossPerCarton * cartons,
    items,
    totalQty: items.reduce((sum, x) => sum + x.totalQty, 0),
    expectedNetPerCarton,
  };
}

function calculatePacking(packing = {}) {
  const groups = (Array.isArray(packing.groups) ? packing.groups : []).map(calculatePackingGroup);
  return {
    groups,
    cartons: groups.reduce((sum, x) => sum + x.cartons, 0),
    net: groups.reduce((sum, x) => sum + x.totalNet, 0),
    gross: groups.reduce((sum, x) => sum + x.totalGross, 0),
    cbm: groups.reduce((sum, x) => sum + x.totalCbm, 0),
    qty: groups.reduce((sum, x) => sum + x.totalQty, 0),
  };
}

function packingIssues(packing = {}, linkedOrder = null) {
  const errors = [];
  if (!trim(packing.shipTo)) errors.push("请填写收货公司（SHIP TO）。");
  const groups = Array.isArray(packing.groups) ? packing.groups : [];
  if (!groups.length) errors.push("请至少添加一个箱组。");
  groups.forEach((group, idx) => {
    const label = `箱组 #${idx + 1}`;
    const c = calculatePackingGroup(group);
    if (!Number.isInteger(c.cartons) || c.cartons < 1) errors.push(`${label} 的箱数须为正整数。`);
    if (c.netPerCarton <= 0 || c.grossPerCarton <= 0) errors.push(`${label} 缺少有效的每箱净重或每箱毛重。`);
    if (c.grossPerCarton < c.netPerCarton) errors.push(`${label} 每箱毛重（${c.grossPerCarton} kg）不能小于每箱净重（${c.netPerCarton} kg）。`);
    if (c.length <= 0 || c.width <= 0 || c.height <= 0) errors.push(`${label} 缺少有效的外箱长宽高尺寸。`);
    const validItems = c.items.filter(x => trim(x.sku) || trim(x.description));
    if (!validItems.length) errors.push(`${label} 至少需要填写一项箱内产品。`);
    c.items.forEach((item, j) => {
      if (!(item.qtyPerCarton > 0)) errors.push(`${label} 第 ${j + 1} 项产品缺少有效的每箱数量。`);
    });
    if (c.expectedNetPerCarton !== null) {
      if (c.expectedNetPerCarton > c.grossPerCarton + 1e-6) {
        errors.push(`${label} 混装商品单箱净重合计（${c.expectedNetPerCarton.toFixed(3)} kg）超过每箱毛重（${c.grossPerCarton} kg）。`);
      } else if (c.netPerCarton > 0 && Math.abs(c.expectedNetPerCarton - c.netPerCarton) > 0.05) {
        errors.push(`${label} 混装商品单箱净重合计（${c.expectedNetPerCarton.toFixed(3)} kg）与所填每箱净重（${c.netPerCarton} kg）不一致。`);
      }
    }
  });

  if (linkedOrder) {
    const orderLines = Array.isArray(linkedOrder.lines) ? linkedOrder.lines : Array.isArray(linkedOrder.items) ? linkedOrder.items : [];
    const expectedBySku = new Map();
    for (const line of orderLines) {
      const key = businessKey(line.model || line.sku || line.code || line.name);
      if (!key) continue;
      expectedBySku.set(key, {
        label: line.model || line.sku || line.code || line.name,
        qty: (expectedBySku.get(key)?.qty || 0) + (Number(line.quantity) || 0),
      });
    }
    const packedBySku = new Map();
    for (const g of groups) {
      const c = calculatePackingGroup(g);
      for (const item of c.items) {
        const key = businessKey(item.sku || item.description);
        if (!key) continue;
        packedBySku.set(key, (packedBySku.get(key) || 0) + item.totalQty);
      }
    }
    for (const [key, { label, qty }] of expectedBySku.entries()) {
      const packed = packedBySku.get(key) || 0;
      if (Math.abs(packed - qty) > 1e-6) {
        errors.push(`商品 ${label} 装箱总数量（${packed}）与报价/发票数量（${qty}）不一致。`);
      }
    }
  }
  return errors;
}

function exportIssues(order, type) {
  if (!documentTypes[type]) throw new Error("单据类型无效。");
  const errors = [];
  const sellerName = order?.seller?.company || order?.seller?.name;
  const buyerName = order?.buyer?.company;
  if (!sellerName) errors.push("先在企业设置中填写卖方公司信息。");
  if (!buyerName || buyerName === "—") errors.push("请选择买方客户。");
  const totals = calculate(order);
  if (!totals.lines.length) errors.push("至少填写一行商品。");
  const isPacking = type === "packing" || type === "pl";
  const isMoq = type === "quotation-moq";
  for (const [i, row] of totals.lines.entries()) {
    const prefix = "第 " + (i + 1) + " 行";
    if (!row.sku && !row.code && !row.model && !row.name) errors.push(prefix + "缺少商品名称或型号。");
    if (!isMoq && !(row.quantity > 0)) errors.push(prefix + "缺少有效数量。");
    if (isMoq && !(row.moq > 0) && !(row.quantity > 0)) errors.push(prefix + "缺少有效起订量或数量。");
    if (isPacking) {
      if (!Number.isInteger(row.cartons) || row.cartons < 1) errors.push(prefix + "缺少有效箱数。");
      if (row.net !== null && row.gross !== null && row.gross < row.net) errors.push(prefix + "毛重不能小于净重。");
    } else if (row.price === null) {
      errors.push(prefix + "缺少单价。");
    }
  }
  if (!isPacking && (!Number.isFinite(totals.total) || totals.total < 0 || totals.lines.some(row => row.lineMinor !== null && !Number.isSafeInteger(row.lineMinor)))) {
    errors.push("请检查单价与数量范围，以及折扣是否超过应收金额。");
  }
  return errors;
}

const emailKey = value => trim(value).toLowerCase();
const phoneKey = value => (trim(value).match(/^\D*(\+|00)/) ? "+" : "") + trim(value).replace(/\D/g, "").replace(/^00(?=\d)/, "");
const businessKey = value => trim(value).normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const webKey = value => {
  try {
    const raw = /^https?:\/\//i.test(value) ? value : "https://" + value;
    return new URL(raw).hostname.toLowerCase().replace(/^www\./, "");
  } catch { return ""; }
};

function findDuplicates(fields, customers) {
  const candidate = [
    ["company", fields?.company || ""],
    ["email", fields?.email || ""],
    ["phone", fields?.phone || ""],
    ["website", fields?.website || ""],
    ["registration", fields?.registration || fields?.taxId || ""],
  ];
  const checks = { email: emailKey, phone: phoneKey, company: businessKey, website: webKey, registration: businessKey };
  return (Array.isArray(customers) ? customers : []).map(existing => {
    const reasons = candidate.filter(([field, value]) => {
      const normalize = checks[field];
      const key = normalize?.(value);
      const targetVal = field === "registration" ? (existing.registration || existing.taxId || "") : existing[field];
      return key && (field !== "phone" || key.length >= 7) && key === normalize(targetVal);
    }).map(([field]) => field);
    return { id: existing.id, company: existing.company, contact: existing.contact || "", country: existing.country || "", reasons };
  }).filter(match => match.reasons.length).sort((a, b) => b.reasons.length - a.reasons.length).slice(0, 8);
}

function catalogueMatches(model, products) {
  const needle = businessKey(model);
  if (!needle) return [];
  const exact = products.filter(p => [p.sku, p.code, p.model].some(x => businessKey(x) === needle));
  if (exact.length) return exact;
  return products.filter(p => [p.sku, p.code, p.model].some(x => {
    const k = businessKey(x);
    return k.length >= 4 && (k.startsWith(needle) || needle.startsWith(k));
  }));
}

function safeSource(input, index = 0) {
  if (!input || typeof input !== "object") throw new Error("来源无效。");
  const kind = ["text", "mail", "attachment", "whatsapp", "public"].includes(input.kind) ? input.kind : "text";
  return {
    id: "S" + (index + 1),
    kind,
    label: trim(input.label, 140) || "文本 " + (index + 1),
    text: trim(input.text, 50_000),
    url: kind === "public" ? trim(input.url, 1600) : "",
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
  const fields = pickText(input.fields, [...inquiryFields, "targetPrice"]);
  const rows = Array.isArray(input.items) ? input.items.slice(0, 60).map(row => ({
    model: trim(row?.model),
    spec: trim(row?.spec),
    quantity: numberOrNull(row?.quantity),
    unit: trim(row?.unit, 30) || "pcs",
    unitPrice: numberOrNull(row?.unitPrice),
    sourceId: trim(row?.sourceId, 20),
    modelQuote: trim(row?.modelQuote, 450),
    quantityQuote: trim(row?.quantityQuote, 450),
    specQuote: trim(row?.specQuote, 450),
    quote: trim(row?.quote, 450),
  })).filter(row => row.model || row.spec || row.quantity !== null) : [];
  const sources = normalizeSources(input.sources);
  const allowedSources = new Map(sources.map(source => [source.id, source]));
  const evidence = Array.isArray(input.evidence) ? input.evidence.slice(0, 160).flatMap(entry => {
    if (![...inquiryFields, "targetPrice"].includes(entry?.field)) return [];
    const source = allowedSources.get(entry.sourceId);
    const quote = trim(entry.quote, 450);
    if (!source || !quote || !source.text.normalize("NFKC").includes(quote.normalize("NFKC"))) return [];
    const value = trim(entry.value);
    return value ? [{ field: entry.field, sourceId: source.id, quote, value, edited: fields[entry.field] !== value }] : [];
  }) : [];
  return { fields, items: rows, sources, evidence, reply: trim(input.reply, 6000) };
}

module.exports = {
  documentTypes,
  themes,
  languages,
  contactFields,
  sellerFields,
  productFields,
  productNumbers,
  inquiryFields,
  trim,
  pickText,
  localDate,
  numberOrNull,
  incotermCode,
  incotermPlace,
  fullIncoterm,
  contact,
  product,
  rangePriceFor,
  calculate,
  calculatePackingGroup,
  calculatePacking,
  packingIssues,
  normalizeDoc,
  exportIssues,
  findDuplicates,
  catalogueMatches,
  normalizeSources,
  normalizeInquiry,
  id: () => randomUUID(),
  businessKey,
};
