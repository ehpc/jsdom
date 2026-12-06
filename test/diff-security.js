"use strict";

const assert = require("assert");
const childProcess = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jsdom-reporter-diff-"));
const fixture = path.join(dir, "fixture.js");
try {
  fs.writeFileSync(fixture, "describe('comparison', function () { it('fails', function () { require('assert').strictEqual('actual value', 'expected value'); }); });\n");
  const mocha = childProcess.spawnSync(process.execPath, [require.resolve("mocha/bin/_mocha"), "--no-colors", fixture], { encoding: "utf8" });
  assert.strictEqual(mocha.status, 1, mocha.stdout + mocha.stderr);
  assert(/actual value/.test(mocha.stdout) && /expected value/.test(mocha.stdout), mocha.stdout);
  assert(/1 failing/.test(mocha.stdout), mocha.stdout);

  const tap = "TAP version 13\nnot ok 1 - comparison\n  ---\n  found: actual value\n  wanted: expected value\n  ...\n1..1\n";
  const reporter = childProcess.spawnSync(process.execPath, [require.resolve("tap-mocha-reporter"), "spec"], {
    input: tap,
    encoding: "utf8"
  });
  assert.strictEqual(reporter.status, 1, reporter.stdout + reporter.stderr);
  assert(/actual value/.test(reporter.stdout) && /expected value/.test(reporter.stdout), reporter.stdout);
  assert(/1 failing/.test(reporter.stdout), reporter.stdout);
} finally {
  fs.unlinkSync(fixture);
  fs.rmdirSync(dir);
}
console.log("Mocha and TAP reporter diff consumer proofs passed");
