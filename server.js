const { createServer } = require("http");
const { createReadStream, existsSync, readdirSync } = require("fs");
const next = require("next");
const path = require("path");

const port = Number(process.env.PORT || 3000);
const hostname = process.env.HOSTNAME || "0.0.0.0";
const app = next({ dev: false, hostname, port });
const handle = app.getRequestHandler();
const nextStaticDir = path.join(__dirname, ".next", "static");

function findFirstFile(directory, matcher) {
  try {
    return readdirSync(directory)
      .filter(matcher)
      .sort()
      .at(0);
  } catch {
    return undefined;
  }
}

function buildCacheRefreshScript() {
  return `
(() => {
  const target = "/?v=" + Date.now();

  try {
    const key = "leste-audio-refresh-at";
    const now = Date.now();
    const lastRefresh = Number(window.sessionStorage.getItem(key) || 0);

    if (now - lastRefresh > 5000) {
      window.sessionStorage.setItem(key, String(now));
      window.location.replace(target);
    }
  } catch {
    window.location.href = target;
  }
})();
`;
}

function getLegacyAssetFallback(requestUrl) {
  const pathname = new URL(requestUrl || "/", "http://localhost").pathname;
  const asset = /^\/_next\/static\/((?:chunks\/(?:app\/)?|css\/)[\w.-]+\.(?:js|css))$/.exec(pathname);
  // O Next precisa servir o bundle atual para ativar os controles da página.
  if (!asset || existsSync(path.join(nextStaticDir, asset[1]))) return undefined;

  if (/^\/_next\/static\/css\/[^/]+\.css$/.test(pathname)) {
    const cssFile = findFirstFile(path.join(nextStaticDir, "css"), (fileName) =>
      fileName.endsWith(".css"),
    );
    return cssFile
      ? {
          contentType: "text/css; charset=utf-8",
          cacheControl: "no-store, max-age=0",
          filePath: path.join(nextStaticDir, "css", cssFile),
        }
      : undefined;
  }

  if (/^\/_next\/static\/chunks\/app\/page-[^/]+\.js$/.test(pathname)) {
    return {
      body: buildCacheRefreshScript(),
      cacheControl: "no-store, max-age=0",
      contentType: "application/javascript; charset=utf-8",
    };
  }

  if (/^\/_next\/static\/chunks\/\d+-[^/]+\.js$/.test(pathname)) {
    return {
      body: buildCacheRefreshScript(),
      cacheControl: "no-store, max-age=0",
      contentType: "application/javascript; charset=utf-8",
    };
  }

  return undefined;
}

function serveFile(res, fallback) {
  if (!fallback) {
    return false;
  }

  if (fallback.body) {
    res.statusCode = 200;
    res.setHeader("Content-Type", fallback.contentType);
    res.setHeader("Cache-Control", fallback.cacheControl || "no-store, max-age=0");
    res.end(fallback.body);
    return true;
  }

  if (!existsSync(fallback.filePath)) {
    return false;
  }

  res.statusCode = 200;
  res.setHeader("Content-Type", fallback.contentType);
  res.setHeader("Cache-Control", fallback.cacheControl || "public, max-age=31536000, immutable");
  createReadStream(fallback.filePath).pipe(res);
  return true;
}

app
  .prepare()
  .then(() => {
    createServer((req, res) => {
      if (req.url?.startsWith("/_next/static/")) {
        const fallback = getLegacyAssetFallback(req.url);

        if (serveFile(res, fallback)) {
          return;
        }
      }

      if (req.url === "/" || req.url?.startsWith("/?")) {
        res.setHeader("Cache-Control", "no-store, max-age=0");
      }

      handle(req, res);
    }).listen(port, hostname, () => {
      console.log(`Leste Audio IA running on http://${hostname}:${port}`);
    });
  })
  .catch((error) => {
    console.error("Failed to start Leste Audio IA.");
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
