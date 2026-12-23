import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

globalThis.logger = { debug () {}, mark () {}, info () {}, error () {}, warn () {}, trace () {} }

const { Character, Weapon, Avatar, Player } = await import('../models/index.js')
const { resolveItemWikiQuery } = await import('../apps/wiki/ItemWikiResolver.js')
const { buildWeaponWikiData } = await import('../apps/wiki/WeaponWiki.js')

// 1. Unknown character defense
assert.equal(Character.get(1599), false, '1599 should not exist')
assert.equal(Avatar.create({ id: 1599 }, 'sr'), false, 'Avatar.create(unknown sr) must return false')
assert.equal(Avatar.create({ id: 10000999 }, 'gs'), false, 'Avatar.create(unknown gs) must return false')

const testPlayer = new Player(999999999, 'sr')
testPlayer.save = () => {}
assert.equal(testPlayer.getAvatar(1599, false), false, 'getAvatar(unknown, false) returns false')
assert.equal(testPlayer.getAvatar(1599, true), false, 'getAvatar(unknown, true) returns false')
assert.equal(testPlayer.hasAvatar(1599), false, 'unknown id must not pollute _avatars')
assert.equal(testPlayer.getProfile(1599), false, 'getProfile(unknown) returns false')
assert.equal(testPlayer.setAvatar({ id: 1599, level: 80, cons: 0 }, 'mys'), false, 'setAvatar(unknown) returns false')

// Lazy raw object cleanup for unknown id
testPlayer._avatars['1599'] = { id: 1599, level: 60 }
assert.equal(testPlayer.getAvatar(1599, false), false, 'lazy unknown avatar returns false')
assert.equal(testPlayer.hasAvatar(1599), false, 'lazy unknown avatar cleaned from _avatars')

// setMysCharData with mix of 4.8 known + future unknown
testPlayer.setMysCharData({
  role: { level: 70, nickname: 'Test' },
  avatar_list: [
    { id: 1514, element: 'Ice', level: 80, rank: 0, equip: { name: '雨天请勿排班', rarity: 5, level: 80, promotion: 6, rank: 1 } },
    { id: 1515, element: 'Quantum', level: 80, rank: 0, equip: { name: '闪亮如她', rarity: 5, level: 80, promotion: 6, rank: 1 } },
    { id: 1599, element: 'Fire', level: 60, rank: 0, equip: { name: '未来光锥', rarity: 5, level: 60, promotion: 4, rank: 1 } }
  ]
})
assert.equal(testPlayer.hasAvatar(1514), true, '1514 艾莲 loaded')
assert.equal(testPlayer.hasAvatar(1515), true, '1515 耀嘉音 loaded')
assert.equal(testPlayer.hasAvatar(1599), false, '1599 skipped cleanly')

const avData = testPlayer.getAvatarData([1514, 1515, 1599])
assert.equal(avData[1514]?.name, '艾莲')
assert.equal(avData[1515]?.name, '耀嘉音')
assert.equal(avData[1599], undefined)

// 2. HSR 4.8 Character & Light Cone integrity
const pluginRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')
for (const [id, expectedName, expectedElem, expectedWeapon] of [
  [1514, '艾莲', '冰', '毁灭'],
  [1515, '耀嘉音', '量子', '同谐']
]) {
  const ch = Character.get(id)
  assert.ok(ch, `Character ${id} must exist`)
  assert.equal(ch.name, expectedName)
  assert.equal(ch.abbr, expectedName, `abbr must be clean display name for ${expectedName}`)
  assert.equal(ch.elem, expectedElem)
  assert.equal(ch.weaponType, expectedWeapon)
  assert.equal(ch.isRelease, true, `${expectedName} must be released`)
  const imgs = ch.getImgs()
  for (const key of ['face', 'splash', 'preview']) {
    const rel = imgs[key]?.replace(/^\//, '')
    const full = path.join(pluginRoot, 'resources', rel)
    assert.ok(fs.existsSync(full), `Missing img ${key} for ${expectedName}: ${full}`)
  }
  const lv80 = ch.getLvAttr(80, 6)
  assert.ok(lv80.atk > 400 && lv80.hp > 800, `lv80 attrs valid for ${expectedName}`)
}

for (const [id, expectedName, expectedType, queryChar] of [
  [23066, '雨天请勿排班', '毁灭', '艾莲'],
  [23067, '闪亮如她', '同谐', '耀嘉音']
]) {
  const w = Weapon.get(id, 'sr')
  assert.ok(w, `Weapon ${id} must exist`)
  assert.equal(w.name, expectedName)
  assert.equal(w.type, expectedType)
  const lv80 = w.calcAttr(80, 6)
  assert.equal(Math.round(lv80.atk), 582)
  assert.equal(Math.round(lv80.hp), 953)
  assert.equal(Math.round(lv80.def), 529)
  const resolvedDirect = await resolveItemWikiQuery(`*${expectedName}`, '')
  assert.equal(resolvedDirect?.kind, 'weapon', `Direct resolve failed for ${expectedName}`)
  assert.equal(resolvedDirect?.item?.name, expectedName)
  const resolvedByChar = await resolveItemWikiQuery(`*${queryChar}光锥`, '')
  assert.equal(resolvedByChar?.kind, 'weapon', `Char sig resolve failed for *${queryChar}光锥`)
  assert.equal(resolvedByChar?.item?.name, expectedName)
  const view = await buildWeaponWikiData(w, 'sr')
  assert.equal(view?.name, expectedName)
  assert.ok(Array.isArray(view?.storySnippetLines) && view.storySnippetLines.length > 0, `Wiki storySnippetLines present for ${expectedName}`)
  assert.ok(view?.passiveTitle && view?.passiveHtml, `Wiki passive present for ${expectedName}`)
  assert.equal(view?.sigChar?.name, queryChar, `Wiki sigChar matches ${queryChar}`)
}

// 3. avatar-card.html template render check (local + remote fallback)
const require = createRequire(import.meta.url)
const template = require('art-template')
const tplSrc = fs.readFileSync(path.join(pluginRoot, 'resources/common/tpl/avatar-card.html'), 'utf8')
const htmlLocal = template.render(tplSrc, [avData[1515], { _res_path: '/res/', cardType: 'mini' }])
assert.ok(htmlLocal.includes('url(/res/'), 'Local card must prefix _res_path')
assert.ok(htmlLocal.includes('耀嘉音'), 'Local card must include character name')

const htmlRemote = template.render(tplSrc, [{
    id: 1599,
    name: '未来角色',
    abbr: '未来角色',
    level: 80,
    star: 5,
    cons: 0,
    elem: 'ice',
    face: 'https://act-webstatic.mihoyo.com/test/1599.png',
    gacha: 'https://act-webstatic.mihoyo.com/test/1599.png',
    equipmentUnknown: false,
    weapon: { name: '未来光锥', star: 5, affix: 1, img: 'https://act-webstatic.mihoyo.com/test/lc.png' },
    artisSet: { imgs: ['https://act-webstatic.mihoyo.com/test/arti.png'] }
  }, { _res_path: '/res/', cardType: 'mini' }])
assert.ok(htmlRemote.includes('url(https://act-webstatic.mihoyo.com/test/1599.png)'), 'Remote fallback URL must not be prefixed')
assert.ok(htmlRemote.includes('url(https://act-webstatic.mihoyo.com/test/arti.png)'), 'Remote artifact URL must not be prefixed')
assert.ok(!htmlRemote.includes('/res/https://'), 'Remote fallback URL must never have /res/ prefix')

console.log('ALL_UNKNOWN_AVATAR_AND_48_TESTS_PASSED')
process.exit(0)
