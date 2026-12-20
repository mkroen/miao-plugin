import fs from 'node:fs'
import path from 'node:path'
import lodash from 'lodash'
import { Common, Data, Meta } from '#miao'
import { miaoPath } from '#miao.path'
import { CUSTOM_ARTIFACT_ALIAS } from './ItemWikiAlias.js'

const GS_SLOT_LABEL = {
  1: '生之花',
  2: '死之羽',
  3: '时之沙',
  4: '空之杯',
  5: '理之冠'
}

const SR_SLOT_LABEL = {
  1: '头部',
  2: '手部',
  3: '躯干',
  4: '脚部',
  5: '位面球',
  6: '连结绳'
}

let rawArtifactCache = { gs: null, sr: null }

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

function getRawArtifactByName (name, game) {
  if (!rawArtifactCache[game]) {
    const raw = Data.readJSON(`resources/meta-${game}/artifact/data.json`, 'miao') || {}
    const byName = {}
    lodash.forEach(raw, (ds) => {
      if (ds?.name) byName[ds.name] = ds
    })
    rawArtifactCache[game] = byName
  }
  return rawArtifactCache[game][name] || null
}

function formatGsSkillHtml (text = '') {
  const escaped = escapeHtml(text).replace(/\n/g, '<br/>')
  return escaped.replace(/(\d+(?:\.\d+)?(?:%|秒|层|点|次|名|个)?)/g, '<span class="hl-val">$1</span>')
}

function formatSrSkillHtml (text = '') {
  return String(text || '')
    .replace(/\\n/g, '<br/>')
    .replace(/\n/g, '<br/>')
}

function collectDisplayAliases (setName, game) {
  const list = []
  const seen = new Set([setName])
  const push = (a) => {
    const s = String(a || '').trim()
    if (!s || /^\d+$/.test(s) || seen.has(s)) return
    seen.add(s)
    list.push(s)
  }

  const artiSetInstance = Meta.create(game, 'artiSet')
  const setId = artiSetInstance?.getId?.(setName)
  if (setId) {
    for (const [alias, id] of Object.entries(artiSetInstance.alias || {})) {
      if (String(id) === String(setId)) push(alias)
    }
  }
  for (const a of CUSTOM_ARTIFACT_ALIAS[game]?.[setName] || []) {
    push(a)
  }

  // 优先展示简短易记的常见简称，最多 6 个
  return list.sort((a, b) => a.length - b.length).slice(0, 6)
}

export function buildArtifactWikiData (artiSet) {
  const game = artiSet.game === 'sr' ? 'sr' : 'gs'
  const isSr = game === 'sr'
  const raw = getRawArtifactByName(artiSet.name, game) || {}
  const skillsMap = raw.skills || {}

  const effects = []
  for (const count of ['1', '2', '4']) {
    if (skillsMap[count]) {
      effects.push({
        label: `${count}件套`,
        html: isSr ? formatSrSkillHtml(skillsMap[count]) : formatGsSkillHtml(skillsMap[count])
      })
    }
  }

  const slotLabels = isSr ? SR_SLOT_LABEL : GS_SLOT_LABEL
  const pieces = []
  const idxs = raw.idxs || {}
  const sortedKeys = Object.keys(idxs).sort((a, b) => Number(a) - Number(b))
  for (const idx of sortedKeys) {
    const p = idxs[idx]
    if (!p?.name) continue
    const iconRel = isSr
      ? `meta-sr/artifact/${artiSet.name}/arti-${idx}.webp`
      : `meta-gs/artifact/imgs/${artiSet.name}/${idx}.webp`
    const desc = isSr ? String(p.desc || '').replace(/<[^>]+>/g, '').trim() : ''
    pieces.push({
      idx,
      slotLabel: slotLabels[idx] || `部位 ${idx}`,
      name: p.name,
      desc,
      icon: resExists(iconRel) ? iconRel : ''
    })
  }

  let coverIcon = ''
  if (isSr) {
    const coverRel = `meta-sr/artifact/${artiSet.name}/arti-0.webp`
    coverIcon = resExists(coverRel) ? coverRel : (pieces[0]?.icon || '')
  } else {
    coverIcon = pieces[0]?.icon || ''
  }

  let categoryLabel = '圣遗物套装'
  if (isSr) {
    categoryLabel = skillsMap['4'] ? '隧洞遗器 · 四件套' : '位面饰品 · 二件套'
  } else if (skillsMap['1'] && !skillsMap['2']) {
    categoryLabel = '圣遗物 · 单件礼冠'
  }

  return {
    isSr,
    game,
    name: artiSet.name,
    categoryLabel,
    aliases: collectDisplayAliases(artiSet.name, game),
    coverIcon,
    effects,
    pieces,
    bodyClass: `artifact-wiki-page ${isSr ? 'sr-mode' : 'gs-mode'} ${pieces.length <= 2 ? 'planar-mode' : ''}`
  }
}

const ArtifactWiki = {
  async render (e, hit) {
    const viewData = buildArtifactWikiData(hit.item)
    return await Common.render('wiki/artifact-wiki', {
      ...viewData,
      elem: hit.game === 'sr' ? 'sr' : 'geo'
    }, { e, scale: 1.4 })
  }
}

export default ArtifactWiki
