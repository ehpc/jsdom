"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const Mocha = require("mocha");
const growl = require("growl");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "jsdom-growl-"));
const marker = path.join(root, "injected");
const payload = "literal$(touch " + marker + ")";

growl(payload, { exec: "/usr/bin/printf" }, (error, stdout) => {
  assert.ifError(error);
  assert.strictEqual(stdout, payload);
  assert.strictEqual(fs.existsSync(marker), false);

  const notifier = path.join(root, "growl");
  const output = path.join(root, "notification.json");
  fs.writeFileSync(notifier, "#!" + process.execPath + "\n" +
    "var fs = require('fs');\n" +
    "var output = process.env.JSDOM_GROWL_ARGS;\n" +
    "fs.writeFileSync(output + '.tmp', JSON.stringify(process.argv.slice(2)));\n" +
    "fs.renameSync(output + '.tmp', output);\n");
  fs.chmodSync(notifier, 0o755);
  process.env.PATH = root + path.delimiter + process.env.PATH;
  process.env.JSDOM_GROWL_ARGS = output;

  let complete = false;
  let notified = false;
  const timer = setTimeout(() => { throw new Error("Mocha notification timed out"); }, 5000);
  const watcher = fs.watch(root, (event, filename) => {
    if (filename === "notification.json" && !notified) {
      const args = JSON.parse(fs.readFileSync(output, "utf8"));
      assert(args.some(value => /1 tests passed/.test(value)));
      assert(args.indexOf("Passed") !== -1);
      notified = true;
      finish();
    }
  });
  function finish() {
    if (!complete || !notified) {
      return;
    }
    clearTimeout(timer);
    watcher.close();
    fs.unlinkSync(output);
    fs.unlinkSync(notifier);
    fs.rmdirSync(root);
  }

  const mocha = new Mocha({ reporter: "dot", growl: true });
  mocha.suite.addTest(new Mocha.Test("notification consumer", () => {}));
  mocha.run(failures => {
    assert.strictEqual(failures, 0);
    complete = true;
    finish();
  });
});
