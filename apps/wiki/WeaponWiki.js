import fs from 'node:fs'
import path from 'node:path'
import lodash from 'lodash'
import { Common, Data } from '#miao'
import { Character } from '#miao.models'
import { miaoPath } from '#miao.path'
import { resolveLightconeStory } from './LightconeStoryCache.js'
import { findSignatureCharacterForWeapon } from './ItemWikiResolver.js'

const GS_WEAPON_TYPE_LABEL = {
  sword: '单手剑',
  claymore: '双手剑',
  polearm: '长柄武器',
  catalyst: '法器',
  bow: '弓'
}

const GS_BONUS_META = {
  atkPct: { label: '攻击力', unit: '%', digits: 1 },
  hpPct: { label: '生命值', unit: '%', digits: 1 },
  defPct: { label: '防御力', unit: '%', digits: 1 },
  cpct: { label: '暴击率', unit: '%', digits: 1 },
  cdmg: { label: '暴击伤害', unit: '%', digits: 1 },
  recharge: { label: '元素充能', unit: '%', digits: 1 },
  phy: { label: '物理伤害', unit: '%', digits: 1 },
  mastery: { label: '元素精通', unit: '', digits: 0 }
}

const GS_WEAPON_PROMOTE_STAR = {
  weapon: [2, 3, 3, 4, 4, 5],
  monster: [2, 2, 3, 3, 4, 4],
  normal: [1, 1, 2, 2, 3, 3]
}

const GS_WEAPON_PROMOTE_COST = {
  5: [[5, 5, 3, 10000], [5, 18, 12, 20000], [9, 9, 9, 30000], [5, 18, 14, 45000], [9, 14, 9, 55000], [6, 27, 18, 65000]],
  4: [[3, 3, 2, 5000], [3, 12, 8, 15000], [6, 6, 6, 20000], [3, 12, 9, 30000], [6, 9, 6, 35000], [4, 18, 12, 45000]],
  3: [[2, 2, 1, 5000], [2, 8, 5, 10000], [4, 4, 4, 15000], [2, 8, 6, 20000], [4, 6, 4, 25000], [3, 12, 8, 30000]],
  2: [[1, 1, 1, 5000], [1, 5, 4, 5000], [3, 3, 3, 10000], [1, 5, 4, 15000]],
  1: [[1, 1, 1, 0], [1, 4, 2, 5000], [2, 2, 2, 5000], [1, 4, 3, 10000]]
}

// 星铁光锥 Lv.1 -> 80 升级（含经验书与升级信用点）+ 晋阶总计，与游戏及 Atlas 图鉴口径一致
const SR_LIGHTCONE_UPGRADE_EXP = {
  5: { aether: 166, totalCredits: 883000 },
  4: { aether: 133, totalCredits: 706500 },
  3: { aether: 100, totalCredits: 531000 }
}

const GS_DAILY_CITIES = ['蒙德', '璃月', '稻妻', '须弥', '枫丹', '纳塔', '挪德卡莱', '至冬']
const GS_DAILY_DAYS = { 1: '周一四日', 2: '周二五日', 3: '周三六日' }

const SR_PATH_ICON_MAP = {
  存护: 'meta-sr/public/icons/type-存护.webp',
  丰饶: 'meta-sr/public/icons/type-丰饶.webp',
  毁灭: 'meta-sr/public/icons/type-毁灭.webp',
  同谐: 'meta-sr/public/icons/type-同协.webp',
  虚无: 'meta-sr/public/icons/type-虚无.webp',
  巡猎: 'meta-sr/public/icons/type-巡猎.webp',
  智识: 'meta-sr/public/icons/type-智识.webp',
  欢愉: 'meta-sr/public/icons/type-欢愉.webp',
  记忆: 'wiki/imgs/type-记忆.png'
}

let gsMatSeriesIndex = null
let gsDailyWeaponMap = null
let srMaterialData = null

function resExists (relPath) {
  if (!relPath) return false
  return fs.existsSync(path.join(miaoPath, 'resources', relPath))
}

