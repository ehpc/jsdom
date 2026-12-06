#!/usr/bin/env node
"use strict";

require("colors");
const browserify = require("browserify");
const EventEmitter = require("events").EventEmitter;
const fs = require("fs");
const httpServer = require("http-server");
const nodeunit = require("nodeunit");
const optimist = require("./runner-options");
const puppeteer = require("puppeteer-core");
const querystring = require("querystring");
const runnerDisplay = require("./browser-display");

optimist.usage("Run the jsdom test suite in a local browser")
  .describe("http-port", "port to run test server on")
  .describe("verbose-browser-console", "print browser console to stdout");
const argv = optimist.argv;
if (argv.help) {
  optimist.showHelp();
  process.exit();
}

async function main() {
  await new Promise((resolve, reject) => {
    const bundle = browserify("./test/worker.js").bundle();
    const output = fs.createWriteStream("./test/worker-bundle.js");
    bundle.on("error", reject);
    output.on("error", reject);
    output.on("finish", resolve);
    bundle.pipe(output);
  });
  const server = httpServer.createServer();
  await new Promise(resolve => server.listen(argv["http-port"] || 0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await puppeteer.launch({ executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome", headless: true, args: ["--no-sandbox", "--disable-background-networking"] });
    const page = await browser.newPage();
    if (argv["verbose-browser-console"]) {
      page.on("console", message => console.log(message.text()));
    }
    const runner = new EventEmitter();
    let result;
    runnerDisplay(runner, argv, error => { result = !error; });
    await page.goto("http://127.0.0.1:" + server.server.address().port + "/test?" + querystring.stringify(argv));
    while (result === undefined) {
      const events = await page.evaluate(() => {
        if (!window._browserRunner) return [];
        return window._browserRunner.events.splice(0);
      });
      for (const event of events) {
        switch (event.event) {
          case "testDone":
          case "moduleDone":
            runner.emit(event.event, event.detail[0], nodeunit.types.assertionList(event.detail[1].map(nodeunit.types.assertion)));
            break;
          case "log":
            runner.emit(event.event, nodeunit.types.assertion(event.detail[0]));
            break;
          case "done":
            runner.emit(event.event, nodeunit.types.assertionList(event.detail[0].map(nodeunit.types.assertion)));
            break;
          default:
            runner.emit.apply(runner, [event.event].concat(event.detail));
        }
      }
      if (result === undefined) await new Promise(resolve => setTimeout(resolve, 50));
    }
    if (!result) process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.server.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });