import { randomUUID } from 'node:crypto'

// Never use the last panel viewer or an orphaned main-UID field as proof of a binding.
export async function groupBindings (e, db) {
  const members = await e.group.getMemberMap()
  if (!members?.size) throw new Error('Missing member list')
  const ids = new Set([...members.keys()].map(String))
  if (e.group.getInfo) {
    const info = await e.group.getInfo(true)
    if (Number(info?.member_count) !== ids.size) throw new Error('Incomplete member list')
  }
  if (!db) db = await import('../../genshin/model/db/index.js')
  const users = await db.UserDB.findAll({ attributes: ['id', 'games', 'ltuids'], where: { id: [...ids] }, raw: true })
  const accounts = new Map()
  const bound = new Map()
  const add = (uid, qq, type) => {
    uid = String(uid)
    if (!/^\d{9,10}$/.test(uid)) return
    if (!bound.has(uid) || type === 'ck') bound.set(uid, { qq, type })
  }
  for (const user of users) {
    const qq = String(user.id)
    if (!ids.has(qq)) continue
    for (const item of Object.values(JSON.parse(user.games || '{}')?.gs?.data || {})) add(item.uid, qq, 'bind')
    for (const id of (user.ltuids || '').split(',').filter(Boolean)) accounts.set(id, qq)
  }
  if (accounts.size) {
    const rows = await db.MysUserDB.findAll({ attributes: ['ltuid', 'uids'], where: { ltuid: [...accounts.keys()] }, raw: true })
    for (const row of rows) {
      const qq = accounts.get(String(row.ltuid))
      if (qq) for (const uid of JSON.parse(row.uids || '{}')?.gs || []) add(uid, qq, 'ck')
    }
  }
  return bound
}

export function mayRefresh (e) {
  return !!(e.isMaster || e.member?.is_admin || e.member?.is_owner || ['owner', 'admin'].includes(e.sender?.role))
}

export async function visibleRows (key, bound, count = Infinity) {
  const rows = await redis.zRangeWithScores(key, 0, -1)
  return rows.reverse().filter(row => bound.has(row.value)).slice(0, count)
}

const rebuilding = new Set()
export async function rebuildGs (e, Rank, Player, bindings = groupBindings) {
  const group = String(e.group_id)
  if (!/^\d+$/.test(group) || rebuilding.has(group)) return e.reply('本群排行暂时无法刷新，请稍后再试。')
  rebuilding.add(group)
  let result
  try {
    const bound = await bindings(e)
    if (!bound.size) throw new Error('No confirmed bindings')
    const prefix = `miao:rank:${group}:`
    const scores = new Map()
    const included = new Set()
    for (const [uid, { qq }] of bound) {
      const rank = await Rank.create({ groupId: group, uid, qq })
      if (!rank.allowRank) continue
      const profiles = new Player(uid, 'gs').getProfiles()
      for (const profile of Object.values(profiles)) {
        if (!profile?.hasData || !/^\d{8}$/.test(profile.id)) continue
        for (const type of ['mark', 'dmg', 'crit', 'valid']) {
          const value = await rank.getTypeValue(profile, type)
          if (!value) continue
          const score = Number(String(value.score).replaceAll('%', ''))
          if (!Number.isFinite(score)) throw new Error('Invalid score')
          const key = `${prefix}${type}:${profile.id}`
          if (!scores.has(key)) scores.set(key, [])
          scores.get(key).push({ score, value: uid })
          included.add(uid)
        }
      }
    }
    if (!scores.size) throw new Error('No usable profiles')
    const current = await bindings(e)
    if (current.size !== bound.size || [...bound.keys()].some(uid => !current.has(uid))) throw new Error('Bindings changed')
    const old = new Set()
    const keys = new Set()
    for await (const key of redis.scanIterator({ MATCH: `${prefix}*`, COUNT: 500 })) {
      if (/^(mark|dmg|crit|valid):\d{8}$/.test(key.slice(prefix.length))) keys.add(key)
    }
    await Promise.all([...keys].map(async key => {
      for (const uid of await redis.zRange(key, 0, -1)) old.add(uid)
    }))
    // Stage away from live rankings. Validate every staging key before the atomic swap.
    const stage = `rank-stage:${randomUUID()}:`
    const batch = redis.multi()
    for (const [key, rows] of scores) batch.zAdd(stage + key, rows).expire(stage + key, 600)
    await batch.exec()
    await redis.eval(`
      local n = tonumber(ARGV[1])
      for i=1,n do
        if redis.call('EXISTS', ARGV[2] .. KEYS[i]) == 0 then return redis.error_reply('missing stage') end
      end
      for i=1,n do
        redis.call('RENAME', ARGV[2] .. KEYS[i], KEYS[i])
        redis.call('PERSIST', KEYS[i])
      end
      for i=n+1,#KEYS do redis.call('DEL', KEYS[i]) end
      return 1`, { keys: [...scores.keys(), ...[...keys].filter(k => !scores.has(k))], arguments: [String(scores.size), stage] })
    const removed = [...old].filter(uid => !bound.has(uid)).length
    result = `本群原神排行已刷新：${old.size} → ${included.size} 个 UID，清理无群内绑定 ${removed} 个。`
  } catch (err) {
    globalThis.logger?.warn?.(`原神群排行刷新中止：${err.name}`)
    result = '刷新未完成，请检查群成员、绑定和可用面板数据后重试。'
  } finally {
    rebuilding.delete(group)
  }
  return e.reply(result)
}
