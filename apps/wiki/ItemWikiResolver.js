// 武器/光锥/圣遗物/遗器图鉴指令解析器（纯解析与精确字典匹配，严格防命令冲突）

import lodash from 'lodash'
import { Data, Meta } from '#miao'
import { Character, Weapon, ArtifactSet } from '#miao.models'
import {
  CUSTOM_CHAR_SIG_WEAPON,
  CUSTOM_WEAPON_ALIAS,
  CUSTOM_ARTIFACT_ALIAS,
  BLOCKED_BARE_NAMES
} from './ItemWikiAlias.js'

const ZZZ_PREFIX_REG = /^#?(?:%|％|绝区零|绝区)/
const SR_PREFIX_REG = /^#?(?:\*|＊|※|星铁|星轨|穹轨|星穹|崩铁|星穹铁道|崩坏星穹铁道|铁道)+/
const GS_PREFIX_REG = /^#?(?:原神|喵喵)+/
const HASH_PREFIX_REG = /^[#＃井]+/

export function normalizeLookupKey (str = '') {
  return String(str)
    .toLowerCase()
    .replace(/[\s·•・。，,、!！?？「」『』《》【】[\]()（）"'“”‘’\-—_~～:：@]/g, '')
    .trim()
}

let cachedIndex = null
let poolSigCache = null

async function loadPoolSignatureMap () {
  if (poolSigCache) return poolSigCache
  poolSigCache = { gs: {}, sr: {} }
  const sources = [
    { game: 'gs', path: 'resources/meta-gs/info/pool.js', exportName: 'poolDetail' },
    { game: 'sr', path: 'resources/meta-sr/info/index.js', exportName: 'poolDetailSr' }
  ]
  for (const src of sources) {
    try {
      const mod = await Data.importModule(src.path, 'miao')
      const pools = mod?.[src.exportName] || Object.values(mod || {}).find(v => Array.isArray(v)) || []
      for (const pool of pools) {
        const chars = pool?.char5 || []
        const weapons = pool?.weapon5 || []
        if (!Array.isArray(chars) || !Array.isArray(weapons) || chars.length !== weapons.length) continue
        for (let i = 0; i < chars.length; i++) {
          const charName = chars[i]
          const weaponName = weapons[i]
          if (!charName || !weaponName || poolSigCache[src.game][charName]) continue
          const charObj = Character.get(charName, src.game)
          const wepObj = Weapon.get(weaponName, src.game)
          if (charObj && wepObj && charObj.weapon === wepObj.type) {
            poolSigCache[src.game][charObj.name] = wepObj.name
          }
        }
      }
    } catch {
      // 忽略卡池索引缺失，继续使用静态映射
    }
  }
  return poolSigCache
}

function buildIndex () {
  if (cachedIndex) return cachedIndex

  const index = {
    gs: {
      weaponExact: new Map(),
      weaponNorm: new Map(),
      artifactExact: new Map(),
      artifactNorm: new Map(),
      charNorm: new Map()
    },
    sr: {
      weaponExact: new Map(),
      weaponNorm: new Map(),
      artifactExact: new Map(),
      artifactNorm: new Map(),
      charNorm: new Map()
    }
  }

  const registerMap = (exactMap, normMap, key, canonicalName, overwrite = false) => {
    if (!key || !canonicalName) return
    const k = String(key).trim()
    if (!k) return
    if (overwrite || !exactMap.has(k)) exactMap.set(k, canonicalName)
    const nk = normalizeLookupKey(k)
    if (nk && (overwrite || !normMap.has(nk))) normMap.set(nk, canonicalName)
  }

  for (const game of ['gs', 'sr']) {
    const bucket = index[game]

    // 1. 武器 / 光锥正名与标准别名
    Meta.forEach(game, 'weapon', (ds) => {
      if (!ds?.name) return
      registerMap(bucket.weaponExact, bucket.weaponNorm, ds.name, ds.name, true)
    })
    const wepMeta = Meta.getMeta(game, 'weapon') || {}
    // 从 Meta 实例提取已加载别名
    const wepInstance = Meta.create(game, 'weapon')
    lodash.forEach(wepInstance?.alias || {}, (id, alias) => {
      const ds = wepInstance.getData(id)
      if (ds?.name) registerMap(bucket.weaponExact, bucket.weaponNorm, alias, ds.name, false)
    })
    lodash.forEach(wepInstance?.abbr || {}, (abbr, id) => {
      const ds = wepInstance.getData(id)
      if (ds?.name) registerMap(bucket.weaponExact, bucket.weaponNorm, abbr, ds.name, false)
    })
    // 自定义补充武器别名
    lodash.forEach(CUSTOM_WEAPON_ALIAS[game], (aliases, canonicalName) => {
      if (!Weapon.get(canonicalName, game)) return
      for (const a of aliases) {
        registerMap(bucket.weaponExact, bucket.weaponNorm, a, canonicalName, false)
      }
    })
    // 保留未使用的 wepMeta 引用避免 lint 警告
    void wepMeta

    // 2. 圣遗物 / 遗器正名与标准别名
    const artiRaw = Data.readJSON(`resources/meta-${game}/artifact/data.json`, 'miao') || {}
    lodash.forEach(artiRaw, (ds) => {
      if (!ds?.name) return
      registerMap(bucket.artifactExact, bucket.artifactNorm, ds.name, ds.name, true)
    })
    const artiSetInstance = Meta.create(game, 'artiSet')
    lodash.forEach(artiSetInstance?.alias || {}, (id, alias) => {
      if (/^\d+$/.test(alias)) return
      const ds = artiSetInstance.getData(id)
      if (ds?.name) registerMap(bucket.artifactExact, bucket.artifactNorm, alias, ds.name, false)
    })
    lodash.forEach(artiSetInstance?.abbr || {}, (abbr, id) => {
      const ds = artiSetInstance.getData(id)
      if (ds?.name) registerMap(bucket.artifactExact, bucket.artifactNorm, abbr, ds.name, false)
    })
    lodash.forEach(CUSTOM_ARTIFACT_ALIAS[game], (aliases, canonicalName) => {
      if (!ArtifactSet.get(canonicalName, game)) return
      for (const a of aliases) {
        registerMap(bucket.artifactExact, bucket.artifactNorm, a, canonicalName, false)
      }
    })

    // 3. 角色规范化索引（用于去标点匹配如「知更鸟晴歌」「丹恒腾荒」「千冶刃」）
    const charInstance = Meta.create(game, 'char')
    Meta.forEach(game, 'char', (ds) => {
      if (!ds?.name) return
      const nk = normalizeLookupKey(ds.name)
      if (nk && !bucket.charNorm.has(nk)) bucket.charNorm.set(nk, ds.name)
    })
    lodash.forEach(charInstance?.alias || {}, (id, alias) => {
      if (/^\d+$/.test(alias)) return
      const ds = charInstance.getData(id)
      if (!ds?.name) return
      const nk = normalizeLookupKey(alias)
      if (nk && !bucket.charNorm.has(nk)) bucket.charNorm.set(nk, ds.name)
    })
  }

  cachedIndex = index
  return index
}

function findWeaponDirect (query, game) {
  if (!query) return null
  const idx = buildIndex()[game]
  const exactName = idx.weaponExact.get(query)
  if (exactName) {
    const wep = Weapon.get(exactName, game)
    if (wep) return { weapon: wep, isCanonical: query === wep.name }
  }
  const direct = Weapon.get(query, game)
  if (direct) return { weapon: direct, isCanonical: query === direct.name }

  const normName = idx.weaponNorm.get(normalizeLookupKey(query))
  if (normName) {
    const wep = Weapon.get(normName, game)
    if (wep) return { weapon: wep, isCanonical: normalizeLookupKey(query) === normalizeLookupKey(wep.name) }
  }
  return null
}

function findArtifactDirect (query, game) {
  if (!query) return null
  const idx = buildIndex()[game]
  const exactName = idx.artifactExact.get(query)
  if (exactName) {
    const set = ArtifactSet.get(exactName, game)
    if (set) return { artiSet: set, isCanonical: query === set.name }
  }
  const direct = ArtifactSet.get(query, game)
  if (direct) return { artiSet: direct, isCanonical: query === direct.name }

  const normName = idx.artifactNorm.get(normalizeLookupKey(query))
  if (normName) {
    const set = ArtifactSet.get(normName, game)
    if (set) return { artiSet: set, isCanonical: normalizeLookupKey(query) === normalizeLookupKey(set.name) }
  }
  return null
}

function findCharacter (query, game) {
  if (!query) return null
  let char = Character.get(query, game)
  if (char) return char
  const normName = buildIndex()[game].charNorm.get(normalizeLookupKey(query))
  if (normName) {
    char = Character.get(normName, game)
    if (char) return char
  }
  return null
}

async function resolveCharSignatureWeapon (charQuery, game) {
  if (!charQuery) return null

  // 1. 先直接查「<输入>专武」或「<输入>光锥」（兼容 温迪新专武、大团长专武、黑塔毁灭光锥 等）
  const directCandidates = game === 'sr'
    ? [`${charQuery}专武`, `${charQuery}光锥`]
    : [`${charQuery}专武`]
  for (const cand of directCandidates) {
    const hit = findWeaponDirect(cand, game)
    if (hit) return { weapon: hit.weapon, sigCharName: '' }
  }

  // 2. 通过角色别名解析出标准角色名，再查专武
  const char = findCharacter(charQuery, game)
  if (!char) return null

  const baseChar = Character.getBaseId ? Character.get(Character.getBaseId(char.id), char.game) : null
  const namesToTry = [char.name]
  if (baseChar?.name && baseChar.name !== char.name) namesToTry.push(baseChar.name)

  for (const name of namesToTry) {
    // 2a. 上游 weapon/alias.js 或自定义别名里的 `<角色名>专武`
    const hit = findWeaponDirect(`${name}专武`, game)
    if (hit) return { weapon: hit.weapon, sigCharName: char.displayName || char.name }

    // 2b. 自定义补充角色->专武映射
    const customWepName = CUSTOM_CHAR_SIG_WEAPON[game]?.[name]
    if (customWepName) {
      const wep = Weapon.get(customWepName, game)
      if (wep) return { weapon: wep, sigCharName: char.displayName || char.name }
    }
  }

  // 2c. 自动从卡池历史表推算未来新角色专武（同卡池同位置且武器类型/命途匹配）
  const poolMap = await loadPoolSignatureMap()
  for (const name of namesToTry) {
    const inferred = poolMap[game]?.[name]
    if (inferred) {
      const wep = Weapon.get(inferred, game)
      if (wep) return { weapon: wep, sigCharName: char.displayName || char.name }
    }
  }

  return null
}

/**
 * 反查某把武器/光锥对应的专武角色名（仅用于卡片头部的「参考适配角色」展示）
 */
export async function findSignatureCharacterForWeapon (weaponName, game) {
  if (!weaponName) return ''
  // 先查自定义映射
  for (const [charName, wepName] of Object.entries(CUSTOM_CHAR_SIG_WEAPON[game] || {})) {
    if (wepName === weaponName) return charName
  }
  // 再查 weapon 别名里的 `<角色名>专武`
  const wepInstance = Meta.create(game, 'weapon')
  const wepId = wepInstance?.getId?.(weaponName)
  if (wepId) {
    for (const [alias, id] of Object.entries(wepInstance.alias || {})) {
      if (String(id) === String(wepId) && alias.endsWith('专武')) {
        const charPart = alias.slice(0, -2)
        const char = findCharacter(charPart, game)
        if (char && !char.name.includes('Pro')) {
          return char.displayName || char.name
        }
      }
    }
  }
  // 最后查卡池映射
  const poolMap = await loadPoolSignatureMap()
  for (const [charName, wepName] of Object.entries(poolMap[game] || {})) {
    if (wepName === weaponName) return charName
  }
  return ''
}

function parseInputEnvelope (rawMsg, gameHint = '') {
  if (!rawMsg || typeof rawMsg !== 'string') return null
  const msg = rawMsg.trim()
  if (!msg || msg.length > 40 || /\n/.test(msg)) return null

  // 绝区零命令直接放行，永不拦截
  if (gameHint === 'zzz' || ZZZ_PREFIX_REG.test(msg)) return null

  let body = msg
  let prefixKind = 'none' // 'sr' | 'gs' | 'hash' | 'none'

  if (SR_PREFIX_REG.test(body)) {
    prefixKind = 'sr'
    body = body.replace(SR_PREFIX_REG, '').trim()
  } else if (GS_PREFIX_REG.test(body)) {
    prefixKind = 'gs'
    body = body.replace(GS_PREFIX_REG, '').trim()
  } else if (HASH_PREFIX_REG.test(body)) {
    prefixKind = gameHint === 'sr' ? 'sr' : 'hash'
    body = body.replace(HASH_PREFIX_REG, '').trim()
  } else if (gameHint === 'sr') {
    prefixKind = 'sr'
  }

  // 去除可能残留的前导 #
  body = body.replace(HASH_PREFIX_REG, '').trim()
  if (!body) return null

  // 拆分尾部图鉴后缀
  let hasWikiSuffix = false
  if (/(?:图鉴|资料)$/.test(body)) {
    hasWikiSuffix = true
    body = body.replace(/(?:图鉴|资料)$/, '').trim()
  }

  // 无前缀时，必须以「图鉴/资料」结尾，防止普通群聊误触发
  if (prefixKind === 'none' && !hasWikiSuffix) return null
  if (!body) return null

  // 检测显式物品类型后缀
  let kindHint = 'any' // 'weapon' | 'sig_weapon' | 'artifact' | 'any'
  let gameHintFromSuffix = ''
  let core = body
  let isBareWeaponSuffix = false

  if (/(?:专武|专光)$/.test(body)) {
    kindHint = 'sig_weapon'
    if (body.endsWith('专光')) gameHintFromSuffix = 'sr'
    core = body.replace(/(?:专武|专光)$/, '').trim()
  } else if (/光锥$/.test(body)) {
    kindHint = 'weapon'
    gameHintFromSuffix = 'sr'
    core = body.replace(/光锥$/, '').trim()
  } else if (/武器$/.test(body)) {
    kindHint = 'weapon'
    isBareWeaponSuffix = !hasWikiSuffix
    core = body.replace(/武器$/, '').trim()
  } else if (/圣遗物$/.test(body)) {
    kindHint = 'artifact'
    gameHintFromSuffix = 'gs'
    core = body.replace(/圣遗物$/, '').trim()
  } else if (/遗器$/.test(body)) {
    kindHint = 'artifact'
    gameHintFromSuffix = 'sr'
    core = body.replace(/遗器$/, '').trim()
  }

  if (!core) return null

  // 决定搜索的游戏顺序
  let games = ['gs']
  if (prefixKind === 'sr') {
    games = ['sr']
  } else if (prefixKind === 'gs') {
    games = ['gs']
  } else if (gameHintFromSuffix) {
    games = [gameHintFromSuffix]
  } else if (prefixKind === 'hash') {
    games = ['gs']
  } else {
    // 无前缀但带「图鉴」：同时支持原神与星铁
    games = ['gs', 'sr']
  }

  return {
    raw: msg,
    body,
    core,
    prefixKind,
    hasWikiSuffix,
    kindHint,
    isBareWeaponSuffix,
    games
  }
}

async function resolveInGame (parsed, game) {
  const { body, core, hasWikiSuffix, kindHint, isBareWeaponSuffix } = parsed

  // 规则保护：不带「图鉴」的 `#<角色名>武器` / `*<角色名>武器` 留给原有角色面板伤害指令，不抢占
  if (isBareWeaponSuffix) {
    if (findCharacter(core, game)) {
      return null
    }
    // 如果不是角色名，再检查是不是以「武器」结尾或直接是武器正名/别名
    const wHit = findWeaponDirect(body, game) || findWeaponDirect(core, game)
    if (wHit) {
      return { kind: 'weapon', game, item: wHit.weapon, matchedBy: 'weapon-suffix' }
    }
    return null
  }

  // 1. 显式专武/专光后缀：`#奥黛塔专武`、`*水鸟专武`、`*sp鸟专光`
  if (kindHint === 'sig_weapon') {
    const direct = findWeaponDirect(body, game)
    if (direct) return { kind: 'weapon', game, item: direct.weapon, matchedBy: 'sig-direct' }
    const sig = await resolveCharSignatureWeapon(core, game)
    if (sig) return { kind: 'weapon', game, item: sig.weapon, sigCharName: sig.sigCharName, matchedBy: 'sig-char' }
    return null
  }

  // 2. 显式武器/光锥后缀：`*水鸟光锥`、`*黑塔毁灭光锥`、`#奥黛塔武器图鉴`、`*你将起身歌唱光锥`
  if (kindHint === 'weapon') {
    // 先查整词（如「黑塔毁灭光锥」「加拉赫光锥」）
    const fullHit = findWeaponDirect(body, game)
    if (fullHit) return { kind: 'weapon', game, item: fullHit.weapon, matchedBy: 'weapon-full' }
    // 再查去掉后缀后是否本身就是武器/光锥名（如 `*你将起身歌唱光锥`、`#银昼武器图鉴`）
    const coreHit = findWeaponDirect(core, game)
    if (coreHit) return { kind: 'weapon', game, item: coreHit.weapon, matchedBy: 'weapon-core' }
    // 再按角色专武反查（如 `*水鸟光锥`、`#安娜丝塔夏武器图鉴`）
    const sig = await resolveCharSignatureWeapon(core, game)
    if (sig) return { kind: 'weapon', game, item: sig.weapon, sigCharName: sig.sigCharName, matchedBy: 'weapon-sig-char' }
    return null
  }

  // 3. 显式圣遗物/遗器后缀：`#黄金剧团圣遗物`、`#辰砂圣遗物`、`*诗人遗器`
  if (kindHint === 'artifact') {
    const aHit = findArtifactDirect(core, game) ||
      (core.endsWith('套') ? findArtifactDirect(core.slice(0, -1), game) : null)
    if (aHit) return { kind: 'artifact', game, item: aHit.artiSet, matchedBy: 'artifact-suffix' }
    return null
  }

  // 4. 显式以「套」结尾且能命中圣遗物/遗器（如 `#炉火套`、`#猎人套`、`#辰砂套`、`*亚空套`、`*救世主套`）
  if (body.endsWith('套') && body.length >= 2) {
    const aHit = findArtifactDirect(body, game) || findArtifactDirect(body.slice(0, -1), game)
    if (aHit) return { kind: 'artifact', game, item: aHit.artiSet, matchedBy: 'artifact-tao' }
  }

  // 5. 裸名称查询（如 `#银昼`、`#黄金剧团`、`*你将起身歌唱`、`*亚空异容所`、`银昼图鉴`）
  if (!hasWikiSuffix) {
    // 单字别名（如 剑 / 针 / 锁）与通用指令词在裸前缀下不触发
    if (body.length <= 1 || BLOCKED_BARE_NAMES.has(body)) return null
    // 裸词命中角色正名或别名时，不抢占角色卡片/面板指令（如 #猎人、#嘟嘟可、*救世主、*鼹鼠党）
    if (findCharacter(body, game)) return null
  }

  const wHit = findWeaponDirect(body, game)
  const aHit = findArtifactDirect(body, game)

  if (wHit && !aHit) {
    return { kind: 'weapon', game, item: wHit.weapon, matchedBy: 'bare-weapon' }
  }
  if (aHit && !wHit) {
    return { kind: 'artifact', game, item: aHit.artiSet, matchedBy: 'bare-artifact' }
  }
  if (wHit && aHit) {
    // 两边同时命中（例如 #辰砂）：正名完全一致者优先，否则沿用原 Atlas 习惯优先圣遗物套装
    if (wHit.isCanonical && !aHit.isCanonical) {
      return { kind: 'weapon', game, item: wHit.weapon, matchedBy: 'conflict-weapon-canonical' }
    }
    return { kind: 'artifact', game, item: aHit.artiSet, matchedBy: 'conflict-artifact-default' }
  }

  return null
}

/**
 * 解析装备图鉴请求
 * @param {string} rawMsg 原始或标准化后的消息文本
 * @param {string} [gameHint] 外部已识别的游戏标识（'gs' | 'sr' | 'zzz' | ''）
 * @returns {Promise<{ kind: 'weapon'|'artifact', game: 'gs'|'sr', item: any, sigCharName?: string, matchedBy: string }|null>}
 */
export async function resolveItemWikiQuery (rawMsg, gameHint = '') {
  const parsed = parseInputEnvelope(rawMsg, gameHint)
  if (!parsed) return null

  for (const game of parsed.games) {
    const hit = await resolveInGame(parsed, game)
    if (hit) return hit
  }
  return null
}
