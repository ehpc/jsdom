"use strict";

const assert = require("assert");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const st = require("st");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jsdom-static-"));
const fixtureDir = path.join(dir, "test");
const fixture = path.join(fixtureDir, "index.html");
fs.mkdirSync(fixtureDir);
fs.writeFileSync(fixture, "browser fixture");
const server = http.createServer(st({ path: dir, index: "index.html", cache: false }));

function get(url) {
  return new Promise((resolve, reject) => {
    http.get({ hostname: "127.0.0.1", port: server.address().port, path: url }, response => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", chunk => { body += chunk; });
      response.on("end", () => resolve({ status: response.statusCode, body }));
    }).on("error", reject);
  });
}

server.listen(0, "127.0.0.1", () => {
  get("/test/?suite=cookie").then(result => {
    assert.strictEqual(result.status, 200);
    assert.strictEqual(result.body, "browser fixture");
    return get("/test/missing.js");
  }).then(result => {
    assert.strictEqual(result.status, 404);
    return get("/test/%2e%2e/secret");
  }).then(result => {
    assert.strictEqual(result.status, 403);
    console.log("Static server consumer proof passed");
  }).catch(error => {
    console.error(error.stack);
    process.exitCode = 1;
  }).then(() => server.close(() => {
    fs.unlinkSync(fixture);
    fs.rmdirSync(fixtureDir);
    fs.rmdirSync(dir);
  }));
});
