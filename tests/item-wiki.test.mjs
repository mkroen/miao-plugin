import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

globalThis.logger = { debug () {}, mark () {}, info () {}, error () {}, warn () {}, trace () {} }

await import('../models/index.js')
const { resolveItemWikiQuery } = await import('../apps/wiki/ItemWikiResolver.js')
const { resolveLightconeStory } = await import('../apps/wiki/LightconeStoryCache.js')
const { buildWeaponWikiData } = await import('../apps/wiki/WeaponWiki.js')
const { buildArtifactWikiData } = await import('../apps/wiki/ArtifactWiki.js')

const mustMatch = [
  // SR Light Cones
  ['*水鸟光锥', '', 'weapon', 'sr', '你将起身歌唱'],
  ['*水鸟专武', '', 'weapon', 'sr', '你将起身歌唱'],
  ['＊水鸟专武', '', 'weapon', 'sr', '你将起身歌唱'],
  ['＊知更鸟晴歌专武', '', 'weapon', 'sr', '你将起身歌唱'],
  ['＊晴歌专武', '', 'weapon', 'sr', '你将起身歌唱'],
  ['*sp鸟专光', '', 'weapon', 'sr', '你将起身歌唱'],
  ['*你将起身歌唱', '', 'weapon', 'sr', '你将起身歌唱'],
  ['你将起身歌唱图鉴', '', 'weapon', 'sr', '你将起身歌唱'],
  ['#星铁水鸟光锥', 'sr', 'weapon', 'sr', '你将起身歌唱'],
  ['*昔涟专武', '', 'weapon', 'sr', '爱如此刻永恒'],
  ['*阿哈光锥', '', 'weapon', 'sr', '当第一声「阿哈」响起'],
  ['*当第一声阿哈响起', '', 'weapon', 'sr', '当第一声「阿哈」响起'],
  ['*水砂光锥', '', 'weapon', 'sr', '向浪花掷下盛夏'],
  ['*镜流光锥', '', 'weapon', 'sr', '此身为剑'],
  ['*丹恒腾荒专武', '', 'weapon', 'sr', '纵然山河万程'],
  ['*千冶刃光锥', '', 'weapon', 'sr', '灼尽炼狱的新骸'],
  ['*闪闪专武', '', 'weapon', 'sr', '所见即我'],
  ['*黑塔欢愉光锥', '', 'weapon', 'sr', '欢愉满溢祝福'],
  // GS Weapons
  ['#银昼', '', 'weapon', 'gs', '银昼'],
  ['#蝶变', '', 'weapon', 'gs', '蝶变'],
  ['#木偶专武', '', 'weapon', 'gs', '超越之匙'],
  ['#万叶专武', '', 'weapon', 'gs', '苍古自由之誓'],
  ['#枫原万叶专武', '', 'weapon', 'gs', '苍古自由之誓'],
  ['#苍古自由之誓', '', 'weapon', 'gs', '苍古自由之誓'],
  ['#护摩', '', 'weapon', 'gs', '护摩之杖'],
  ['银昼图鉴', '', 'weapon', 'gs', '银昼'],
  ['#木偶武器图鉴', '', 'weapon', 'gs', '超越之匙'],
  ['#辰砂之纺锤', '', 'weapon', 'gs', '辰砂之纺锤'],
  // GS Artifacts
  ['#黄金剧团', '', 'artifact', 'gs', '黄金剧团'],
  ['#炉火套', '', 'artifact', 'gs', '炉火融炼之心'],
  ['#遥天奉翠华引', '', 'artifact', 'gs', '遥天奉翠华引'],
  ['#猎人套', '', 'artifact', 'gs', '逐影猎人'],
  ['#辰砂', '', 'artifact', 'gs', '辰砂往生录'],
  ['#辰砂套', '', 'artifact', 'gs', '辰砂往生录'],
  ['#祭火之人', '', 'artifact', 'gs', '祭火之人'],
  // SR Relics
  ['*亚空异容所', '', 'artifact', 'sr', '亚空异容所'],
  ['*亚空套', '', 'artifact', 'sr', '亚空异容所'],
  ['*神的瞬息欢愉', '', 'artifact', 'sr', '神的瞬息欢愉'],
  ['*诗人套', '', 'artifact', 'sr', '哀歌覆国的诗人'],
  ['*贪噬禁果的异端', '', 'artifact', 'sr', '贪噬禁果的异端'],
  ['*救世主套', '', 'artifact', 'sr', '再创天地的救世主']
]

for (const [input, gameHint, expKind, expGame, expName] of mustMatch) {
  const hit = await resolveItemWikiQuery(input, gameHint)
  assert.ok(hit, `Expected match for ${JSON.stringify(input)} (gameHint=${gameHint}), got null`)
  assert.equal(hit.kind, expKind, `Kind mismatch for ${input}`)
  assert.equal(hit.game, expGame, `Game mismatch for ${input}`)
  assert.equal(hit.item.name, expName, `Name mismatch for ${input}: got ${hit.item.name}`)
}
console.log(`PASS mustMatch: ${mustMatch.length}/${mustMatch.length}`)

