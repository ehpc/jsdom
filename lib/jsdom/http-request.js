"use strict";

const http = require("http");
const https = require("https");
const crypto = require("crypto");
const tls = require("tls");
const zlib = require("zlib");
const EventEmitter = require("events").EventEmitter;
/* eslint-disable no-restricted-modules */
const URL = require("url");
/* eslint-enable no-restricted-modules */

const pools = new WeakMap();

function headerName(headers, name) {
  const lower = name.toLowerCase();
  return Object.keys(headers).find(key => key.toLowerCase() === lower);
}

function removeHeader(headers, name) {
  const key = headerName(headers, name);
  if (key) {
    delete headers[key];
  }
}

function digestAuthorization(auth, method, path, challengeHeader) {
  const challenge = {};
  const pattern = /([a-z0-9_-]+)=(?:"([^"]+)"|([a-z0-9_-]+))/gi;
  let match;
  while ((match = pattern.exec(challengeHeader))) {
    challenge[match[1]] = match[2] || match[3];
  }
  function hash(value) {
    return crypto.createHash("md5").update(value).digest("hex");
  }
  const qop = /(^|,)\s*auth\s*($|,)/.test(challenge.qop) ? "auth" : null;
  const nonceCount = "00000001";
  const cnonce = qop ? crypto.randomBytes(16).toString("hex") : null;
  let ha1 = hash(auth.user + ":" + challenge.realm + ":" + auth.pass);
  if (challenge.algorithm && challenge.algorithm.toLowerCase() === "md5-sess") {
    ha1 = hash(ha1 + ":" + challenge.nonce + ":" + cnonce);
  }
  const ha2 = hash(method + ":" + path);
  const response = qop ?
    hash(ha1 + ":" + challenge.nonce + ":" + nonceCount + ":" + cnonce + ":" + qop + ":" + ha2) :
    hash(ha1 + ":" + challenge.nonce + ":" + ha2);
  const fields = {
    username: auth.user,
    realm: challenge.realm,
    nonce: challenge.nonce,
    uri: path,
    qop,
    response,
    nc: qop && nonceCount,
    cnonce,
    algorithm: challenge.algorithm,
    opaque: challenge.opaque
  };
  return "Digest " + Object.keys(fields).filter(key => fields[key]).map(key => {
    return key + "=" + (key === "qop" || key === "nc" || key === "algorithm" ?
      fields[key] : "\"" + fields[key] + "\"");
  }).join(", ");
}

function proxyFor(uri, explicit) {
  if (explicit) {
    return explicit;
  }
  const env = process.env || {}; // eslint-disable-line no-process-env
  const noProxy = env.NO_PROXY || env.no_proxy || "";
  const hostname = uri.hostname.toLowerCase();
  const port = uri.port || (uri.protocol === "https:" ? "443" : "80");
  if (noProxy.split(/\s*,\s*/).some(entry => {
    entry = entry.toLowerCase();
    if (entry === "*") {
      return true;
    }
    const parts = entry.split(":");
    const domain = parts[0].replace(/^\./, "");
    return domain && (!parts[1] || parts[1] === port) &&
      (hostname === domain || hostname.slice(-domain.length - 1) === "." + domain);
  })) {
    return null;
  }
  return uri.protocol === "https:" ? env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy :
    env.HTTP_PROXY || env.http_proxy;
}

