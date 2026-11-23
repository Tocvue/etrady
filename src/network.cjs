"use strict";

const https = require("node:https");
const http = require("node:http");
const dns = require("node:dns/promises");
const { isIP } = require("node:net");
const ipaddr = require("ipaddr.js");

function validateURL(raw, local = false) {
  let url;
  try { url = new URL(raw); } catch { throw new Error("地址格式无效。"); }
  if (url.username || url.password || url.hash || !url.hostname) throw new Error("请填写不含凭据的地址。");
  const bare = url.hostname.replace(/^\[|\]$/g, "");
  if (local) {
    if (!["http:", "https:"].includes(url.protocol) || !["127.0.0.1", "[::1]"].includes(url.hostname)) {
      throw new Error("本地模型须使用 127.0.0.1 或 [::1]。");
    }
  } else {
    if (url.protocol !== "https:" || (url.port && url.port !== "443")) {
      throw new Error("请选择公开的 HTTPS 地址。");
    }
    if (isIP(bare)) {
      let range = "";
      try { range = ipaddr.process(bare).range(); } catch { range = ""; }
      if (range !== "unicast") {
        throw new Error("地址解析到了保留或非公开网络，请选择公开的 HTTPS 地址。");
      }
    } else if (
      !url.hostname.includes(".") ||
      /(?:^|\.)(?:local|localhost|localdomain|lan|internal|home|home\.arpa|test|invalid)$/i.test(url.hostname)
    ) {
      throw new Error("请选择公开的 HTTPS 地址。");
    }
  }
  return url;
}

async function publicAddress(hostname, signal) {
  signal.throwIfAborted();
  const bare = hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(bare) ? [{ address: bare, family: isIP(bare) }] : await new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    dns.lookup(bare, { all: true }).then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
  if (!addresses.length || addresses.some(item => ipaddr.process(item.address).range() !== "unicast")) throw new Error("地址解析到了保留或非公开网络。");
  return addresses.find(item => item.family === 4) || addresses[0];
}

async function request(raw, { local = false, method = "GET", headers = {}, body, maxBytes = 1_000_000, timeout = 25_000 } = {}) {
  const url = validateURL(raw, local);
  const signal = AbortSignal.timeout(timeout);
  const target = local ? null : await publicAddress(url.hostname, signal);
  return new Promise((resolve, reject) => {
    const agent = url.protocol === "https:" ? https : http;
    const opts = { method, signal, headers: { "Accept-Encoding": "identity", ...headers }, agent: false };
    if (target) opts.lookup = (_name, options, callback) => {
      if (options.all) callback(null, [target]);
      else callback(null, target.address, target.family);
    };
    const req = agent.request(url, opts, res => {
      if (Number(res.headers["content-length"] || 0) > maxBytes) {
        res.destroy();
        reject(new Error("远端响应超过大小限制。"));
        return;
      }
      const chunks = [];
      let size = 0;
      res.on("data", chunk => {
        size += chunk.length;
        if (size > maxBytes) {
          req.destroy(new Error("远端响应超过大小限制。"));
          return;
        }
        chunks.push(chunk);
      });
      res.on("error", reject);
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", error => reject(new Error(error.name === "AbortError" ? "连接超时。" : "连接失败，请检查地址和网络。")));
    req.end(body);
  });
}

module.exports = { validateURL, request };

