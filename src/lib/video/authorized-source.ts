import "server-only";

import { randomUUID } from "node:crypto";
import { constants, promises as fs } from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeWebStream } from "node:stream/web";

import { getServerEnv } from "@/lib/env";
import { getJobDir } from "@/lib/video/paths";
import { validatePublicVideoUrl } from "@/lib/video/source-url";

export type AcquiredVideo = {
  sourcePath: string;
  title: string;
  origin: "library" | "commons" | "youtube";
  credit?: string;
  channel?: string;
  thumbnail?: string;
};

type Info = {
  size: number; duration: number; mime: string; url: string;
  extmetadata?: Record<string, { value?: string }>;
};
type Page = { ns: number; pageid: number; title: string; videoinfo?: Info[] };
type Claim = { rank?: string; mainsnak?: { datavalue?: { value?: unknown } } };
const headers = { "User-Agent": "LesteAudioIA/1.0 (https://lesteaudio.space; authorized video clips)" };
const noMatch = "O Wikimedia Commons não tem uma cópia licenciada e confirmada para este link. Use o original do seu acervo, tente o YouTube ou envie o arquivo.";
const cannotConsult = "Não foi possível consultar o Wikimedia Commons agora. Tente novamente mais tarde ou use seu original.";

function boundSize(size: number, limit: number) {
  if (!Number.isSafeInteger(size) || size < 1 || size > limit) {
    throw new Error("O original está vazio ou excede o limite de tamanho para cortes.");
  }
}

async function snapshot(stream: Readable, dest: string, size: number, signal: AbortSignal) {
  let bytes = 0;
  const counter = new Transform({
    transform(chunk: Buffer, _encoding, next) {
      bytes += chunk.length;
      if (bytes > size) return next(new Error("O tamanho do original mudou durante a leitura."));
      next(null, chunk);
    },
  });
  const output = await fs.open(dest, "wx", 0o600).catch((error) => { stream.destroy(); throw error; });
  let complete = false;
  try {
    await pipeline(stream, counter, output.createWriteStream(), { signal });
    if (bytes !== size) throw new Error("A transferência do vídeo ficou incompleta.");
    complete = true;
  } finally {
    await output.close();
    if (!complete) await fs.rm(dest, { force: true }).catch(() => undefined);
  }
}

async function libraryVideo(dir: string, id: string, jobDir: string, limit: number, signal: AbortSignal): Promise<AcquiredVideo | undefined> {
  if (!path.isAbsolute(dir)) throw new Error("O administrador precisa configurar um caminho absoluto para o acervo.");
  try {
    const name = id + ".mp4";
    const root = await fs.realpath(dir);
    const file = path.join(root, name);
    let info;
    try {
      info = await fs.lstat(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
    if (!info.isFile() || await fs.realpath(file) !== file) throw new Error("original inválido");
    // IDs do YouTube diferenciam maiúsculas mesmo em um volume Windows.
    if (process.platform === "win32" && !(await fs.readdir(root)).includes(name)) return undefined;
    const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const entry = await handle.stat();
      if (!entry.isFile()) throw new Error("original inválido");
      boundSize(entry.size, limit);
      const dest = path.join(jobDir, randomUUID() + ".mp4");
      await snapshot(handle.createReadStream(), dest, entry.size, signal);
      return { sourcePath: dest, title: "Vídeo do acervo: " + id, origin: "library" };
    } finally {
      await handle.close();
    }
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof Error && error.message.startsWith("O original está")) throw error;
    throw new Error("Não foi possível ler o original do acervo. Peça ao administrador para conferir o arquivo e a pasta.");
  }
}

async function commonsApi<T>(params: Record<string, string>, signal: AbortSignal): Promise<T> {
  try {
    const query = new URLSearchParams({ format: "json", formatversion: "2", ...params });
    const res = await fetch("https://commons.wikimedia.org/w/api.php?" + query, {
      headers, redirect: "error", cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
    });
    if (!res.ok || !res.body) throw new Error();
    const parts: Buffer[] = [];
    let length = 0;
    for await (const chunk of Readable.fromWeb(res.body as NodeWebStream<Uint8Array>)) {
      length += chunk.length;
      if (length > 512 * 1024) throw new Error();
      parts.push(chunk);
    }
    const data = JSON.parse(Buffer.concat(parts).toString("utf8"));
    if (!data || data.error) throw new Error();
    return data as T;
  } catch {
    signal.throwIfAborted();
    throw new Error(cannotConsult);
  }
}