function request(options) {
  const client = new EventEmitter();
  const headers = Object.assign({}, options.headers);
  let current;
  let stream;
  let stopped = false;
  let redirects = 0;
  let method = (options.method || "GET").toUpperCase();
  let body = options.body;
  let uri = typeof options.uri === "string" ? options.uri :
    URL.resolve(options.uri.href, options.uri.path || options.uri.pathname);
  let authenticated = false;

  client.headers = headers;
  client.abort = () => {
    if (stopped) {
      return;
    }
    stopped = true;
    if (stream && stream.destroy) {
      stream.destroy();
    }
    if (current) {
      current.abort();
    }
    client.emit("abort");
  };

  function fail(error) {
    if (!stopped) {
      stopped = true;
      client.emit("error", error);
    }
  }

  function send() {
    if (stopped) {
      return;
    }
    let parsed;
    let proxy;
    try {
      parsed = URL.parse(uri);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error("Unsupported protocol " + parsed.protocol);
      }
      proxy = proxyFor(parsed, options.proxy);
      proxy = proxy && URL.parse(proxy);
      if (proxy && proxy.protocol !== "http:" && proxy.protocol !== "https:") {
        throw new Error("Unsupported proxy protocol " + proxy.protocol);
      }
      if (options.jar && (!options.cookieAllowed || options.cookieAllowed(uri))) {
        removeHeader(headers, "cookie");
        const cookies = options.jar.getCookieStringSync(uri, { http: true });
        if (cookies) {
          headers.Cookie = cookies;
        }
      }
      if (options.gzip && !headerName(headers, "accept-encoding")) {
        headers["Accept-Encoding"] = "gzip, deflate";
      }
      if (parsed.auth && !headerName(headers, "authorization")) {
        headers.Authorization = "Basic " + new Buffer(parsed.auth).toString("base64");
      }
      const target = {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port,
        path: parsed.path,
        method,
        headers,
        rejectUnauthorized: options.strictSSL !== false
      };
      Object.assign(target, options.agentOptions);
      if (options.strictSSL === false) {
        target.rejectUnauthorized = false;
      }
      if (options.pool === false) {
        target.agent = false;
      } else if (options.pool) {
        let agents = pools.get(options.pool);
        if (!agents) {
          agents = [];
          pools.set(options.pool, agents);
        }
        const protocol = proxy && parsed.protocol === "http:" ? proxy.protocol : parsed.protocol;
        let entry = agents.find(item => item.protocol === protocol && item.options === options.agentOptions);
        if (!entry) {
          const Agent = protocol === "https:" ? https.Agent : http.Agent;
          entry = {
            protocol,
            options: options.agentOptions,
            agent: new Agent(Object.assign({ maxSockets: options.pool.maxSockets }, options.agentOptions))
          };
          agents.push(entry);
        }
        target.agent = entry.agent;
      }
      const transport = parsed.protocol === "https:" ? https : http;
      const proxyTransport = proxy && (proxy.protocol === "https:" ? https : http);
      const proxyAuthorization = proxy && proxy.auth ? "Basic " + new Buffer(proxy.auth).toString("base64") : null;

      function start(socket) {
        if (stopped) {
          if (socket) {
            socket.destroy();
          }
          return;
        }
        if (socket) {
          target.agent = new https.Agent(options.agentOptions);
          target.agent.createConnection = () => socket;
        }
        if (proxy && parsed.protocol === "http:") {
          target.protocol = proxy.protocol;
          target.hostname = proxy.hostname;
          target.port = proxy.port;
          target.path = uri;
          target.headers = Object.assign({}, headers, { Host: parsed.host });
          if (proxyAuthorization) {
            target.headers["Proxy-Authorization"] = proxyAuthorization;
          }
        }
        current = (proxy && parsed.protocol === "http:" ? proxyTransport : transport).request(target);
        current.on("error", fail);
        current.on("response", response => {
          if (stopped) {
            response.resume();
            return;
          }
          try {
            if (options.jar && (!options.cookieAllowed || options.cookieAllowed(uri)) &&
                response.headers["set-cookie"]) {
              response.headers["set-cookie"].forEach(cookie => options.jar.setCookieSync(cookie, uri,
                { http: true, ignoreError: true }));
            }
            const challenge = response.headers["www-authenticate"] || "";
            if (response.statusCode === 401 && options.auth && !authenticated &&
                /^(basic|digest)(?:\s|$)/i.test(challenge)) {
              authenticated = true;
              headers.Authorization = /^digest/i.test(challenge) ?
                digestAuthorization(options.auth, method, parsed.path, challenge) :
                "Basic " + new Buffer(options.auth.user + ":" + options.auth.pass).toString("base64");
              response.resume();
              send();
              return;
            }
            if (options.followRedirect !== false && response.headers.location &&
                [301, 302, 303, 307, 308].indexOf(response.statusCode) !== -1 &&
                (options.followAllRedirects || ["PATCH", "PUT", "POST", "DELETE"].indexOf(method) === -1)) {
              if (++redirects > (options.maxRedirects || 10)) {
                response.resume();
                fail(new Error("Exceeded maximum redirects"));
                return;
              }
              const previous = uri;
              uri = URL.resolve(uri, response.headers.location);
              const next = URL.parse(uri);
              if (parsed.protocol !== next.protocol || parsed.host !== next.host) {
                removeHeader(headers, "authorization");
                removeHeader(headers, "cookie");
                authenticated = true;
              }
              if (options.followAllRedirects && method !== "HEAD" && response.statusCode !== 307) {
                method = "GET";
              }
              if (response.statusCode !== 307) {
                body = null;
                removeHeader(headers, "content-length");
                removeHeader(headers, "content-type");
              }
              headers.Referer = previous;
              response.request = { uri: next, headers };
              client.response = response;
              client.emit("redirect");
              response.resume();
              send();
              return;
            }
            response.request = { uri: parsed, headers };
            client.response = response;
            client.emit("response", response);
            let data = response;
            const encoding = (response.headers["content-encoding"] || "").toLowerCase();
            if (options.gzip && (encoding === "gzip" || encoding === "x-gzip")) {
              data = response.pipe(zlib.createGunzip());
            } else if (options.gzip && encoding === "deflate") {
              data = response.pipe(zlib.createInflate());
            }
            stream = data;
            data.on("data", chunk => client.emit("data", chunk));
            data.on("error", fail);
            if (data !== response) {
              response.on("error", fail);
            }
            function complete() {
              if (!stopped) {
                stopped = true;
                client.emit("end");
              }
            }
            data.on("end", complete);
            response.on("close", () => {
              if (!stopped && response.complete === false) {
                fail(new Error("Response closed prematurely"));
              } else if (data === response) {
                complete();
              }
            });
          } catch (error) {
            fail(error);
          }
        });
        client.emit("request", current);
        if (body !== null && body !== undefined) {
          current.end(body);
        } else {
          current.end();
        }
      }

      if (proxy && parsed.protocol === "https:") {
        const connectHeaders = { Host: parsed.host };
        if (proxyAuthorization) {
          connectHeaders["Proxy-Authorization"] = proxyAuthorization;
        }
        const connectOptions = Object.assign({}, options.agentOptions, {
          hostname: proxy.hostname,
          port: proxy.port,
          method: "CONNECT",
          path: parsed.hostname + ":" + (parsed.port || "443"),
          headers: connectHeaders,
          rejectUnauthorized: options.strictSSL !== false
        });
        current = proxyTransport.request(connectOptions);
        current.on("error", fail);
        current.on("connect", (response, socket, head) => {
          if (response.statusCode !== 200) {
            socket.destroy();
            fail(new Error("Proxy CONNECT failed with status " + response.statusCode));
            return;
          }
          if (head.length) {
            socket.unshift(head);
          }
          const secure = tls.connect(Object.assign({}, options.agentOptions, {
            socket,
            servername: parsed.hostname,
            rejectUnauthorized: options.strictSSL !== false
          }));
          secure.on("error", fail);
          secure.once("secureConnect", () => start(secure));
        });
        current.end();
      } else {
        start();
      }
    } catch (error) {
      fail(error);
    }
  }

  process.nextTick(send);
  return client;
}

module.exports = request;
