import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { patchHtml, patchJs } from "./patcher.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const opts = {
    mode: "local", // "local" (bundled app-dist + proxy to local daemon) | "relay" (proxy app.paseo.sh)
    host: "0.0.0.0",
    port: 6789,
    daemonHost: "127.0.0.1",
    daemonPort: 6767,
    appDist: "",
    remoteOrigin: "https://app.paseo.sh",
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--mode" && argv[i + 1]) opts.mode = argv[++i];
    else if (a === "--host" && argv[i + 1]) opts.host = argv[++i];
    else if (a === "--port" && argv[i + 1]) opts.port = Number(argv[++i]);
    else if (a === "--daemon-host" && argv[i + 1]) opts.daemonHost = argv[++i];
    else if (a === "--daemon-port" && argv[i + 1]) opts.daemonPort = Number(argv[++i]);
    else if (a === "--app-dist" && argv[i + 1]) opts.appDist = argv[++i];
    else if (a === "--remote-origin" && argv[i + 1]) opts.remoteOrigin = argv[++i];
  }
  return opts;
}

function detectLocalAppDist(customPath) {
  const candidates = [
    customPath,
    process.env.PASEO_APP_DIST,
    path.join(process.env.LOCALAPPDATA || "", "Programs", "Paseo", "resources", "app-dist"),
    "C:\\Program Files\\Paseo\\resources\\app-dist",
    "/Applications/Paseo.app/Contents/Resources/app-dist",
  ].filter(Boolean);

  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "index.html"))) {
      return dir;
    }
  }
  return null;
}

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
};

function getMime(filePath) {
  return MIME_TYPES[path.extname(filePath).toLowerCase()] || "application/octet-stream";
}

function sendCompressed(req, res, statusCode, headers, bodyBuf) {
  const acceptEnc = String(req.headers["accept-encoding"] || "");
  if (bodyBuf.length > 1024 && /\bgzip\b/.test(acceptEnc)) {
    const gz = zlib.gzipSync(bodyBuf, { level: 6 });
    res.writeHead(statusCode, {
      ...headers,
      "content-encoding": "gzip",
      "content-length": String(gz.length),
      vary: "Accept-Encoding",
    });
    res.end(gz);
  } else {
    res.writeHead(statusCode, {
      ...headers,
      "content-length": String(bodyBuf.length),
    });
    res.end(bodyBuf);
  }
}

