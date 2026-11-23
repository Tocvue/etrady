"use strict";

const path = require("node:path");
const { TextDecoder } = require("node:util");
const { XMLParser } = require("fast-xml-parser");
const yauzl = require("yauzl");

const perFileLimit = 15 * 1024 * 1024;
const supported = new Set([".txt", ".csv", ".tsv", ".eml", ".html", ".htm", ".pdf", ".docx", ".xlsx"]);
const blocks = new Set(["address", "article", "br", "dd", "div", "dl", "dt", "footer", "h1", "h2", "h3", "header", "li", "main", "p", "section", "tr"]);
const skip = new Set(["script", "style", "svg", "template", "noscript", "iframe", "title"]);
const clean = text => String(text || "").replace(/\0/g, "").replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
const textDecoder = bytes => {
  bytes = Buffer.from(bytes);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return new TextDecoder("windows-1252").decode(bytes); }
};

async function htmlContent(html, includeBusiness = false) {
  const { parse } = await import("parse5");
  const root = parse(html);
  const business = [];
  const visit = (node, depth) => {
    if (depth > 90 || node.attrs?.some(attr => attr.name === "hidden" || (attr.name === "aria-hidden" && attr.value === "true"))) return "";
    if (includeBusiness && node.nodeName === "script" && node.attrs?.some(attr => attr.name === "type" && attr.value === "application/ld+json")) {
      try {
        const data = JSON.parse(node.childNodes?.[0]?.value?.slice(0, 120_000) || "");
        const collect = (object, nesting = 0) => {
          if (nesting > 6 || !object || business.length >= 5) return;
          if (Array.isArray(object)) return object.slice(0, 40).forEach(row => collect(row, nesting + 1));
          if (typeof object !== "object") return;
          if (object["@graph"]) collect(object["@graph"], nesting + 1);
          const type = [object["@type"]].flat().join(" ");
          if (/(?:Organization|Corporation|LocalBusiness|Store|Company)/i.test(type)) business.push(object);
        };
        collect(data);
      } catch {}
    }
    if (skip.has(node.nodeName)) return "";
    if (node.nodeName === "#text") return node.value.replace(/[ \t\r\n]+/g, " ");
    const inside = (node.childNodes || []).map(child => visit(child, depth + 1)).join("");
    return blocks.has(node.nodeName) ? "\n" + inside + "\n" : node.nodeName === "td" || node.nodeName === "th" ? inside + "  " : inside;
  };
  const body = visit(root, 0);
  const schema = business.map(entity => {
    const location = typeof entity.address === "object" ? entity.address || {} : {};
    return [
      ["Company", entity.legalName || entity.name], ["Website", entity.url], ["Email", entity.email],
      ["Phone", entity.telephone], ["Registration number", entity.vatID || entity.taxID],
      ["Country", location.addressCountry], ["Address", [location.streetAddress, location.addressLocality, location.postalCode].filter(value => typeof value === "string").join(", ")],
    ].filter(([, value]) => typeof value === "string" && value && value.length < 800).map(([key, value]) => key + ": " + value).join("\n");
  }).join("\n\n");
  return clean([schema, body].filter(Boolean).join("\n\n"));
}

async function readZip(bytes, included) {
  const zip = await yauzl.fromBufferPromise(Buffer.from(bytes), { validateEntrySizes: true, strictFileNames: true });
  const files = new Map();
  let size = 0;
  let count = 0;
  try {
    for await (const entry of zip.eachEntry()) {
      if (++count > 5000) throw new Error("压缩文档包含过多文件。");
      if (!included.test(entry.fileName)) continue;
      size += entry.uncompressedSize;
      if (size > 18 * 1024 * 1024 || entry.uncompressedSize > 8 * 1024 * 1024) throw new Error("Office 文档解压后过大。");
      const stream = await zip.openReadStreamPromise(entry);
      const chunks = [];
      for await (const chunk of stream) chunks.push(chunk);
      files.set(entry.fileName, Buffer.concat(chunks).toString("utf8"));
    }
  } finally {
    if (zip.isOpen) zip.close();
  }
  return files;
}

const xml = new XMLParser({ removeNSPrefix: true, ignoreAttributes: false, parseTagValue: false, processEntities: { enabled: true, maxTotalExpansions: 1000, maxEntityCount: 20, maxExpandedLength: 100000 } });
const array = value => value == null ? [] : Array.isArray(value) ? value : [value];
const xmlText = obj => typeof obj === "string" ? obj : typeof obj?.["#text"] === "string" ? obj["#text"] : "";
function parseXml(text) {
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error("Office 文件包含不受支持的 XML 声明。");
  return xml.parse(text);
}
const getOfficeRuns = node => array(node.r).map(run => array(run?.t).map(xmlText).join("")).join("");

