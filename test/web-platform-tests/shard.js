"use strict";

module.exports = register => {
  const shard = require("process").env.JSDOM_WPT_SHARD;
  if (shard !== undefined && !/^[0-5]$/.test(shard)) {
    throw new Error("JSDOM_WPT_SHARD must be an integer from 0 to 5");
  }
  return (testPath, index) => {
    if (shard === undefined || index % 6 === Number(shard)) {
      register(testPath);
    }
  };
};