import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createClient } from 'redis'
import { groupBindings, mayRefresh, visibleRows, rebuildGs } from '../models/GroupRankScope.js'

const a = '111111111', b = '222222222', c = '333333333'
const member = (id, uids, ltuids = '') => ({ id, ltuids, games: JSON.stringify({ gs: { uid: c, data: uids.map(uid => ({ uid })) } }) })
const db = {
  UserDB: { findAll: async () => [member('1', [a], '8'), member('2', [a]), member('3', [c])] },
  MysUserDB: { findAll: async () => [{ ltuid: 8, uids: JSON.stringify({ gs: [b], sr: [c] }) }] }
}
const replies = []
const group = { getMemberMap: async () => new Map([[1, {}], [2, {}]]), getInfo: async () => ({ member_count: 2 }) }
const e = { group, group_id: 42, reply: msg => replies.push(msg) }
const bindings = () => groupBindings(e, db)
const bound = await bindings()
assert.deepEqual([...bound.keys()], [a, b])
assert.equal(bound.get(b).type, 'ck')
await assert.rejects(groupBindings({ group: { ...group, getInfo: async () => ({ member_count: 3 }) } }, db))
for (const sender of [{ isMaster: true }, { member: { is_owner: true } }, { member: { is_admin: true } }, { sender: { role: 'admin' } }]) assert.ok(mayRefresh(sender))
assert.ok(!mayRefresh({ sender: { role: 'member' } }))
const rule = readFileSync(new URL('../apps/profile.js', import.meta.url), 'utf8').match(/refreshRank: \{[^}]*rule: \/(.*?)\/\n/)[1]
for (const cmd of ['#刷新排行', '#刷新排名', '#更新群排行']) assert.ok(new RegExp(rule).test(cmd))

// Never connect to the bot's Redis, even when started on the production host.
const dir = mkdtempSync(tmpdir() + '/gs-rank-')
const path = dir + '/test.sock'
const child = spawn('redis-server', ['--port', '0', '--dir', dir, '--unixsocket', path, '--save', '', '--appendonly', 'no'])
try {
  globalThis.redis = createClient({ socket: { path, reconnectStrategy: retries => retries < 20 ? 50 : false } })
  redis.on('error', () => {})
  await redis.connect()
  const key = 'miao:rank:42:dmg:10000001'
  const stale = 'miao:rank:42:crit:10000002'
  const protectedKeys = ['miao:rank:43:dmg:10000001', 'miao:rank:42:dmg:1001', 'miao:rank:42:cfg', `miao:rank:uid-info:${c}`]
  for (const k of protectedKeys) await redis.set(k, 'unchanged')
  await redis.zAdd(key, [{ value: c, score: 3 }, { value: a, score: 2 }, { value: b, score: 1 }])
  await redis.zAdd(stale, { value: c, score: 1 })
  assert.deepEqual((await visibleRows(key, bound, 2)).map(x => x.value), [a, b])
  assert.equal(await redis.zCard(key), 3)
  const Rank = { create: async ({ uid }) => ({ allowRank: true, getTypeValue: async () => ({ score: uid === a ? 4 : 5 }) }) }
  class Player { getProfiles () { return [{ hasData: true, id: 10000001 }] } }
  for (const fail of [async () => new Map(), async () => { throw Error() }, bindings]) {
    await rebuildGs(e, Rank, class { getProfiles () { throw Error() } }, fail)
    assert.equal(await redis.zCard(key), 3)
    assert.equal(await redis.zCard(stale), 1)
  }
  await rebuildGs(e, Rank, Player, bindings)
  assert.match(replies.at(-1), /3 → 2/)
  for (const mode of ['mark', 'valid', 'crit', 'dmg']) assert.deepEqual(await redis.zRange(key.replace('dmg', mode), 0, -1), [a, b])
  assert.equal(await redis.exists(stale), 0)
  assert.equal(await redis.ttl(key), -1)
  for (const k of protectedKeys) assert.equal(await redis.get(k), 'unchanged')
  db.UserDB.findAll = async () => [member('2', [a])]
  assert.deepEqual((await visibleRows(key, await bindings())).map(x => x.value), [a])
  assert.equal(await redis.zCard(key), 2)
  await rebuildGs(e, Rank, Player, bindings)
  assert.deepEqual(await redis.zRange(key, 0, -1), [a])
  console.log('PASS: roles, aliases, multiple/shared UIDs, unbind, stale records, top-N, failure protection, isolated swap')
} finally {
  if (globalThis.redis?.isOpen) await redis.disconnect()
  if (child.exitCode === null) { const exit = once(child, 'exit'); child.kill(); await exit }
  rmSync(dir, { recursive: true, force: true })
}