function escapeHtml (str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function formatNum (val, digits = 1) {
  const num = Number(val)
  if (!Number.isFinite(num)) return String(val ?? '')
  if (digits <= 0) return String(Math.round(num))
  return num.toFixed(digits).replace(/\.0+$/, '').replace(/(\.\d*[1-9])0+$/, '$1')
}

function formatComma (num) {
  const n = Math.round(Number(num) || 0)
  return n.toLocaleString('en-US')
}

function formatValueList (values, pctSuffix = false) {
  const list = (values || []).map(v => String(v ?? '').trim()).filter(Boolean)
  if (list.length === 0) return ''
  const unique = [...new Set(list)]
  if (unique.length === 1) {
    const only = pctSuffix && !unique[0].endsWith('%') ? `${unique[0]}%` : unique[0]
    return `<span class="hl-val">${escapeHtml(only)}</span>`
  }

  const allPct = pctSuffix || list.every(v => v.endsWith('%'))
  if (allPct) {
    const stripped = list.map(v => v.replace(/%$/, ''))
    return `<span class="hl-val">${stripped.map(escapeHtml).join('/')}%</span>`
  }
  return `<span class="hl-val">${list.map(escapeHtml).join('/')}</span>`
}

function getGsMatSeriesIndex () {
  if (gsMatSeriesIndex) return gsMatSeriesIndex
  gsMatSeriesIndex = {}
  const matData = Data.readJSON('resources/meta-gs/material/data.json', 'miao') || {}
  lodash.forEach(matData, (ds) => {
    const byStar = {}
    if (ds?.items) {
      lodash.forEach(ds.items, (item) => {
        if (item?.star) byStar[item.star] = item
      })
    } else if (ds?.star) {
      byStar[ds.star] = ds
    }
    const entry = { root: ds, byStar }
    if (ds?.name) gsMatSeriesIndex[ds.name] = entry
    lodash.forEach(ds?.items || {}, (item) => {
      if (item?.name) gsMatSeriesIndex[item.name] = entry
    })
  })
  return gsMatSeriesIndex
}

async function getGsDailyWeaponMap () {
  if (gsDailyWeaponMap) return gsDailyWeaponMap
  gsDailyWeaponMap = {}
  try {
    const daily = await Data.importDefault('resources/meta-gs/material/daily.js', 'miao')
    const weaponDaily = daily?.weapon || {}
    for (const [dayKey, arr] of Object.entries(weaponDaily)) {
      if (!Array.isArray(arr)) continue
      arr.forEach((prefix, colIdx) => {
        gsDailyWeaponMap[prefix] = {
          days: GS_DAILY_DAYS[dayKey] || '',
          city: GS_DAILY_CITIES[colIdx] || ''
        }
      })
    }
  } catch {
    // 忽略读取异常
  }
  return gsDailyWeaponMap
}

function getSrMaterialData () {
  if (!srMaterialData) {
    srMaterialData = Data.readJSON('resources/meta-sr/material/data.json', 'miao') || {}
  }
  return srMaterialData
}

function extractSeriesLabel (name = '', dailyMap = {}) {
  for (const prefix of Object.keys(dailyMap)) {
    if (name.startsWith(prefix)) return `${prefix}系列`
  }
  const idx = name.indexOf('的')
  if (idx >= 2 && idx <= 5) return `${name.slice(0, idx)}系列`
  return name.length > 5 ? `${name.slice(0, 4)}系列` : `${name}系列`
}

function buildGsPassiveHtml (detail) {
  const text = detail?.affixData?.text || ''
  if (!text) return ''
  const datas = detail?.affixData?.datas || {}
  const escaped = escapeHtml(text).replace(/\n/g, '<br/>')
  return escaped.replace(/\$\[(\d+)\]/g, (_, idx) => {
    const arr = datas[idx]
    if (!Array.isArray(arr) || arr.length === 0) return ''
    return formatValueList(arr, false)
  })
}

function buildSrPassiveHtml (detail) {
  const skill = detail?.skill
  if (!skill?.desc) return ''
  const tables = skill.tables || {}
  let desc = String(skill.desc)
    .replace(/\\n/g, '<br/>')
    .replace(/\n/g, '<br/>')
  desc = desc.replace(/\$(\d+)\[(i|f1|f2)\](%?)/g, (_, idx, fmt, pct) => {
    const arr = tables[idx]
    if (!Array.isArray(arr) || arr.length === 0) return ''
    const digits = fmt === 'f2' ? 2 : 1
    const formatted = arr.map(v => formatNum(v, digits))
    return formatValueList(formatted, pct === '%')
  })
  return desc
}

function buildCompactStoryLines (paragraphs = [], maxLines = 4, maxChars = 135) {
  if (!Array.isArray(paragraphs) || paragraphs.length === 0) return []
  const lines = []
  let total = 0
  for (const raw of paragraphs) {
    const p = String(raw || '').trim()
    if (!p) continue
    if (lines.length >= maxLines || total >= maxChars) break
    const remaining = maxChars - total
    if (p.length > remaining + 12 && lines.length > 0) break
    if (p.length > maxChars) {
      lines.push(`${p.slice(0, maxChars - 1)}…`)
      break
    }
    lines.push(p)
    total += p.length
  }
  return lines
}

async function buildGsMaterialSeries (weapon, detail) {
  const mats = detail?.materials || {}
  const stages = GS_WEAPON_PROMOTE_COST[weapon.star] || []
  if (!mats.weapon && !mats.monster && !mats.normal) return []

  const seriesIdx = getGsMatSeriesIndex()
  const dailyMap = await getGsDailyWeaponMap()

  const buckets = {
    weapon: { label: '炼武秘境', countsByStar: new Map(), rawName: mats.weapon },
    monster: { label: '精英怪物掉落', countsByStar: new Map(), rawName: mats.monster },
    normal: { label: '普通怪物掉落', countsByStar: new Map(), rawName: mats.normal }
  }

  for (let i = 0; i < stages.length; i++) {
    const [wCnt, mCnt, nCnt] = stages[i]
    const wStar = GS_WEAPON_PROMOTE_STAR.weapon[i]
    const mStar = GS_WEAPON_PROMOTE_STAR.monster[i]
    const nStar = GS_WEAPON_PROMOTE_STAR.normal[i]
    if (wCnt) buckets.weapon.countsByStar.set(wStar, (buckets.weapon.countsByStar.get(wStar) || 0) + wCnt)
    if (mCnt) buckets.monster.countsByStar.set(mStar, (buckets.monster.countsByStar.get(mStar) || 0) + mCnt)
    if (nCnt) buckets.normal.countsByStar.set(nStar, (buckets.normal.countsByStar.get(nStar) || 0) + nCnt)
  }

  const rows = []
  for (const typeKey of ['weapon', 'monster', 'normal']) {
    const b = buckets[typeKey]
    if (!b.rawName || b.countsByStar.size === 0) continue
    const series = seriesIdx[b.rawName]
    const stars = [...b.countsByStar.keys()].sort((a, b2) => a - b2)
    const topStar = stars[stars.length - 1]
    const topItem = series?.byStar?.[topStar] || series?.root || { name: b.rawName, type: typeKey, star: topStar }
    const iconRel = `meta-gs/material/${topItem.type}/${topItem.name}.webp`
    const countSeq = stars.map(s => b.countsByStar.get(s)).join('/')

    let scheduleDays = ''
    let scheduleCity = ''
    if (typeKey === 'weapon') {
      for (const [prefix, info] of Object.entries(dailyMap)) {
        if (topItem.name.startsWith(prefix) || b.rawName.startsWith(prefix)) {
          scheduleDays = info.days
          scheduleCity = info.city
          break
        }
      }
    }

    rows.push({
      type: typeKey,
      seriesName: typeKey === 'weapon' ? extractSeriesLabel(topItem.name, dailyMap) : `${topItem.name}`,
      subText: typeKey === 'weapon' ? (scheduleCity || '武器突破秘境') : b.label,
      scheduleDays,
      countSeq,
      star: topItem.star || topStar,
      icon: resExists(iconRel) ? iconRel : ''
    })
  }
  return rows
}

function buildSrMaterials (weapon, detail, opts = {}) {
  const matData = getSrMaterialData()
  const totals = new Map()
  const attrMap = detail?.attr || {}

  for (const stage of Object.values(attrMap)) {
    const cost = stage?.cost || {}
    for (const [id, cnt] of Object.entries(cost)) {
      const num = Number(cnt) || 0
      if (!num) continue
      totals.set(id, (totals.get(id) || 0) + num)
    }
  }

  const expMeta = SR_LIGHTCONE_UPGRADE_EXP[weapon.star] || SR_LIGHTCONE_UPGRADE_EXP[5]
  const talentItems = []
  const normalItems = []

  for (const [id, count] of totals.entries()) {
    if (id === '2') continue
    const info = matData[id]
    if (!info) continue
    const iconRel = `meta-sr/material/${info.type}/${info.name}.webp`
    const entry = {
      name: info.name,
      type: info.type,
      star: info.star || 3,
      count,
      countText: formatComma(count),
      icon: resExists(iconRel) ? iconRel : ''
    }
    if (info.type === 'talent') talentItems.push(entry)
    else normalItems.push(entry)
  }

  // 与 Atlas 一致：按星级从高到低排列（15 / 12 / 4 与 14 / 20 / 20）
  talentItems.sort((a, b) => b.star - a.star)
  normalItems.sort((a, b) => b.star - a.star)

  const creditIcon = 'meta-sr/material/virtual/信用点.webp'
  const aetherIcon = opts.extraAssetMap?.aether || (resExists('wiki/imgs/refined-aether.png') ? 'wiki/imgs/refined-aether.png' : '')

  const row1 = [
    {
      name: '信用点',
      type: 'virtual',
      star: 3,
      count: expMeta.totalCredits,
      countText: formatComma(expMeta.totalCredits),
      icon: resExists(creditIcon) ? creditIcon : ''
    },
    ...talentItems
  ]

  const row2 = [
    {
      name: '提纯以太',
      type: 'exp',
      star: 4,
      count: expMeta.aether,
      countText: formatComma(expMeta.aether),
      icon: aetherIcon
    },
    ...normalItems
  ]

  return [...row1, ...row2]
}

function buildGsStats (weapon, detail) {
  const attr = detail?.attr || {}
  const atkMap = attr.atk || {}
  const bonusKey = attr.bonusKey || ''
  const bonusMap = attr.bonusData || {}
  const bonusMeta = GS_BONUS_META[bonusKey] || null
  const maxLv = weapon.star <= 2 ? 70 : 90

  const formatBonus = (val) => {
    if (!bonusMeta || val === undefined || val === null) return '-'
    return `${formatNum(val, bonusMeta.digits)}${bonusMeta.unit}`
  }

  const lv1Atk = atkMap['1']
  const lvMaxAtk = atkMap[String(maxLv)]
  const lv1Bonus = bonusMap['1']
  const lvMaxBonus = bonusMap[String(maxLv)]

  const keySteps = weapon.star <= 2 ? ['1', '40+', '70'] : ['1', '40+', '70+', '90']
  const miniGrowth = keySteps
    .filter(k => atkMap[k] !== undefined)
    .map(k => ({
      lv: `Lv.${k.replace('+', '')}`,
      atk: String(Math.round(Number(atkMap[k]))),
      bonus: bonusMeta ? formatBonus(bonusMap[k]) : ''
    }))

  return {
    maxLv,
    hasBonus: Boolean(bonusMeta && lvMaxBonus !== undefined),
    bonusLabel: bonusMeta?.label || '',
    summary: [
      {
        label: '基础攻击',
        value: lvMaxAtk !== undefined ? String(Math.round(Number(lvMaxAtk))) : '-',
        sub: lv1Atk !== undefined ? `Lv.1 ${Math.round(Number(lv1Atk))}` : ''
      },
      ...(bonusMeta && lvMaxBonus !== undefined
        ? [{
            label: bonusMeta.label,
            value: formatBonus(lvMaxBonus),
            sub: lv1Bonus !== undefined ? `Lv.1 ${formatBonus(lv1Bonus)}` : ''
          }]
        : [])
    ],
    miniGrowth
  }
}

function buildSrStats (weapon, detail) {
  const lv1 = detail?.attr?.['0'] ? weapon.calcAttr(1, 0) : null
  const lv80Calc = detail?.attr?.['6'] ? weapon.calcAttr(80, 6) : detail?.baseAttr
  const roundStat = (v) => (v !== undefined && v !== null ? String(Math.round(Number(v))) : '-')

  return {
    maxLv: 80,
    summary: [
      { label: '生命值', value: roundStat(lv80Calc?.hp), sub: lv1 ? `Lv.1 ${roundStat(lv1.hp)}` : '' },
      { label: '攻击力', value: roundStat(lv80Calc?.atk), sub: lv1 ? `Lv.1 ${roundStat(lv1.atk)}` : '' },
      { label: '防御力', value: roundStat(lv80Calc?.def), sub: lv1 ? `Lv.1 ${roundStat(lv1.def)}` : '' }
    ]
  }
}

function resolveCharacterAvatar (charName, game) {
  if (!charName) return null
  const char = Character.get(charName, game)
  if (!char) return null
  const displayName = char.displayName || char.name
  const faceRel = game === 'sr'
    ? `meta-sr/character/${char.name}/imgs/face.webp`
    : `meta-gs/character/${char.name}/imgs/face.webp`
  return {
    name: displayName,
    face: resExists(faceRel) ? faceRel : ''
  }
}

export async function buildWeaponWikiData (weapon, opts = {}) {
  const isSr = weapon.game === 'sr'
  const detail = weapon.detail || {}
  const sigCharName = opts.sigCharName || await findSignatureCharacterForWeapon(weapon.name, weapon.game)
  const sigChar = resolveCharacterAvatar(sigCharName, weapon.game)
  const stars = Array.from({ length: Math.max(1, Math.min(5, Number(weapon.star) || 3)) }, (_, i) => i + 1)

  if (isSr) {
    const splashRel = `meta-sr/weapon/${weapon.type}/${weapon.name}/splash.webp`
    const iconRel = `meta-sr/weapon/${weapon.type}/${weapon.name}/icon.webp`
    let pathIconRel = SR_PATH_ICON_MAP[weapon.type] || ''
    if (weapon.type === '记忆' && opts.extraAssetMap?.memoryPath) {
      pathIconRel = opts.extraAssetMap.memoryPath
    } else if (!resExists(pathIconRel)) {
      pathIconRel = ''
    }

    const story = await resolveLightconeStory(weapon.id, detail.desc || '', {
      allowNetwork: opts.allowNetwork !== false,
      fetchImpl: opts.fetchImpl,
      cacheFile: opts.cacheFile
    })
    const storySnippetLines = buildCompactStoryLines(story.paragraphs, 4, 130)
    const stats = buildSrStats(weapon, detail)
    const materials = buildSrMaterials(weapon, detail, opts)

    return {
      isSr: true,
      game: 'sr',
      id: weapon.id,
      name: weapon.name,
      star: weapon.star,
      stars,
      typeLabel: weapon.type,
      typeLabelSpaced: weapon.type.split('').join(' '),
      typeIcon: pathIconRel,
      sigChar,
      heroImg: resExists(splashRel) ? splashRel : (resExists(iconRel) ? iconRel : ''),
      iconImg: resExists(iconRel) ? iconRel : '',
      awakenImg: '',
      passiveTitle: detail?.skill?.name || '光锥技能',
      passiveHtml: buildSrPassiveHtml(detail),
      stats,
      materials,
      storySnippetLines,
      storySource: story.source,
      bodyClass: `weapon-wiki-page sr-mode star-${weapon.star}`
    }
  }

  // Genshin Weapon
  const gachaRel = `meta-gs/weapon/${weapon.type}/${weapon.name}/gacha.webp`
  const awakenRel = `meta-gs/weapon/${weapon.type}/${weapon.name}/awaken.webp`
  const iconRel = `meta-gs/weapon/${weapon.type}/${weapon.name}/icon.webp`
  const typeIconRel = `common/item/atk-${weapon.type}.webp`
  const stats = buildGsStats(weapon, detail)
  const materialSeries = await buildGsMaterialSeries(weapon, detail)
  const passiveHtml = buildGsPassiveHtml(detail)
  const rawDesc = String(detail.desc || '').trim()
  const descText = rawDesc && !/^[？?]+$/.test(rawDesc) ? rawDesc.replace(/\\n/g, ' ').replace(/\n+/g, ' ') : ''

  return {
    isSr: false,
    game: 'gs',
    id: weapon.id,
    name: weapon.name,
    star: weapon.star,
    stars,
    typeLabel: GS_WEAPON_TYPE_LABEL[weapon.type] || weapon.type,
    typeIcon: resExists(typeIconRel) ? typeIconRel : '',
    sigChar,
    heroImg: resExists(gachaRel) ? gachaRel : (resExists(awakenRel) ? awakenRel : (resExists(iconRel) ? iconRel : '')),
    iconImg: resExists(iconRel) ? iconRel : '',
    awakenImg: resExists(awakenRel) ? awakenRel : '',
    passiveTitle: detail.affixTitle || (passiveHtml ? '武器效果' : ''),
    passiveHtml,
    stats,
    materialSeries,
    descText,
    storySource: 'local',
    bodyClass: `weapon-wiki-page gs-mode star-${weapon.star}`
  }
}

const WeaponWiki = {
  async render (e, hit) {
    const viewData = await buildWeaponWikiData(hit.item, {
      sigCharName: hit.sigCharName || ''
    })
    return await Common.render('wiki/weapon-wiki', {
      ...viewData,
      elem: hit.game === 'sr' ? 'sr' : 'geo'
    }, { e, scale: 1.4 })
  }
}

export default WeaponWiki
