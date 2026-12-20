// 星铁光锥故事简介运行时兜底缓存：
// 仅当本地 meta-sr/weapon/*/data.json 的 desc 为空或「？？？」时按需从公开数据库补全并写入 Yunzai/data/ 缓存，
// 不修改插件仓库内任何上游 meta 文件，避免与每日上游同步产生冲突。

import fs from 'node:fs'
import path from 'node:path'

const CACHE_DIR = path.join(process.cwd(), 'data', 'miao-wiki-cache')
const CACHE_FILE = path.join(CACHE_DIR, 'sr-lightcone-desc.json')
const FETCH_TIMEOUT_MS = 5000
const MANIFEST_TTL_MS = 6 * 60 * 60 * 1000

let memoryCache = null
let nanokaVersionCache = { version: '', expiresAt: 0 }

export function isPlaceholderDesc (desc) {
  if (!desc || typeof desc !== 'string') return true
  const trimmed = desc.trim()
  return !trimmed || /^[？?]+$/.test(trimmed)
}

export function normalizeStoryText (raw) {
  if (!raw || typeof raw !== 'string') return ''
  return raw
    .replace(/\\n/g, '\n')
    .replace(/\r\n/g, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?[^>]+>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function loadDiskCache (cacheFile = CACHE_FILE) {
  if (memoryCache && cacheFile === CACHE_FILE) return memoryCache
  try {
    if (fs.existsSync(cacheFile)) {
      const parsed = JSON.parse(fs.readFileSync(cacheFile, 'utf8'))
      if (parsed && typeof parsed === 'object') {
        if (cacheFile === CACHE_FILE) memoryCache = parsed
        return parsed
      }
    }
  } catch (err) {
    globalThis.logger?.warn?.(`[miao-item-wiki] 读取光锥故事缓存失败: ${err.message}`)
  }
  const empty = {}
  if (cacheFile === CACHE_FILE) memoryCache = empty
  return empty
}

function saveDiskCache (cache, cacheFile = CACHE_FILE) {
  try {
    fs.mkdirSync(path.dirname(cacheFile), { recursive: true })
    const tmpFile = `${cacheFile}.tmp.${process.pid}`
    fs.writeFileSync(tmpFile, JSON.stringify(cache, null, 2), 'utf8')
    fs.renameSync(tmpFile, cacheFile)
  } catch (err) {
    globalThis.logger?.warn?.(`[miao-item-wiki] 写入光锥故事缓存失败: ${err.message}`)
  }
}

async function fetchJsonWithTimeout (url, fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== 'function') return null
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  try {
    const res = await fetchImpl(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'miao-plugin-item-wiki/1.0' }
    })
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

async function getNanokaLiveVersion (fetchImpl = globalThis.fetch) {
  if (nanokaVersionCache.version && Date.now() < nanokaVersionCache.expiresAt) {
    return nanokaVersionCache.version
  }
  const manifest = await fetchJsonWithTimeout('https://static.nanoka.cc/manifest.json', fetchImpl)
  const ver = manifest?.hsr?.live || manifest?.hsr?.latest || ''
  if (ver) {
    nanokaVersionCache = { version: String(ver), expiresAt: Date.now() + MANIFEST_TTL_MS }
  }
  return ver
}

async function fetchFromNanoka (id, fetchImpl = globalThis.fetch) {
  const ver = await getNanokaLiveVersion(fetchImpl)
  if (!ver) return ''
  const data = await fetchJsonWithTimeout(`https://static.nanoka.cc/hsr/${encodeURIComponent(ver)}/zh/lightcone/${encodeURIComponent(id)}.json`, fetchImpl)
  return normalizeStoryText(data?.Desc || data?.desc || data?.Description || '')
}

async function fetchFromYatta (id, fetchImpl = globalThis.fetch) {
  const data = await fetchJsonWithTimeout(`https://sr.yatta.moe/api/v2/cn/equipment/${encodeURIComponent(id)}`, fetchImpl)
  return normalizeStoryText(data?.data?.description || '')
}

/**
 * 获取星铁光锥故事简介（优先本地 -> 本地磁盘缓存 -> nanoka.cc -> sr.yatta.moe）
 * @param {string|number} id 光锥ID
 * @param {string} localDesc 本地 data.json 中的 desc
 * @param {{ fetchImpl?: Function, cacheFile?: string, allowNetwork?: boolean }} [opts]
 * @returns {Promise<{ text: string, paragraphs: string[], source: string }>}
 */
export async function resolveLightconeStory (id, localDesc = '', opts = {}) {
  const cleanedLocal = normalizeStoryText(localDesc)
  if (!isPlaceholderDesc(cleanedLocal)) {
    return {
      text: cleanedLocal,
      paragraphs: cleanedLocal.split(/\n+/).filter(Boolean),
      source: 'local'
    }
  }

  const key = String(id || '')
  if (!key) {
    return { text: '', paragraphs: [], source: 'none' }
  }

  const cacheFile = opts.cacheFile || CACHE_FILE
  const cache = loadDiskCache(cacheFile)
  if (cache[key]?.desc && !isPlaceholderDesc(cache[key].desc)) {
    const cachedText = normalizeStoryText(cache[key].desc)
    return {
      text: cachedText,
      paragraphs: cachedText.split(/\n+/).filter(Boolean),
      source: `cache:${cache[key].source || 'remote'}`
    }
  }

  if (opts.allowNetwork === false) {
    return { text: '', paragraphs: [], source: 'none' }
  }

  const fetchImpl = opts.fetchImpl || globalThis.fetch
  let fetched = await fetchFromNanoka(key, fetchImpl)
  let source = 'nanoka'
  if (isPlaceholderDesc(fetched)) {
    fetched = await fetchFromYatta(key, fetchImpl)
    source = 'yatta'
  }

  if (!isPlaceholderDesc(fetched)) {
    cache[key] = {
      desc: fetched,
      source,
      updatedAt: new Date().toISOString().slice(0, 10)
    }
    saveDiskCache(cache, cacheFile)
    return {
      text: fetched,
      paragraphs: fetched.split(/\n+/).filter(Boolean),
      source
    }
  }

  return { text: '', paragraphs: [], source: 'none' }
}
