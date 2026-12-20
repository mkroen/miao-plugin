import Plugin from '../components/common/Plugin.js'
import { MiaoError } from '#miao'
import { resolveItemWikiQuery } from './wiki/ItemWikiResolver.js'
import WeaponWiki from './wiki/WeaponWiki.js'
import ArtifactWiki from './wiki/ArtifactWiki.js'

const ITEM_WIKI_RULE_REG = '^(?:[#＃井*＊※]|(?:原神|星铁|星轨|穹轨|星穹|崩铁|星穹铁道|崩坏星穹铁道|铁道|喵喵))|.+(?:图鉴|资料)$'

const itemWiki = {
  v3App () {
    return class MiaoItemWiki extends Plugin {
      constructor () {
        super({
          name: '喵喵:装备图鉴',
          dsc: '原神/星铁武器、光锥与圣遗物、遗器图鉴查询',
          event: 'message',
          // 低于常规指令（miao=50, genshin=0~700, mora=5, Gi=500），确保绝不抢占其他插件指令
          priority: 800,
          rule: [
            {
              reg: ITEM_WIKI_RULE_REG,
              fnc: 'wiki',
              log: false
            }
          ]
        })
      }

      async wiki (e) {
        e = this.e || e
        if (!e || e.game === 'zzz') return false

        const rawMsg = (e.original_msg || e.msg || '').trim()
        if (!rawMsg) return false

        const hit = await resolveItemWikiQuery(rawMsg, e.game || '')
        if (!hit) return false

        e.game = hit.game
        e.isSr = hit.game === 'sr'

        try {
          if (hit.kind === 'weapon') {
            globalThis.logger?.mark?.(`[喵喵:装备图鉴] ${hit.game}:weapon -> ${hit.item.name} (${hit.matchedBy})`)
            return await WeaponWiki.render(e, hit)
          }
          if (hit.kind === 'artifact') {
            globalThis.logger?.mark?.(`[喵喵:装备图鉴] ${hit.game}:artifact -> ${hit.item.name} (${hit.matchedBy})`)
            return await ArtifactWiki.render(e, hit)
          }
        } catch (err) {
          if (err?.message && err instanceof MiaoError) {
            return e.reply(err.message)
          }
          throw err
        }
        return false
      }
    }
  }
}

export default itemWiki
