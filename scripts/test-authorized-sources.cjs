const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");

module.exports = async ({ authorized, loadTypeScript, env, paths, sourceUrls, jobId, tempDir, youtubeUrl }) => {
  const acervo = path.join(tempDir, "originais");
  await fs.mkdir(acervo);
  const withLibrary = loadTypeScript("src/lib/video/authorized-source.ts", {
    "@/lib/env": { getServerEnv: () => ({ ...env.getServerEnv(), cutsOriginalsDir: acervo }) },
    "@/lib/video/paths": paths, "@/lib/video/source-url": sourceUrls,
  });
  const signal = new AbortController().signal;
  const dir = paths.getJobDir(jobId);
  const origin = path.join(acervo, "abcdefghijk.mp4");
  const before = (await fs.readdir(dir)).sort();
  const actualFetch = global.fetch;
  let requests = [];
  let scenario = "ok";
  global.fetch = async (input, init) => {
    const url = new URL(input);
    requests.push(url);
    assert.equal(init.redirect, "error");
    if (url.hostname === "commons.wikimedia.org") {
      if (url.searchParams.get("action") === "wbgetentities") {
        return Response.json({ entities: { M42: { statements: { P1651: [{ mainsnak: { datavalue: { value: scenario === "wrong-id" ? "Abcdefghijk" : "abcdefghijk" } } }] } } } });
      }
      assert.equal(url.searchParams.get("gsrsearch"), "filetype:video haswbstatement:P1651=abcdefghijk");
      if (scenario === "no-match") return Response.json({ batchcomplete: true });
      if (scenario === "throttled") return new Response(null, { status: 429 });
      const page = { pageid: 42, ns: 6, title: "File:Original", videoinfo: [{
        mime: "video/webm", size: 4, duration: 15,
        url: scenario === "bad-origin" ? "https://example.org/media" : "https://upload.wikimedia.org/wikipedia/commons/test.webm",
        extmetadata: { Artist: { value: "Autora &amp; Autor" }, LicenseUrl: { value: scenario === "no-derivatives"
          ? "https://creativecommons.org/licenses/by-nd/4.0" : "https://creativecommons.org/licenses/by/4.0" } },
      }] };
      return Response.json({ query: { pages: scenario === "ambiguous" ? [page, page] : [page] } });
    }
    assert.equal(url.origin, "https://upload.wikimedia.org");
    return new Response(scenario === "short" ? "12" : scenario === "long" ? "12345" : "1234");
  };
  try {
    assert.equal(await withLibrary.findAuthorizedVideo(jobId, youtubeUrl, false, signal), undefined);
    await fs.writeFile(origin, "original");
    const saved = await withLibrary.findAuthorizedVideo(jobId, youtubeUrl, true, signal);
    assert.equal(saved.origin, "library");
    assert.equal(path.dirname(saved.sourcePath), dir);
    await fs.writeFile(origin, "nova versão");
    assert.equal(await fs.readFile(saved.sourcePath, "utf8"), "original");
    await fs.rm(saved.sourcePath);
    assert.equal(requests.length, 0);
    for (scenario of ["wrong-id", "no-derivatives", "bad-origin", "no-match", "ambiguous", "throttled", "short", "long"]) {
      requests = [];
      await assert.rejects(authorized.findAuthorizedVideo(jobId, youtubeUrl, true, signal), /Commons|transferida/);
      if (!["short", "long"].includes(scenario)) assert.ok(requests.every((url) => url.hostname === "commons.wikimedia.org"));
      assert.deepEqual((await fs.readdir(dir)).sort(), before);
    }
    scenario = "ok";
    const source = await authorized.findAuthorizedVideo(jobId, youtubeUrl, true, signal);
    assert.equal(source.origin, "commons");
    assert.equal(await fs.readFile(source.sourcePath, "utf8"), "1234");
    assert.match(source.credit, /Autora & Autor.*curid=42.*licenses\/by\/4.0.*recorte/);
    await fs.rm(source.sourcePath);
  } finally {
    global.fetch = actualFetch;
  }
  if (process.env.CUT_TEST_LIVE_COMMONS === "1") {
    const live = await authorized.findAuthorizedVideo(jobId, "https://www.youtube.com/watch?v=jNQXAC9IVRw", true, signal);
    const { stdout } = await promisify(execFile)(require("@derhuerst/ffprobe-static"), ["-v", "error", "-show_streams", "-of", "json", live.sourcePath]);
    const streams = JSON.parse(stdout).streams.map((s) => s.codec_type);
    assert.ok(streams.includes("audio") && streams.includes("video"));
    assert.match(live.credit, /creativecommons\.org/);
    await fs.rm(live.sourcePath);
    console.log("Commons real: o link identificou um original com vídeo, áudio e licença verificados.");
  }
};
