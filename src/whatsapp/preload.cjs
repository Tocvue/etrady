"use strict";

const { ipcRenderer } = require("electron");

if (process.isMainFrame) {
  const DEFAULTS = {
    enabled: false,
    autoIncoming: true,
    autoOutgoing: true,
    outgoingTarget: "auto",
  };
  const LANGUAGES = {
    zh: { name: "中文", apiCode: "ZH", local: "zh" },
    en: { name: "英语", apiCode: "EN" },
    es: { name: "西班牙语", apiCode: "ES", local: "es" },
    fr: { name: "法语", apiCode: "FR" },
    de: { name: "德语", apiCode: "DE" },
    "pt-BR": { name: "葡萄牙语（巴西）", apiCode: "PT-BR" },
    "pt-PT": { name: "葡萄牙语（葡萄牙）", apiCode: "PT-PT" },
    ar: { name: "阿拉伯语", apiCode: "AR" },
    it: { name: "意大利语", apiCode: "IT" },
    ko: { name: "韩语", apiCode: "KO" },
    ja: { name: "日语", apiCode: "JA" },
  };
  const TEXT_SELECTOR = '#main [data-testid="selectable-text"], #main .selectable-text';

  let translated = new WeakMap();
  let pending = new WeakMap();
  const historyTranslations = new Map();
  let detectedLanguages = new WeakMap();
  let settings = { ...DEFAULTS };
  let scanTimer;
  let previewNode;
  let scanning = false;
  let rescanNeeded = false;
  let drafting = false;
  let generation = 0;
  let translationNoticeShown = false;
  let activeConversation = null;
  let manualPending = null;

  const hashText = text => {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36);
  };

  function canTranslateText(text) {
    return text.length >= 2 && text.length <= 2400 && /[\p{L}]/u.test(text);
  }

  function isMostlyChinese(text) {
    const letters = [...text.matchAll(/\p{L}/gu)].length;
    const han = [...text.matchAll(/\p{Script=Han}/gu)].length;
    return han > 0 && han / Math.max(letters, 1) >= 0.3
      && !/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(text);
  }

  function languageCode(language) {
    return LANGUAGES[language]?.apiCode || String(language || "").toUpperCase();
  }

  function normalizeDetectedLanguage(language) {
    const raw = String(language || "").trim().toUpperCase().replaceAll("_", "-");
    const aliases = {
      CHINESE: "ZH", "SIMPLIFIED CHINESE": "ZH", ENGLISH: "EN", SPANISH: "ES", ESPAÑOL: "ES",
      FRENCH: "FR", FRANÇAIS: "FR", GERMAN: "DE", DEUTSCH: "DE", PORTUGUESE: "PT",
      ARABIC: "AR", ITALIAN: "IT", KOREAN: "KO", JAPANESE: "JA",
    };
    const code = aliases[raw] || raw.split("-")[0];
    if (code === "PT") return "pt-BR";
    const key = Object.entries(LANGUAGES).find(([, value]) => value.apiCode === code)?.[0];
    return key || "";
  }

  function native(type, payload = {}) {
    return ipcRenderer.invoke("wtx:bridge", { type, ...payload });
  }

  async function translate(text, targetLanguage, sourceLanguage = "auto", context = "") {
    const response = await native("translate", {
      text,
      targetLanguage: languageCode(targetLanguage),
      sourceLanguage: sourceLanguage === "auto" ? "auto" : languageCode(sourceLanguage).split("-")[0],
      context,
    });
    if (!response?.ok) throw new Error(response?.error || "翻译服务暂不可用。");
    return { text: response.text, sourceLanguage: response.sourceLanguage || "" };
  }

  function conversationHeader(main) {
    const title = main?.querySelector('header [data-testid="conversation-info-header-chat-title"], header [title]');
    return (title?.getAttribute("title") || title?.textContent || main?.querySelector("header")?.innerText || "").trim();
  }

  function currentConversationSignature() {
    const main = document.querySelector("#main");
    if (!main) return null;
    return {
      main,
      header: conversationHeader(main),
      selected: document.querySelector('#side [aria-selected="true"]') || null,
    };
  }

  function syncActiveConversation() {
    const next = currentConversationSignature();
    const prev = activeConversation;
    const changed = Boolean(
      (prev && !next) ||
      (!prev && next) ||
      (prev && next && (
        prev.main !== next.main ||
        prev.header !== next.header ||
        (prev.selected && next.selected && prev.selected !== next.selected)
      ))
    );
    if (changed) {
      generation += 1;
      manualPending = null;
      closePreview();
      translationNoticeShown = false;
    }
    activeConversation = next;
    return changed;
  }

  function findMessageElement(textNode) {
    return textNode?.closest?.("[data-testid='msg-container']") ||
      textNode?.closest?.(".message-in, .message-out") ||
      textNode?.closest?.("[data-id]") || null;
  }

  function isQuotedTextNode(node) {
    return Boolean(node?.closest?.([
      '[data-testid="quoted-message"]',
      '[data-testid*="quoted"]',
      '[data-testid*="reply"]',
      "[data-quoted-message]",
      ".quoted-message",
      ".quotedMsg",
      "button",
      '[role="button"]',
      'button[aria-label*="quoted" i]',
      'button[aria-label*="reply" i]',
      'button[aria-label*="引用" i]',
      '[role="button"][aria-label*="quoted" i]',
      '[role="button"][aria-label*="reply" i]',
      '[role="button"][aria-label*="引用" i]',
    ].join(", ")));
  }

  function inferMessageDirectionFromPosition(message, sourceNode) {
    const conversation = document.querySelector("#main");
    if (!conversation || !message || !sourceNode) return "";
    const conversationRect = conversation.getBoundingClientRect();
    if (!conversationRect.width) return "";
    let box = null;
    for (let node = sourceNode; node && node !== conversation; node = node.parentElement) {
      const rect = node.getBoundingClientRect();
      if (rect.width > 0 && rect.width < conversationRect.width * 0.94) box = rect;
      if (node === message) break;
    }
    if (!box) return "";
    const leftGap = box.left - conversationRect.left;
    const rightGap = conversationRect.right - box.right;
    if (Math.abs(leftGap - rightGap) < conversationRect.width * 0.07) return "";
    return leftGap < rightGap ? "incoming" : "outgoing";
  }

  function findMsgContainer(message, sourceNode) {
    if (sourceNode?.closest) {
      const fromSource = sourceNode.closest('[data-testid="msg-container"]');
      if (fromSource) return fromSource;
    }
    if (message?.matches?.('[data-testid="msg-container"]')) return message;
    if (message?.closest) {
      const fromAncestor = message.closest('[data-testid="msg-container"]');
      if (fromAncestor) return fromAncestor;
    }
    return message?.querySelector?.('[data-testid="msg-container"]') || null;
  }

  function inferMessageDirectionFromFlexParent(message, sourceNode) {
    const container = findMsgContainer(message, sourceNode);
    const parent = container?.parentElement;
    if (!parent || typeof window.getComputedStyle !== "function") return "";
    let style;
    try { style = window.getComputedStyle(parent); } catch { return ""; }
    if (!style) return "";
    const display = String(style.display || "").trim().toLowerCase();
    const flexDirection = String(style.flexDirection || "").trim().toLowerCase();
    const alignItems = String(style.alignItems || "").trim().toLowerCase();
    if (display !== "flex" && display !== "inline-flex") return "";
    if (flexDirection !== "column" && flexDirection !== "column-reverse") return "";
    if (alignItems === "flex-start" || alignItems === "start") return "incoming";
    if (alignItems === "flex-end" || alignItems === "end") return "outgoing";
    return "";
  }

  function messageDirection(message, sourceNode) {
    if (!message && !sourceNode) return "";
    const directionNode = sourceNode?.closest?.(".message-in, .message-out");
    if (directionNode) return directionNode.classList.contains("message-in") ? "incoming" : "outgoing";
    if (message?.matches?.(".message-in")) return "incoming";
    if (message?.matches?.(".message-out")) return "outgoing";
    const incoming = message?.querySelector?.(":scope .message-in");
    const outgoing = message?.querySelector?.(":scope .message-out");
    if (incoming && !outgoing) return "incoming";
    if (outgoing && !incoming) return "outgoing";
    const flexDirection = inferMessageDirectionFromFlexParent(message, sourceNode);
    if (flexDirection) return flexDirection;
    return inferMessageDirectionFromPosition(message, sourceNode) || "incoming";
  }

  function getMessageText(textNode) {
    if (isQuotedTextNode(textNode)) return "";
    const message = findMessageElement(textNode);
    if (!message) return "";
    const candidates = [...message.querySelectorAll('[data-testid="selectable-text"], .selectable-text')]
      .filter(node => !node.closest(".wtx-translation") && !isQuotedTextNode(node));
    const candidateSet = new Set(candidates);
    const topLevelNodes = candidates.filter(node => {
      for (let parent = node.parentElement; parent && parent !== message; parent = parent.parentElement) {
        if (candidateSet.has(parent)) return false;
      }
      return true;
    });
    const sourceNodes = topLevelNodes.length ? topLevelNodes : [textNode];
    const text = sourceNodes
      .map(node => (node.innerText || node.textContent || "").trim())
      .filter(Boolean)
      .join("\n")
      .trim();
    if (!canTranslateText(text)) return "";
    return text;
  }

  function getConversationTextNodes() {
    const seenMessages = new Set();
    return [...document.querySelectorAll(TEXT_SELECTOR)].filter(node => {
      if (node.closest(".wtx-translation") || isQuotedTextNode(node)) return false;
      const message = findMessageElement(node);
      if (!message || seenMessages.has(message) || !getMessageText(node)) return false;
      seenMessages.add(message);
      return true;
    });
  }

  function getIncomingTextNodes() {
    return getConversationTextNodes().filter(node => {
      const message = findMessageElement(node);
      return message && messageDirection(message, node) === "incoming";
    });
  }

  function showMessageTranslation(message, sourceNode, original, hash, value, targetLanguage, sourceLanguage = "", direction = "incoming", customLabel = "") {
    let card = message.querySelector(":scope > .wtx-translation");
    if (!card) {
      card = document.createElement("div");
      card.className = "wtx-translation";
      card.setAttribute("aria-live", "polite");
      message.append(card);
    }
    card.dataset.wtxHash = hash;
    card.dataset.wtxTarget = targetLanguage;
    card.dataset.wtxDirection = direction;
    if (sourceLanguage) card.dataset.wtxSourceLanguage = sourceLanguage;
    card.lang = targetLanguage;
    card.dir = targetLanguage === "ar" ? "rtl" : "auto";
    card.innerHTML = "";
    const label = document.createElement("span");
    label.className = "wtx-label";
    label.textContent = customLabel || `译文 · ${LANGUAGES[targetLanguage]?.name || targetLanguage}`;
    const body = document.createElement("span");
    body.className = "wtx-body";
    body.lang = targetLanguage;
    body.dir = targetLanguage === "ar" ? "rtl" : "auto";
    body.textContent = value;
    card.append(label, body);
    translated.set(message, { hash, targetLanguage });
    message.dataset.wtxSourceHash = hashText(original);
    if (sourceNode) sourceNode.dataset.wtxTextHash = hash;
  }

  function isAutomaticTranslationEnabled(direction) {
    return settings.enabled && (direction === "incoming" ? settings.autoIncoming : settings.autoOutgoing);
  }

  function historyKey(message, hash, direction) {
    const row = message.closest('[data-testid^="conv-msg-"], [data-id^="true_"], [data-id^="false_"], [data-id]');
    const id = row?.getAttribute("data-testid") || row?.getAttribute("data-id");
    return id ? `${id}:${direction}:${hash}` : "";
  }

  function applyHistoryTranslation(message, sourceNode, original, hash, direction, targetLanguage, result) {
    const detected = normalizeDetectedLanguage(result.sourceLanguage);
    if (detected && direction === "incoming") {
      detectedLanguages.set(message, detected);
      message.dataset.wtxSourceLanguage = detected;
      sourceNode.dataset.wtxSourceLanguage = detected;
    }
    if (result.text !== original) {
      showMessageTranslation(message, sourceNode, original, hash, result.text, targetLanguage, detected, direction);
    } else {
      message.querySelector(":scope > .wtx-translation")?.remove();
      translated.set(message, { hash, targetLanguage });
      message.dataset.wtxSourceHash = hash;
    }
  }

  function recentConversationContext(message, nodes = getConversationTextNodes()) {
    const currentIndex = message
      ? nodes.findIndex(node => findMessageElement(node) === message)
      : nodes.length;
    if (currentIndex < 0) return "";
    return nodes.slice(0, currentIndex)
      .map(node => {
        const text = getMessageText(node);
        if (!text) return "";
        const msg = findMessageElement(node);
        const direction = msg ? messageDirection(msg, node) : "";
        if (direction !== "incoming" && direction !== "outgoing") return "";
        return `${direction === "outgoing" ? "Supplier" : "Customer"}: ${text}`;
      })
      .filter(Boolean)
      .slice(-3)
      .join("\n")
      .slice(-900);
  }

  async function translateMessage(message, sourceNode, original, hash, direction, targetLanguage, stillOpen, context) {
    const old = translated.get(message);
    if (pending.get(message) === hash) return;
    if (old?.hash === hash && old.targetLanguage === targetLanguage) return;
    const key = historyKey(message, hash, direction);
    const cached = key ? historyTranslations.get(key) : null;
    if (cached?.original === original) {
      applyHistoryTranslation(message, sourceNode, original, hash, direction, targetLanguage, cached.result);
      return;
    }

    pending.set(message, hash);
    const attempt = generation;
    const canApply = () => generation === attempt && pending.get(message) === hash
      && stillOpen() && message.isConnected && Boolean(document.querySelector("#main")?.contains(message))
      && getMessageText(sourceNode) === original
      && isAutomaticTranslationEnabled(direction);
    try {
      const result = await translate(original, targetLanguage, "auto", context);
      if (!canApply()) return;
      translationNoticeShown = false;
      if (key) {
        historyTranslations.set(key, { original, result });
        if (historyTranslations.size > 512) historyTranslations.delete(historyTranslations.keys().next().value);
      }
      applyHistoryTranslation(message, sourceNode, original, hash, direction, targetLanguage, result);
    } catch (error) {
      if (!canApply()) return;
      if (!translationNoticeShown) {
        translationNoticeShown = true;
        showFloatingNotice(error?.message || "自动翻译暂不可用，请检查翻译设置后重试。", true);
      }
      translated.set(message, { hash, targetLanguage });
    } finally {
      if (pending.get(message) === hash) pending.delete(message);
    }
  }

  function scheduleScan() {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(scanMessages, 220);
  }

  async function scanMessages() {
    if (!settings.enabled || (!settings.autoIncoming && !settings.autoOutgoing) || document.hidden) return;
    if (scanning) {
      rescanNeeded = true;
      return;
    }
    syncActiveConversation();
    const openChat = document.querySelector("#main");
    if (!openChat) return;
    const title = conversationHeader(openChat);
    const attempt = generation;
    const stillOpen = () => {
      syncActiveConversation();
      return generation === attempt && !document.hidden
        && document.querySelector("#main") === openChat
        && conversationHeader(openChat) === title;
    };
    scanning = true;
    try {
      const history = getConversationTextNodes();
      for (const node of history.slice().reverse()) {
        if (!stillOpen()) break;
        if (!openChat.contains(node)) continue;
        const message = findMessageElement(node);
        const direction = message && messageDirection(message, node);
        if (!direction || !isAutomaticTranslationEnabled(direction)) continue;
        const original = getMessageText(node);
        if (!original || isMostlyChinese(original)) continue;
        const hash = hashText(original);
        if (message.dataset.wtxSourceHash !== hash) {
          delete message.dataset.wtxSourceLanguage;
          delete node.dataset.wtxSourceLanguage;
          detectedLanguages.delete(message);
        }
        if (translated.get(message)?.hash === hash) continue;
        await translateMessage(message, node, original, hash, direction, "zh", stillOpen, recentConversationContext(message, history));
      }
    } finally {
      scanning = false;
      if (rescanNeeded) {
        rescanNeeded = false;
        scheduleScan();
      }
    }
  }

  function getIncomingMessageEntries() {
    return getIncomingTextNodes().map(node => ({
      node,
      message: findMessageElement(node),
      text: getMessageText(node),
    })).filter(({ node, message, text }) => message && messageDirection(message, node) === "incoming" && text);
  }

  function getStoredDetectedLanguage(entry) {
    if (!entry?.message) return "";
    const card = entry.message.querySelector(":scope > .wtx-translation");
    return normalizeDetectedLanguage(
      detectedLanguages.get(entry.message) ||
      entry.message.dataset.wtxSourceLanguage ||
      card?.dataset.wtxSourceLanguage ||
      entry.node.dataset.wtxSourceLanguage
    );
  }

  async function resolveOutgoingLanguage() {
    if (settings.outgoingTarget && settings.outgoingTarget !== "auto") return settings.outgoingTarget;
    const incoming = getIncomingMessageEntries();
    const latest = incoming.at(-1);
    if (!latest) return "en";
    const storedLanguage = getStoredDetectedLanguage(latest);
    if (storedLanguage) return storedLanguage;

    const previousLanguage = incoming.slice(0, -1).reverse()
      .map(entry => getStoredDetectedLanguage(entry))
      .find(Boolean) || "";
    if (previousLanguage && latest.text.length <= 4) return previousLanguage;

    let response;
    try {
      response = await native("detectLanguage", {
        text: latest.text,
        context: recentConversationContext(latest.message),
      });
    } catch (error) {
      if (previousLanguage) return previousLanguage;
      throw error;
    }
    if (!response?.ok) {
      if (previousLanguage) return previousLanguage;
      throw new Error(response?.error || "无法识别客户语言，请手动选择回复语言。");
    }
    const detected = normalizeDetectedLanguage(response.sourceLanguage);
    if (detected) {
      detectedLanguages.set(latest.message, detected);
      latest.message.dataset.wtxSourceLanguage = detected;
      latest.node.dataset.wtxSourceLanguage = detected;
      const card = latest.message.querySelector(":scope > .wtx-translation");
      if (card) card.dataset.wtxSourceLanguage = detected;
      return detected;
    }
    return previousLanguage || "en";
  }

  function captureSelection() {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
    const text = selection.toString().trim();
    const main = document.querySelector("#main");
    const range = selection.getRangeAt(0);
    if (!text || text.length > 24_000 || !main || !main.contains(range.commonAncestorContainer)) return null;
    const lines = [];
    for (const node of getConversationTextNodes()) {
      if (!range.intersectsNode(node)) continue;
      const textRange = document.createRange();
      textRange.selectNodeContents(node);
      if (range.compareBoundaryPoints(Range.START_TO_START, textRange) > 0) textRange.setStart(range.startContainer, range.startOffset);
      if (range.compareBoundaryPoints(Range.END_TO_END, textRange) < 0) textRange.setEnd(range.endContainer, range.endOffset);
      const line = textRange.toString().trim();
      if (line) lines.push(line);
    }
    const anchorEl = selection.anchorNode?.nodeType === Node.ELEMENT_NODE ? selection.anchorNode : selection.anchorNode?.parentElement;
    if (lines.length) return { text: lines.join("\n"), node: anchorEl };
    if (anchorEl && main.contains(anchorEl)) return { text, node: anchorEl };
    return null;
  }

  function collectVisibleConversationText() {
    const main = document.querySelector("#main");
    if (!main) return "";
    const contactName = conversationHeader(main).split("\n")[0]?.trim() || "";
    const nodes = getConversationTextNodes();
    if (!nodes.length) return "";
    const lines = [];
    if (contactName) lines.push(`Contact: ${contactName}`);
    for (const node of nodes.slice(-20)) {
      const msg = findMessageElement(node);
      const dir = msg ? messageDirection(msg, node) : "incoming";
      const text = getMessageText(node);
      if (text) lines.push(dir === "outgoing" ? `[Supplier] ${text}` : text);
    }
    return lines.join("\n").slice(0, 24_000);
  }

  function showFloatingNotice(message, bad) {
    document.querySelector("#wtx-notice")?.remove();
    const notice = document.createElement("div");
    notice.id = "wtx-notice";
    notice.className = bad ? "wtx-error" : "";
    notice.textContent = message;
    document.body.append(notice);
    setTimeout(() => notice.remove(), 4500);
  }

  function findComposer() {
    const selectors = [
      '#main footer [contenteditable="true"][role="textbox"]',
      '#main footer [contenteditable="true"]',
      '#main [data-testid="conversation-compose-box-input"]',
    ];
    for (const selector of selectors) {
      const candidates = [...document.querySelectorAll(selector)];
      const found = candidates.find(node => node.isContentEditable && node.getClientRects().length);
      if (found) return found;
    }
    return null;
  }

  function closePreview() {
    previewNode?.remove();
    previewNode = null;
  }

  function textFromComposer(composer) {
    return (composer.innerText || composer.textContent || "").trim();
  }

  function composerHasCommittedText(composer, expectedText) {
    if (textFromComposer(composer) !== expectedText) return false;
    const lexicalNodes = [...composer.querySelectorAll('[data-lexical-text="true"]')];
    if (!lexicalNodes.length) return true;
    const committed = lexicalNodes.map(node => node.textContent || "").join("");
    const normalize = text => text.replace(/[\r\n]/g, "").trim();
    return normalize(committed) === normalize(expectedText);
  }

  function selectComposerText(composer, expectedText) {
    composer.focus({ preventScroll: true });
    const selection = window.getSelection();
    if (!selection || (document.activeElement !== composer && !composer.contains(document.activeElement))) {
      return false;
    }
    const withoutWhitespace = text => text.replace(/\s/g, "");
    const expectedCompact = withoutWhitespace(expectedText);
    const matchesSelection = () => !selection.isCollapsed && (
      withoutWhitespace(selection.toString?.() || "") === expectedCompact
      || (selection.rangeCount > 0 && withoutWhitespace(selection.getRangeAt(0).toString()) === expectedCompact)
    );

    const walker = document.createTreeWalker(composer, NodeFilter.SHOW_TEXT);
    const first = walker.nextNode();
    if (first) {
      let last = first;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) last = node;
      const range = document.createRange();
      range.setStart(first, 0);
      range.setEnd(last, last.length);
      if (withoutWhitespace(range.toString()) === expectedCompact) {
        selection.removeAllRanges();
        selection.addRange(range);
        if (matchesSelection()) return true;
      }
    }

    const fullRange = document.createRange();
    if (typeof fullRange.selectNodeContents === "function") {
      fullRange.selectNodeContents(composer);
      selection.removeAllRanges();
      selection.addRange(fullRange);
      if (matchesSelection()) return true;
    }

    try {
      document.execCommand("selectAll", false);
      if (matchesSelection()) return true;
    } catch {}
    return false;
  }

  function pasteIntoComposer(composer, text) {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", text);
    composer.dispatchEvent(new ClipboardEvent("paste", {
      bubbles: true,
      cancelable: true,
      clipboardData,
    }));
  }

  function dispatchBeforeInput(composer, inputType, data = null) {
    if (typeof InputEvent !== "function") return;
    const init = { bubbles: true, cancelable: true, inputType };
    if (data !== null) init.data = data;
    composer.dispatchEvent(new InputEvent("beforeinput", init));
  }

  function includesOurAppendedEdit(current, original, translation) {
    return (current.startsWith(original) && current.slice(original.length).trim() === translation)
      || (current.endsWith(original) && current.slice(0, -original.length).trim() === translation);
  }

  async function replaceComposerText(composer, originalText, translatedText, canEditConversation) {
    const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));

    composer.focus({ preventScroll: true });
    await nextFrame();
    if (!canEditConversation()) return false;

    if (selectComposerText(composer, originalText)) {
      try { pasteIntoComposer(composer, translatedText); } catch {}
      await nextFrame();
      if (!canEditConversation()) return false;
      if (composerHasCommittedText(composer, translatedText)) return true;
    }

    if (textFromComposer(composer) === originalText && selectComposerText(composer, originalText)) {
      try { dispatchBeforeInput(composer, "insertText", translatedText); } catch {}
      await nextFrame();
      if (!canEditConversation()) return false;
      if (composerHasCommittedText(composer, translatedText)) return true;
    }

    if (textFromComposer(composer) === originalText && selectComposerText(composer, originalText)) {
      try { document.execCommand("insertText", false, translatedText); } catch {}
      await nextFrame();
      if (!canEditConversation()) return false;
      if (composerHasCommittedText(composer, translatedText)) return true;
    }

    const current = textFromComposer(composer);
    if (current && current !== originalText && current !== translatedText
      && !includesOurAppendedEdit(current, originalText, translatedText)) return false;

    if (current) {
      if (!selectComposerText(composer, current)) return false;
      try { document.execCommand("delete"); } catch {}
      await nextFrame();
      if (!canEditConversation()) return false;
      if (textFromComposer(composer) && selectComposerText(composer, textFromComposer(composer))) {
        try { dispatchBeforeInput(composer, "deleteContentBackward"); } catch {}
        await nextFrame();
      }
      if (!canEditConversation() || textFromComposer(composer)) return false;
    }

    composer.focus({ preventScroll: true });
    if (document.activeElement === composer || composer.contains(document.activeElement)) {
      try { pasteIntoComposer(composer, translatedText); } catch {}
      await nextFrame();
      if (!canEditConversation()) return false;
      if (composerHasCommittedText(composer, translatedText)) return true;
      if (!textFromComposer(composer)) {
        try { dispatchBeforeInput(composer, "insertText", translatedText); } catch {}
        await nextFrame();
        if (!canEditConversation()) return false;
        if (composerHasCommittedText(composer, translatedText)) return true;
      }
      if (!textFromComposer(composer)) {
        try { document.execCommand("insertText", false, translatedText); } catch {}
        await nextFrame();
        if (!canEditConversation()) return false;
        if (composerHasCommittedText(composer, translatedText)) return true;
      }
    }

    if (!textFromComposer(composer) && (document.activeElement === composer || composer.contains(document.activeElement))) {
      try { pasteIntoComposer(composer, originalText); } catch {}
      await nextFrame();
      if (canEditConversation() && !textFromComposer(composer)) {
        try { document.execCommand("insertText", false, originalText); } catch {}
      }
    }
    return false;
  }

  function conversationSnapshot(composer) {
    const main = composer.closest("#main");
    return {
      composer,
      main,
      name: conversationHeader(main),
      selected: document.querySelector('#side [aria-selected="true"]') || null,
      lastMessage: getConversationTextNodes().at(-1) || null,
      generation,
    };
  }

  function isSameConversation(snapshot) {
    syncActiveConversation();
    const composer = findComposer();
    if (!composer || composer !== snapshot.composer) return false;
    if (generation !== snapshot.generation) return false;
    const current = conversationSnapshot(composer);
    return current.main === snapshot.main
      && current.name === snapshot.name
      && (!snapshot.selected || !current.selected || current.selected === snapshot.selected)
      && (!snapshot.lastMessage || snapshot.lastMessage.isConnected);
  }

  function isSameDraft(snapshot, original) {
    return isSameConversation(snapshot) && textFromComposer(snapshot.composer) === original;
  }

  function makePreview(original, translatedText, targetLanguage, snapshot) {
    closePreview();
    const panel = document.createElement("section");
    panel.id = "wtx-preview";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", `${LANGUAGES[targetLanguage]?.name || targetLanguage}翻译预览`);
    const heading = document.createElement("div");
    heading.className = "wtx-preview-heading";
    heading.textContent = `${LANGUAGES[targetLanguage]?.name || targetLanguage}预览`;
    const source = document.createElement("div");
    source.className = "wtx-preview-source";
    source.textContent = original;
    const result = document.createElement("div");
    result.className = "wtx-preview-result";
    result.textContent = translatedText;
    result.lang = targetLanguage;
    result.dir = targetLanguage === "ar" ? "rtl" : "auto";
    const actions = document.createElement("div");
    actions.className = "wtx-preview-actions";
    const insert = document.createElement("button");
    insert.type = "button";
    insert.id = "wtx-replace-btn";
    insert.textContent = "替换输入内容";
    insert.addEventListener("click", async () => {
      const composer = findComposer();
      if (!composer || !isSameDraft(snapshot, original)) {
        showFloatingNotice("输入内容已变化，请重新翻译，避免覆盖新草稿。", true);
        return;
      }
      insert.disabled = true;
      try {
        if (!await replaceComposerText(composer, original, translatedText, () => isSameConversation(snapshot))) {
          showFloatingNotice("无法确认回填成功。请检查当前草稿，或点「复制译文」后手动粘贴。", true);
          return;
        }
      } catch {
        showFloatingNotice("无法回填。请检查当前草稿，或复制译文后手动粘贴。", true);
        return;
      } finally {
        insert.disabled = false;
      }
      closePreview();
      showFloatingNotice("译文已放入草稿，请检查后自行发送。", false);
    });
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "wtx-secondary";
    copy.textContent = "复制译文";
    copy.addEventListener("click", async () => {
      try {
        const response = await native("copy", { text: translatedText });
        if (!response?.ok) throw new Error("Copy failed");
        showFloatingNotice("译文已复制，可以粘贴到输入框。", false);
      } catch {
        showFloatingNotice("无法访问剪贴板，请手动复制预览文字。", true);
      }
    });
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "wtx-secondary";
    cancel.textContent = "取消";
    cancel.addEventListener("click", closePreview);
    actions.append(insert, copy, cancel);
    panel.append(heading, source, result, actions);
    document.body.append(panel);
    previewNode = panel;
  }

  async function translateComposer() {
    if (drafting) return;
    const composer = findComposer();
    const original = composer ? textFromComposer(composer) : "";
    if (!original) {
      showFloatingNotice("请先在 WhatsApp 输入框里输入草稿。", true);
      return;
    }
    syncActiveConversation();
    const snapshot = conversationSnapshot(composer);
    const context = recentConversationContext(null);
    const attempt = generation;
    drafting = true;
    closePreview();
    showFloatingNotice("正在翻译草稿…", false);
    try {
      const targetLanguage = await resolveOutgoingLanguage();
      if (!targetLanguage) {
        showFloatingNotice("尚未检测到客户语言。请在设置中选择回复语言。", true);
        return;
      }
      if (generation !== attempt || !isSameDraft(snapshot, original)) {
        showFloatingNotice("聊天或草稿已变化，请重新翻译。", true);
        return;
      }
      const result = await translate(original, targetLanguage, "zh", context);
      if (generation !== attempt || !isSameDraft(snapshot, original)) {
        showFloatingNotice("聊天或草稿已变化，请重新翻译。", true);
      } else if (result.text === original) {
        showFloatingNotice(`这段文字已是${LANGUAGES[targetLanguage]?.name || "目标语言"}。`, false);
      } else {
        document.querySelector("#wtx-notice")?.remove();
        makePreview(original, result.text, targetLanguage, snapshot);
      }
    } catch (error) {
      showFloatingNotice(error?.message || "草稿翻译失败，请重试。", true);
    } finally {
      drafting = false;
    }
  }

  async function refreshSettings() {
    const res = await native("settings");
    const next = { ...DEFAULTS, ...(res || {}) };
    if (settings.enabled !== next.enabled || settings.autoIncoming !== next.autoIncoming
      || settings.autoOutgoing !== next.autoOutgoing) {
      generation += 1;
      pending = new WeakMap();
      translated = new WeakMap();
      document.querySelectorAll(".wtx-translation").forEach(node => node.remove());
      translationNoticeShown = false;
      if (!next.enabled) historyTranslations.clear();
    }
    if (settings.outgoingTarget !== next.outgoingTarget || settings.enabled !== next.enabled) {
      generation += 1;
      closePreview();
    }
    settings = next;
    scheduleScan();
  }

  ipcRenderer.on("wtx:settings-changed", () => {
    void refreshSettings();
  });

  ipcRenderer.on("wtx:translate-draft", () => {
    void translateComposer();
  });

  ipcRenderer.on("wtx:capture", (_event, { id, kind, fallbackToConversation }) => {
    syncActiveConversation();
    manualPending = null;
    let text = "";
    if (kind === "draft") {
      const composer = findComposer();
      if (composer) {
        text = textFromComposer(composer);
        manualPending = { id, kind, original: text, snapshot: conversationSnapshot(composer), resolveTarget: null };
      }
    } else {
      const selection = captureSelection();
      if (selection) {
        text = selection.text;
        if (kind === "selected") manualPending = { id, kind, node: selection.node, generation };
      } else if (kind === "collect" && fallbackToConversation) {
        text = collectVisibleConversationText();
      }
    }
    ipcRenderer.send("wtx:captured", { id, text: text.slice(0, 24_000) });
  });

  ipcRenderer.on("wtx:result", async (_event, { id, translation, target }) => {
    syncActiveConversation();
    if (manualPending?.id !== id) return;
    const job = manualPending;
    manualPending = null;
    let resolvedTarget = target;
    if (job.kind === "draft" && (!resolvedTarget || resolvedTarget === "auto")) {
      try { resolvedTarget = await resolveOutgoingLanguage(); } catch { resolvedTarget = "en"; }
    }
    if (job.kind === "draft" && isSameDraft(job.snapshot, job.original)) {
      makePreview(job.original, translation, resolvedTarget || "en", job.snapshot);
    } else if (job.kind === "selected" && job.generation === generation) {
      const message = findMessageElement(job.node);
      if (message?.isConnected && document.querySelector("#main")?.contains(message)) {
        showMessageTranslation(message, job.node, "", "manual", translation, resolvedTarget || "zh", "", "incoming", "所选文字译文");
      }
    } else {
      showFloatingNotice("聊天或草稿已变化，请重新翻译。", true);
    }
  });

  const startObserver = () => {
    if (!document.documentElement) {
      window.addEventListener("DOMContentLoaded", startObserver, { once: true });
      return;
    }
    const observer = new MutationObserver(mutations => {
      const external = mutations.some(m => {
        if (!(m.target instanceof Element)) return true;
        if (m.target.closest(".wtx-translation, #wtx-preview, #wtx-notice")) return false;
        if (m.type === "childList") {
          const changed = [...m.addedNodes, ...m.removedNodes];
          if (changed.length > 0 && changed.every(n => n instanceof Element && n.matches(".wtx-translation, #wtx-preview, #wtx-notice"))) {
            return false;
          }
        }
        return true;
      });
      if (external) {
        syncActiveConversation();
        scheduleScan();
      }
    });
    observer.observe(document.documentElement, {
      childList: true,
      characterData: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-selected", "title"],
    });
    document.addEventListener("visibilitychange", scheduleScan);
    syncActiveConversation();
    void refreshSettings();
  };

  startObserver();
}
