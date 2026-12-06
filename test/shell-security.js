"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const ESLint = require("eslint").CLIEngine;
const npmUtil = require("eslint/lib/util/npm-util");

const lint = new ESLint({ useEslintrc: false, rules: { semi: [2, "always"] } });
assert.strictEqual(lint.executeOnText("var value = 1;").errorCount, 0);
assert.strictEqual(lint.executeOnText("var value = 1").errorCount, 1);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jsdom-eslint-shell-"));
const npm = path.join(dir, "npm");
const result = path.join(dir, "args");
const oldPath = process.env.PATH;
const oldOutput = process.env.JSDOM_NPM_FIXTURE;
try {
  fs.writeFileSync(npm, "#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$JSDOM_NPM_FIXTURE\"\n", { mode: 0o755 });
  process.env.PATH = dir + path.delimiter + oldPath;
  process.env.JSDOM_NPM_FIXTURE = result;
  npmUtil.installSyncSaveDev(["eslint-plugin-fixture"]);
  assert.strictEqual(fs.readFileSync(result, "utf8"), "i\n--save-dev\neslint-plugin-fixture\n");
} finally {
  process.env.PATH = oldPath;
  if (oldOutput === undefined) delete process.env.JSDOM_NPM_FIXTURE;
  else process.env.JSDOM_NPM_FIXTURE = oldOutput;
  if (fs.existsSync(result)) fs.unlinkSync(result);
  fs.unlinkSync(npm);
  fs.rmdirSync(dir);
}
console.log("ESLint shell consumer proof passed");