function plain(value = "") {
  return value.replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
}

async function commonsVideo(id: string, jobDir: string, limit: number, maxDuration: number, signal: AbortSignal): Promise<AcquiredVideo> {
  const result = await commonsApi<{ query?: { pages?: Page[] }; continue?: object }>({
    action: "query", generator: "search", gsrnamespace: "6", gsrlimit: "2",
    gsrsearch: "filetype:video haswbstatement:P1651=" + id,
    prop: "videoinfo", viprop: "url|mime|size|extmetadata", viextmetadatalanguage: "en",
  }, signal);
  const pages = result.query?.pages;
  if (result.continue || pages?.length !== 1 || pages[0].ns !== 6 || !Number.isSafeInteger(pages[0].pageid)) throw new Error(noMatch);
  const page = pages[0], info = page.videoinfo?.[0];
  const ext = ({ "video/webm": "webm", "video/mp4": "mp4", "video/ogg": "ogv" } as Record<string, string>)[info?.mime ?? ""];
  if (!info || !ext || !Number.isFinite(info.duration) || info.duration <= 0) throw new Error(noMatch);
  if (info.duration > maxDuration) throw new Error("O vídeo excede o limite de duração configurado para cortes.");
  boundSize(info.size, limit);
  const mediaId = "M" + page.pageid;
  const { entities } = await commonsApi<{ entities?: Record<string, { statements?: { P1651?: Claim[] } }> }>({ action: "wbgetentities", ids: mediaId, props: "claims" }, signal);
  const ids = entities?.[mediaId]?.statements?.P1651?.filter((c) => c.rank !== "deprecated");
  if (!ids?.length || !ids.every((c) => c.mainsnak?.datavalue?.value === id)) throw new Error(noMatch);
  const meta = info.extmetadata ?? {};
  const license = meta.LicenseUrl?.value ?? "";
  if (!/^https:\/\/creativecommons\.org\/(?:licenses\/by\/(?:3\.0|4\.0)|publicdomain\/zero\/1\.0)\/?$/.test(license) || plain(meta.Restrictions?.value)) throw new Error(noMatch);
  const title = plain(page.title.replace(/^File:/, ""));
  const author = plain(meta.Attribution?.value) || plain(meta.Artist?.value);
  if (!author || author.length > 1200 || !title || title.length > 250) throw new Error(noMatch);
  const credit = `${title} | ${author} | https://commons.wikimedia.org/?curid=${page.pageid} | ${license} | Adaptação: recorte do original.`;
  let url: URL;
  try { url = new URL(info.url); } catch { throw new Error(noMatch); }
  if (url.origin !== "https://upload.wikimedia.org" || url.username || url.password || !url.pathname.startsWith("/wikipedia/commons/")) throw new Error(noMatch);
  const dest = path.join(jobDir, randomUUID() + "." + ext);
  try {
    const res = await fetch(url, { headers, redirect: "error", cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(180_000)]) });
    if (!res.ok || !res.body) throw new Error();
    await snapshot(Readable.fromWeb(res.body as NodeWebStream<Uint8Array>), dest, info.size, signal);
  } catch {
    signal.throwIfAborted();
    throw new Error("A cópia licenciada não foi transferida por completo. Tente mais tarde ou use seu original.");
  }
  return { sourcePath: dest, title, origin: "commons", credit };
}

export async function findAuthorizedVideo(jobId: string, url: string, useCommons: boolean, signal: AbortSignal): Promise<AcquiredVideo | undefined> {
  const source = validatePublicVideoUrl(url);
  if (source.platform !== "youtube" || !/^[A-Za-z0-9_-]{11}$/.test(source.id)) throw new Error("Use o link de um vídeo do YouTube.");
  const env = getServerEnv(), dir = getJobDir(jobId), limit = env.maxVideoUploadMb * 1024 * 1024;
  if (env.cutsOriginalsDir) {
    const owned = await libraryVideo(env.cutsOriginalsDir, source.id, dir, limit, signal);
    if (owned) return owned;
  }
  if (useCommons) return commonsVideo(source.id, dir, limit, env.maxVideoDurationSec, signal);
}
