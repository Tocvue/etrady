"use strict";
const { workerData, parentPort } = require("node:worker_threads");
const { extractFiles } = require("./import.cjs");
extractFiles(workerData).then(
  value => parentPort.postMessage(value),
  error => parentPort.postMessage({ error: error.message }),
);

