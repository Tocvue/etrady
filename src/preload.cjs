"use strict";
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("etrady", {
  run: (op, input) => ipcRenderer.invoke("etrady:action", op, input),
  onSource: handler => ipcRenderer.on("etrady:source", (_event, value) => handler(value)),
});

