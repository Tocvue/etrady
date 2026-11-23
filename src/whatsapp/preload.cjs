const { ipcRenderer } = require("electron");

if (process.isMainFrame) {
  const TEXT_SELECTOR = '#main [data-testid="selectable-text"], #main .selectable-text';
  const LANGUAGES = Object.fromEntries([
    ["zh", "中文"], ["en", "英语"], ["es", "西班牙语"], ["fr", "法语"], ["de", "德语"], ["ar", "阿拉伯语"],
    ["pt-BR", "葡语（巴西）"], ["pt-PT", "葡语（葡萄牙）"], ["it", "意大利语"], ["ko", "韩语"], ["ja", "日语"],
  ].map(([key, name]) => [key, { name }]));
  let previewNode;
  let activeConversation;
  let generation = 0;
  let pending;

  function conversationHeader(main) {
    return (main?.querySelector("header [title]")?.getAttribute("title") || main?.querySelector("header")?.innerText || "").trim();
  }

  function syncActiveConversation() {
    const main = document.querySelector("#main");
    const header = conversationHeader(main);
    const current = activeConversation;
    if (!current || current.main !== main || current.header !== header) {
      activeConversation = { main, header };
      generation += 1;
      pending = null;
      closePreview();
    }
  }

  function getConversationTextNodes() {
    const seen = new Set();
    return [...document.querySelectorAll(TEXT_SELECTOR)].filter(node => {
      const message = findMessageElement(node);
      if (!message || seen.has(message) || isQuotedTextNode(node) || node.closest(".wtx-translation") || !node.getClientRects().length) return false;
      seen.add(message);
      return true;
    });
  }

  function captureSelection() {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
    const text = selection.toString().trim();
    const main = document.querySelector("#main");
    const range = selection.getRangeAt(0);
    if (!text || text.length > 24_000 || !main || !main.contains(range.commonAncestorContainer)) return null;
    if ([selection.anchorNode, selection.focusNode].some(node => {
      const el = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
      return !el || !el.closest('[data-testid="selectable-text"], .selectable-text') || el.closest(".wtx-translation") || isQuotedTextNode(el);
    })) return null;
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
    return lines.length ? { text: lines.join("\n"), node: selection.anchorNode.parentElement } : null;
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

  function native(type, payload) {
    return type === "copy" ? ipcRenderer.invoke("wtx:copy", payload.text) : Promise.resolve({ ok: false });
  }

  function showSelectedTranslation(anchor, translation, target) {
    const message = findMessageElement(anchor);
    if (!message?.isConnected || !document.querySelector("#main")?.contains(message)) return;
    const card = document.createElement("div");
    card.className = "wtx-translation";
    const label = document.createElement("span");
    label.className = "wtx-label";
    label.textContent = "所选文字译文";
    const value = document.createElement("span");
    value.lang = target;
    value.dir = "auto";
    value.textContent = translation;
    card.append(label, value);
    message.querySelector(":scope > .wtx-translation")?.remove();
    message.append(card);
  }

  ipcRenderer.on("wtx:capture", (_event, { id, kind }) => {
    syncActiveConversation();
    pending = null;
    let text = "";
    if (kind === "draft") {
      const composer = findComposer();
      if (composer) {
        text = textFromComposer(composer);
        pending = { id, kind, original: text, snapshot: conversationSnapshot(composer) };
      }
    } else {
      const selection = captureSelection();
      if (selection) {
        text = selection.text;
        if (kind === "selected") pending = { id, kind, node: selection.node, generation };
      }
    }
    ipcRenderer.send("wtx:captured", { id, text: text.slice(0, 24_000) });
  });

  ipcRenderer.on("wtx:result", (_event, { id, translation, target }) => {
    syncActiveConversation();
    if (pending?.id !== id) return;
    const job = pending;
    pending = null;
    if (job.kind === "draft" && isSameDraft(job.snapshot, job.original)) {
      makePreview(job.original, translation, target, job.snapshot);
    } else if (job.kind === "selected" && job.generation === generation) {
      showSelectedTranslation(job.node, translation, target);
    } else {
      showFloatingNotice("聊天或草稿已变化，请重新翻译。", true);
    }
  });

  function findMessageElement(textNode) {
    return textNode.closest("[data-testid='msg-container']") ||
      textNode.closest(".message-in, .message-out") ||
      textNode.closest("[data-id]");
  }

  function isQuotedTextNode(node) {
    return Boolean(node?.closest([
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

  function findComposer() {
    const selectors = [
      '#main footer [contenteditable="true"][role="textbox"]',
      '#main footer [contenteditable="true"]',
      '#main [data-testid="conversation-compose-box-input"]',
    ];
    for (const selector of selectors) {
      const candidates = [...document.querySelectorAll(selector)];
      const found = candidates.find((node) => node.isContentEditable && node.getClientRects().length);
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
    const committed = lexicalNodes.map((node) => node.textContent || "").join("");
    const normalize = (text) => text.replace(/[\r\n]/g, "").trim();
    return lexicalNodes.length > 0 && normalize(committed) === normalize(expectedText);
  }

  function selectComposerText(composer, expectedText) {
    composer.focus({ preventScroll: true });
    const selection = window.getSelection();
    if (!selection || (document.activeElement !== composer && !composer.contains(document.activeElement))) {
      return false;
    }

    const withoutWhitespace = (text) => text.replace(/\s/g, "");
    const expectedCompact = withoutWhitespace(expectedText);
    const matchesSelection = () => !selection.isCollapsed && (
      withoutWhitespace(selection.toString?.() || "") === expectedCompact
      || (selection.rangeCount > 0 && withoutWhitespace(selection.getRangeAt(0).toString()) === expectedCompact)
    );

    // Try exact text-node range first, then full element contents for Chromium/Lexical normalization.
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
    const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

    composer.focus({ preventScroll: true });
    await nextFrame();
    if (!canEditConversation()) return false;

    // 1. Chromium/Lexical primary path: plain-text paste over selected draft (matches desktop Chrome extension).
    if (selectComposerText(composer, originalText)) {
      try { pasteIntoComposer(composer, translatedText); } catch {}
      await nextFrame();
      if (!canEditConversation()) return false;
      if (composerHasCommittedText(composer, translatedText)) return true;
    }

    // 2. Chromium/Lexical beforeinput insertText over selected draft.
    if (textFromComposer(composer) === originalText && selectComposerText(composer, originalText)) {
      try { dispatchBeforeInput(composer, "insertText", translatedText); } catch {}
      await nextFrame();
      if (!canEditConversation()) return false;
      if (composerHasCommittedText(composer, translatedText)) return true;
    }

    // 3. Browser-native execCommand insertText over selected draft.
    if (textFromComposer(composer) === originalText && selectComposerText(composer, originalText)) {
      try { document.execCommand("insertText", false, translatedText); } catch {}
      await nextFrame();
      if (!canEditConversation()) return false;
      if (composerHasCommittedText(composer, translatedText)) return true;
    }

    const current = textFromComposer(composer);
    if (current && current !== originalText && current !== translatedText
      && !includesOurAppendedEdit(current, originalText, translatedText)) return false;

    // 4. Explicit clear-then-insert fallback (also cleans up any appended paste).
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
    insert.textContent = "替换输入内容";
    insert.addEventListener("click", async event => {
      if (!event.isTrusted) return;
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
    copy.addEventListener("click", async event => {
      if (!event.isTrusted) return;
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


}
