const assert = require("node:assert/strict");

async function verify() {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const get = (path) => fetch(new URL(path, origin), { signal: AbortSignal.timeout(25_000), cache: "no-store" });
  const page = await get("/");
  assert.equal(page.status, 200);
  const html = await page.text();
  const scripts = [...html.matchAll(/<script\b[^>]*?\bsrc="([^"]+)"/gi)].map((m) => m[1]);
  const chunks = scripts.filter((s) => /^\/_next\/static\/chunks\/(?:app\/page-|\d+-)[\w-]+\.js(?:\?|$)/.test(s));
  assert.ok(chunks.some((s) => s.includes("/app/page-")), "A página não referencia o seu bundle.");
  for (const url of new Set(chunks)) {
    const res = await get(url);
    assert.equal(res.status, 200, url);
    const body = await res.text();
    assert.ok(!body.includes("leste-audio-refresh-at") && body.includes("webpackChunk_N_E"), "Script de recarga ou conteúdo inválido no lugar do bundle: " + url);
  }
  const stale = await get("/_next/static/chunks/app/page-4b522155cfb1cfc8.js");
  if (!chunks.some((url) => url.includes("page-4b522155cfb1cfc8.js"))) {
    assert.equal(stale.status, 200);
    assert.match(await stale.text(), /window\.location/);
    assert.match(stale.headers.get("cache-control") || "", /no-store/);
  }
  console.log("Página, " + chunks.length + " bundles da versão atual e recuperação de aba antiga OK em " + origin + ".");
}

verify().catch((error) => { console.error(error.message); process.exitCode = 1; });
