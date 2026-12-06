"use strict";

const assert = require("assert");
const childProcess = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jsdom-mocha-debug-"));
const fixture = path.join(dir, "fixture.js");
try {
  fs.writeFileSync(fixture, "describe('debug consumer', function () { it('runs', function () {}); });\n");
  const env = Object.assign({}, process.env, { DEBUG: "mocha:runner", DEBUG_COLORS: "0" });
  const result = childProcess.spawnSync(process.execPath, [require.resolve("mocha/bin/_mocha"), fixture], {
    env,
    encoding: "utf8"
  });
  assert.strictEqual(result.status, 0, result.stdout + result.stderr);
  assert(/1 passing/.test(result.stdout), result.stdout);
  assert(/mocha:runner/.test(result.stderr), result.stderr);
} finally {
  fs.unlinkSync(fixture);
  fs.rmdirSync(dir);
}
console.log("Mocha debug consumer proof passed");
