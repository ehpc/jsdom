"use strict";

const assert = require("assert");
const ESLint = require("eslint").CLIEngine;
const table = require("table").default;

const engine = new ESLint({ useEslintrc: false, rules: { semi: [2, "always"] } });
const clean = engine.executeOnText("var value = 1;", "fixture.js");
const broken = engine.executeOnText("var value = 1", "fixture.js");
const formatter = engine.getFormatter("table");
const cleanOutput = formatter(clean.results);
const brokenOutput = formatter(broken.results);
assert.strictEqual(clean.errorCount, 0);
assert.strictEqual(broken.errorCount, 1);
assert(/0 Errors/.test(cleanOutput), cleanOutput);
assert(/fixture\.js/.test(brokenOutput) && /semi/.test(brokenOutput), brokenOutput);
assert(/1 Error/.test(brokenOutput), brokenOutput);
assert.throws(() => table([["value"]], { columns: { 0: { width: -1 } } }));
console.log("ESLint table formatter consumer proof passed");