const mustNotMatch = [
  ['#沃雅妮莎武器', ''],
  ['#刻晴武器', ''],
  ['*水鸟武器', 'sr'],
  ['#武器', ''],
  ['#五星武器', ''],
  ['#武器记录', ''],
  ['*光锥记录', 'sr'],
  ['#圣遗物列表', ''],
  ['*遗器列表', 'sr'],
  ['#刻晴圣遗物', ''],
  ['*昔涟遗器', 'sr'],
  ['#刻晴', ''],
  ['#刻晴图鉴', ''],
  ['*昔涟图鉴', 'sr'],
  ['#猎人', ''],
  ['#嘟嘟可', ''],
  ['*救世主', 'sr'],
  ['*鼹鼠党', 'sr'],
  ['#剑', ''],
  ['#针', ''],
  ['#锁', ''],
  ['%银昼', 'zzz'],
  ['#绝区零加农转子', 'zzz'],
  ['水鸟光锥', ''],
  ['银昼', ''],
  ['我想要水鸟光锥', ''],
  ['这把银昼厉害吗', ''],
  ['#奥黛塔面板换专武', ''],
  ['#养成计算 雾切 80', ''],
  ['#银昼卡池', '']
]

for (const [input, gameHint] of mustNotMatch) {
  const hit = await resolveItemWikiQuery(input, gameHint)
  assert.equal(hit, null, `Expected NO match for ${JSON.stringify(input)} (gameHint=${gameHint}), got ${hit?.kind}:${hit?.game}:${hit?.item?.name}`)
}
console.log(`PASS mustNotMatch: ${mustNotMatch.length}/${mustNotMatch.length}`)

// Test LightconeStoryCache (offline mock + disk cache hit + offline graceful fallback)
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lc-story-test-'))
try {
  const cacheFile = path.join(tmpDir, 'sr-lightcone-desc.json')
  // Local real desc bypasses network
  const localRes = await resolveLightconeStory(20000, '本地文案第一段\n本地文案第二段', { cacheFile, allowNetwork: false })
  assert.equal(localRes.source, 'local')
  assert.deepEqual(localRes.paragraphs, ['本地文案第一段', '本地文案第二段'])

  // Offline graceful fallback
  const emptyRes = await resolveLightconeStory(23063, '？？？', { cacheFile, allowNetwork: false })
  assert.equal(emptyRes.source, 'none')
  assert.deepEqual(emptyRes.paragraphs, [])

  // Mocked remote fetch -> cached -> subsequent offline read hits cache
  let fetchCalls = 0
  const mockFetch = async (url) => {
    fetchCalls++
    if (url.includes('manifest.json')) {
      return { ok: true, json: async () => ({ hsr: { live: '4.7' } }) }
    }
    if (url.includes('/lightcone/23063.json')) {
      return { ok: true, json: async () => ({ Desc: '测试第一段\\n\\n测试第二段' }) }
    }
    return { ok: false }
  }
  const remoteRes = await resolveLightconeStory(23063, '？？？', { cacheFile, fetchImpl: mockFetch })
  assert.equal(remoteRes.source, 'nanoka')
  assert.deepEqual(remoteRes.paragraphs, ['测试第一段', '测试第二段'])
  assert.ok(fs.existsSync(cacheFile), 'Cache file should be persisted')

  const cachedRes = await resolveLightconeStory(23063, '？？？', { cacheFile, allowNetwork: false })
  assert.equal(cachedRes.source, 'cache:nanoka')
  assert.deepEqual(cachedRes.paragraphs, ['测试第一段', '测试第二段'])
  console.log(`PASS LightconeStoryCache (mock fetchCalls=${fetchCalls})`)
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true })
}

// Verify view-data builders across representative items (offline)
const srHit = await resolveItemWikiQuery('*水鸟光锥', 'sr')
const srView = await buildWeaponWikiData(srHit.item, { sigCharName: srHit.sigCharName, allowNetwork: false })
assert.equal(srView.name, '你将起身歌唱')
assert.equal(srView.stats.summary.length, 3)
assert.equal(srView.stats.summary[0].value, '1164')
assert.equal(srView.stats.summary[1].value, '582')
assert.equal(srView.stats.summary[2].value, '397')
assert.ok(srView.passiveHtml.includes('30'))
assert.equal(srView.materials.length, 8)
assert.equal(srView.materials[0].countText, '883,000')
assert.equal(srView.materials[4].countText, '166')
assert.equal(srView.sigChar?.name, '知更鸟•晴歌')

const gsHit = await resolveItemWikiQuery('#银昼', 'gs')
const gsView = await buildWeaponWikiData(gsHit.item, { allowNetwork: false })
assert.equal(gsView.name, '银昼')
assert.equal(gsView.stats.summary.length, 2)
assert.equal(gsView.stats.summary[0].value, '674')
assert.equal(gsView.stats.summary[1].value, '44.1%')
assert.ok(gsView.passiveHtml.includes('40'))
assert.equal(gsView.materialSeries.length, 3)
assert.equal(gsView.materialSeries[0].countSeq, '5/14/14/6')
assert.equal(gsView.materialSeries[0].scheduleDays, '周三六日')
assert.equal(gsView.sigChar?.name, '安娜丝塔夏')

const gsArtHit = await resolveItemWikiQuery('#遥天奉翠华引', 'gs')
const gsArtView = buildArtifactWikiData(gsArtHit.item)
assert.equal(gsArtView.pieces.length, 5)
assert.equal(gsArtView.effects.length, 2)

const srArtHit = await resolveItemWikiQuery('*亚空异容所', 'sr')
const srArtView = buildArtifactWikiData(srArtHit.item)
assert.equal(srArtView.pieces.length, 2)
assert.equal(srArtView.effects.length, 1)

console.log('PASS all view-model assertions!')
if (process.argv[1]?.endsWith('item-wiki.test.mjs')) {
  process.exit(0)
}