export function createCompatServer(rawOpts = {}) {
  const opts = {
    mode: "local",
    host: "0.0.0.0",
    port: 6789,
    daemonHost: "127.0.0.1",
    daemonPort: 6767,
    appDist: "",
    remoteOrigin: "https://app.paseo.sh",
    ...rawOpts,
  };

  const polyfillBuf = fs.readFileSync(path.join(__dirname, "ios15-polyfill.js"));
  const localAppDist = opts.mode === "local" ? detectLocalAppDist(opts.appDist) : null;
  const effectiveMode = opts.mode === "local" && localAppDist ? "local" : "relay";

  // In-memory cache of patched text assets (key -> { buf, gz, contentType })
  const assetCache = new Map();

  function getCachedPatchedFile(absPath) {
    const stat = fs.statSync(absPath);
    const cacheKey = `${absPath}:${stat.mtimeMs}`;
    const existing = assetCache.get(cacheKey);
    if (existing) return existing;

    const ext = path.extname(absPath).toLowerCase();
    const contentType = getMime(absPath);
    let buf;

    if (ext === ".html") {
      const raw = fs.readFileSync(absPath, "utf8");
      buf = Buffer.from(patchHtml(raw), "utf8");
    } else if (ext === ".js" || ext === ".mjs") {
      const raw = fs.readFileSync(absPath, "utf8");
      const { code, applied, remainingLiterals } = patchJs(raw);
      const totalReplaced = applied.reduce((s, x) => s + x.count, 0);
      if (totalReplaced > 0 || remainingLiterals.length > 0) {
        console.log(
          `[ios15-patch] ${path.basename(absPath)}: replaced ${totalReplaced} lookbehind literal(s), remaining=${remainingLiterals.length}`
        );
      }
      buf = Buffer.from(code, "utf8");
    } else {
      buf = fs.readFileSync(absPath);
    }

    const gz = buf.length > 1024 ? zlib.gzipSync(buf, { level: 6 }) : null;
    const entry = { buf, gz, contentType };
    assetCache.set(cacheKey, entry);
    return entry;
  }

  function proxyHttpToDaemon(req, res) {
    const headers = { ...req.headers };
    // Rewrite Host so Paseo daemon's DNS-rebinding allowlist accepts loopback traffic
    headers.host = `${opts.daemonHost}:${opts.daemonPort}`;
    delete headers["accept-encoding"];

    const upstream = http.request(
      {
        hostname: opts.daemonHost,
        port: opts.daemonPort,
        path: req.url,
        method: req.method,
        headers,
      },
      (upRes) => {
        res.writeHead(upRes.statusCode || 502, upRes.headers);
        upRes.pipe(res);
      }
    );

    upstream.on("error", (err) => {
      if (!res.headersSent) {
        res.writeHead(502, { "content-type": "application/json; charset=utf-8" });
      }
      res.end(JSON.stringify({ error: "Upstream Paseo daemon unreachable", detail: err.message }));
    });

    req.pipe(upstream);
  }

  async function proxyRemoteApp(req, res, urlPath) {
    const targetUrl = new URL(urlPath, opts.remoteOrigin).toString();
    const cached = assetCache.get(`remote:${targetUrl}`);
    if (cached) {
      const acceptEnc = String(req.headers["accept-encoding"] || "");
      if (cached.gz && /\bgzip\b/.test(acceptEnc)) {
        res.writeHead(200, {
          "content-type": cached.contentType,
          "content-encoding": "gzip",
          "content-length": String(cached.gz.length),
          "cache-control": "public, max-age=300",
          vary: "Accept-Encoding",
        });
        res.end(cached.gz);
      } else {
        res.writeHead(200, {
          "content-type": cached.contentType,
          "content-length": String(cached.buf.length),
          "cache-control": "public, max-age=300",
        });
        res.end(cached.buf);
      }
      return;
    }

    const upRes = await fetch(targetUrl, {
      headers: { "user-agent": "paseo-ios15-compat/0.1" },
    });
    const contentType = upRes.headers.get("content-type") || "application/octet-stream";
    let buf;

    if (upRes.ok && contentType.includes("text/html")) {
      const raw = await upRes.text();
      buf = Buffer.from(patchHtml(raw), "utf8");
    } else if (upRes.ok && (contentType.includes("javascript") || urlPath.endsWith(".js"))) {
      const raw = await upRes.text();
      const { code, applied, remainingLiterals } = patchJs(raw);
      const totalReplaced = applied.reduce((s, x) => s + x.count, 0);
      console.log(
        `[ios15-patch][remote] ${path.basename(urlPath)}: replaced ${totalReplaced} lookbehind literal(s), remaining=${remainingLiterals.length}`
      );
      buf = Buffer.from(code, "utf8");
    } else {
      buf = Buffer.from(await upRes.arrayBuffer());
    }

    if (upRes.ok && (urlPath.startsWith("/_expo/") || urlPath === "/" || urlPath === "/index.html")) {
      const gz = buf.length > 1024 ? zlib.gzipSync(buf, { level: 6 }) : null;
      assetCache.set(`remote:${targetUrl}`, { buf, gz, contentType });
    }

    sendCompressed(
      req,
      res,
      upRes.status,
      { "content-type": contentType, "cache-control": "no-cache" },
      buf
    );
  }

  function serveLocalStatic(req, res, pathname) {
    const safeRel = path.normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, "");
    let filePath = path.join(localAppDist, safeRel === "/" || safeRel === "\\" ? "index.html" : safeRel);

    if (!filePath.startsWith(path.resolve(localAppDist))) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }

    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      // SPA fallback to index.html for client-side routes
      filePath = path.join(localAppDist, "index.html");
    }

    const entry = getCachedPatchedFile(filePath);
    const acceptEnc = String(req.headers["accept-encoding"] || "");
    const cacheHeader = pathname.startsWith("/_expo/static/")
      ? "public, max-age=31536000, immutable"
      : "no-cache";

    if (entry.gz && /\bgzip\b/.test(acceptEnc)) {
      res.writeHead(200, {
        "content-type": entry.contentType,
        "content-encoding": "gzip",
        "content-length": String(entry.gz.length),
        "cache-control": cacheHeader,
        vary: "Accept-Encoding",
      });
      res.end(entry.gz);
    } else {
      res.writeHead(200, {
        "content-type": entry.contentType,
        "content-length": String(entry.buf.length),
        "cache-control": cacheHeader,
      });
      res.end(entry.buf);
    }
  }

  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
      const pathname = reqUrl.pathname;

      if (pathname === "/__ios15/polyfill.js") {
        sendCompressed(
          req,
          res,
          200,
          {
            "content-type": "application/javascript; charset=utf-8",
            "cache-control": "no-cache",
          },
          polyfillBuf
        );
        return;
      }

      if (pathname === "/__ios15/status") {
        const payload = Buffer.from(
          JSON.stringify(
            {
              ok: true,
              mode: effectiveMode,
              localAppDist,
              daemon: `${opts.daemonHost}:${opts.daemonPort}`,
              remoteOrigin: opts.remoteOrigin,
            },
            null,
            2
          ),
          "utf8"
        );
        res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
        res.end(payload);
        return;
      }

      // Forward Paseo daemon API / MCP / WebSocket HTTP endpoints directly to local daemon
      if (
        effectiveMode === "local" &&
        (pathname.startsWith("/api/") ||
          pathname.startsWith("/mcp") ||
          pathname === "/ws" ||
          pathname.startsWith("/ws/") ||
          pathname.startsWith("/plugin-assets/"))
      ) {
        proxyHttpToDaemon(req, res);
        return;
      }

      if (effectiveMode === "local") {
        serveLocalStatic(req, res, pathname);
      } else {
        await proxyRemoteApp(req, res, reqUrl.pathname + reqUrl.search);
      }
    } catch (err) {
      console.error("[ios15-server] error:", err);
      if (!res.headersSent) {
        res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      }
      res.end("Internal Server Error: " + err.message);
    }
  });

  // Transparent raw TCP WebSocket upgrade proxy to local Paseo daemon
  server.on("upgrade", (req, clientSocket, head) => {
    if (effectiveMode !== "local") {
      clientSocket.destroy();
      return;
    }

    const upstreamSocket = net.connect(opts.daemonPort, opts.daemonHost, () => {
      const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const key = req.rawHeaders[i];
        const val = req.rawHeaders[i + 1];
        if (key.toLowerCase() === "host") {
          lines.push(`Host: ${opts.daemonHost}:${opts.daemonPort}`);
        } else if (key.toLowerCase() === "origin") {
          lines.push(`Origin: http://${opts.daemonHost}:${opts.daemonPort}`);
        } else {
          lines.push(`${key}: ${val}`);
        }
      }
      lines.push("", "");
      upstreamSocket.write(lines.join("\r\n"));
      if (head && head.length > 0) upstreamSocket.write(head);

      upstreamSocket.pipe(clientSocket);
      clientSocket.pipe(upstreamSocket);
    });

    upstreamSocket.on("error", () => clientSocket.destroy());
    clientSocket.on("error", () => upstreamSocket.destroy());
  });

  return { server, effectiveMode, localAppDist, opts };
}

function getLanAddresses() {
  const addrs = [];
  const ifaces = os.networkInterfaces();
  for (const [name, list] of Object.entries(ifaces)) {
    if (!list) continue;
    for (const info of list) {
      if (info.family === "IPv4" && !info.internal && !info.address.startsWith("169.254.")) {
        addrs.push({ name, address: info.address });
      }
    }
  }
  return addrs;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2));
  const { server, effectiveMode, localAppDist } = createCompatServer(opts);
  server.listen(opts.port, opts.host, () => {
    console.log("========================================");
    console.log(" Paseo iOS 15.0.2 Compatibility Server");
    console.log("========================================");
    console.log(`Mode       : ${effectiveMode}`);
    if (localAppDist) {
      console.log(`Web UI     : ${localAppDist}`);
      console.log(`Daemon API : http://${opts.daemonHost}:${opts.daemonPort}`);
    } else {
      console.log(`Remote UI  : ${opts.remoteOrigin}`);
    }
    console.log(`Local URL  : http://127.0.0.1:${opts.port}/`);
    for (const { name, address } of getLanAddresses()) {
      console.log(`LAN URL    : http://${address}:${opts.port}/  (${name})`);
    }
    console.log("========================================");
  });
}