async function office(bytes, extension) {
  if (extension === ".docx") {
    const files = await readZip(bytes, /^word\/document\.xml$/);
    if (!files.has("word/document.xml")) throw new Error("无效的 DOCX 文档。");
    const body = parseXml(files.get("word/document.xml"))?.document?.body || {};
    const paragraphs = array(body.p).map(node => getOfficeRuns(node) || xmlText(node));
    const tables = array(body.tbl).flatMap(table => array(table.tr).map(row => array(row.tc).map(cell => array(cell.p).map(getOfficeRuns).join(" ")).join(" | ")));
    return clean(paragraphs.concat(tables).join("\n"));
  }
  const files = await readZip(bytes, /^xl\/(?:sharedStrings\.xml|worksheets\/sheet\d+\.xml)$/);
  const sharedXml = files.get("xl/sharedStrings.xml");
  const shared = sharedXml ? array(parseXml(sharedXml)?.sst?.si).map(item => xmlText(item?.t) || getOfficeRuns(item)) : [];
  const sheets = [];
  for (const [name, data] of files) {
    if (!name.includes("/worksheets/")) continue;
    const rows = array(parseXml(data)?.worksheet?.sheetData?.row).slice(0, 1800);
    const cellsByRow = rows.map(row => array(row?.c).slice(0, 50).map(cell => {
      if (cell?.["@_t"] === "s") return shared[Number(xmlText(cell?.v))] || "";
      if (cell?.["@_t"] === "inlineStr") return xmlText(cell?.is?.t) || getOfficeRuns(cell.is || {});
      return xmlText(cell?.v);
    }).filter(Boolean).join(" | "));
    sheets.push(name.split("/").at(-1) + "\n" + cellsByRow.join("\n"));
  }
  return clean(sheets.join("\n\n"));
}

async function documentText(bytes, extension) {
  if ([".txt", ".csv", ".tsv"].includes(extension)) return { text: clean(textDecoder(bytes)) };
  if ([".html", ".htm"].includes(extension)) return { text: await htmlContent(textDecoder(bytes)) };
  if ([".docx", ".xlsx"].includes(extension)) return { text: await office(bytes, extension) };
  if (extension === ".pdf") {
    const { getDocumentProxy } = await import("unpdf");
    const doc = await getDocumentProxy(Uint8Array.from(bytes), { isEvalSupported: false, disableFontFace: true, useSystemFonts: false });
    try {
      const pages = [];
      for (let page = 1; page <= Math.min(doc.numPages, 45); page++) {
        const content = await (await doc.getPage(page)).getTextContent();
        const text = content.items.map(item => (item.str || "") + (item.hasEOL ? "\n" : " ")).join("");
        if (text.trim()) pages.push("[PDF page " + page + "]\n" + text);
      }
      return { text: clean(pages.join("\n\n")), truncated: doc.numPages > 45 };
    } finally {
      await doc.destroy?.();
      await doc.cleanup?.();
    }
  }
  return { text: "" };
}

async function extractFiles(files) {
  const sources = [];
  const warnings = [];
  const add = (name, kind, text, parent = "") => {
    text = clean(text);
    if (text.length > 50_000) warnings.push(name + "只载入前 50,000 字符。");
    if (text) sources.push({ kind, label: name, text: text.slice(0, 50_000), parent });
    else warnings.push(name + "没有可提取的文字。扫描件和图片可先 OCR 再导入。");
  };
  const parseOne = async (name, content, kind, parent = "") => {
    const extension = path.extname(name).toLowerCase();
    if (!supported.has(extension) || extension === ".eml" && parent) {
      warnings.push("未读取附件 " + name + "，格式暂未支持。");
      return;
    }
    if (content.byteLength > perFileLimit) throw new Error("文件超过 15 MB。");
    if (extension === ".eml") {
      const { default: PostalMime } = await import("postal-mime");
      const mail = await PostalMime.parse(content, { maxNestingDepth: 20, maxHeadersSize: 128_000 });
      const from = mail.from?.address ? "From: " + [mail.from.name, "<" + mail.from.address + ">"].filter(Boolean).join(" ") : "";
      const subject = mail.subject ? "Subject: " + mail.subject : "";
      const body = mail.text || await htmlContent(mail.html || "");
      add(name, "mail", [from, subject, body].filter(Boolean).join("\n"));
      for (const attachment of (mail.attachments || []).slice(0, 12)) {
        const label = attachment.filename || "未命名附件";
        try { await parseOne(label, attachment.content, "attachment", name); } catch (error) { warnings.push(label + "读取失败：" + error.message); }
      }
      if (mail.attachments?.length > 12) warnings.push(name + "只检查前 12 个附件。");
      return;
    }
    const output = await documentText(content, extension);
    add(name, kind, output.text, parent);
    if (output.truncated) warnings.push(name + "只读取前 45 页。");
  };
  for (const file of files) {
    try {
      await parseOne(file.name, file.content, "attachment");
    } catch (error) {
      warnings.push(file.name + "读取失败：" + error.message);
    }
  }
  return { sources, warnings };
}

module.exports = { extractFiles, htmlContent, perFileLimit };

