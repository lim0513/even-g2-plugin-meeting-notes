// 建页、重建、菜单。
//
// 三条实测规律（根 CLAUDE.md）：
//
// - **`createStartUpPageContainer` 一个页面只能调一次**，第二次返回 1(invalid)，很容易误判成
//   「参数不对」。生产环境不会撞上，开发期每次 vite 热重载都会撞。所以失败就退回 rebuildPageContainer。
// - **想清空一个容器，送 `content: ''` 没用**：空串是 protobuf 默认值，整个字段不会被序列化，
//   固件理解成「这块不用改」，旧字原样留着。模拟器会把空串当清空，所以这个 bug 只有真机能看到。
//   要清空就送一个空格（blank）。建页和 textContainerUpgrade 两条路都要这么做。
// - **菜单只能跟着建页／重建下发**，textContainerUpgrade 带不了。内容一变就得整页重建（会闪），
//   所以算签名、变了才重建（menuSignature）。另外别指望「空菜单」能把旧菜单清掉，
//   实测省略 menuObject 之后旧菜单照样留着。给每个画面配一份自己的菜单比依赖清空可靠。
import {
  CreateStartUpPageContainer,
  RebuildPageContainer,
  MenuContainerProperty,
  MenuItemProperty,
  type EvenAppBridge,
} from '@evenrealities/even_hub_sdk'

/** 空串 protobuf 不发，真机上旧字会留着：清空要送一个空格 */
export const blank = (s: string): string => (s === '' ? ' ' : s)

/** 建页和重建吃的是同一个形状 */
export type PageSpec = Partial<Pick<CreateStartUpPageContainer,
  'containerTotalNum' | 'textObject' | 'listObject' | 'imageObject' | 'menuObject'>>

/**
 * 建页。`tryCreate` 为 true 时先试 createStartUpPageContainer，不是 0 就退回 rebuildPageContainer；
 * 为 false（这个页面已经建过，比如换语言要把新菜单带下去）直接重建。
 *
 * 返回 0 表示这一屏已经建好，不管走的是哪条路；两条路都失败时返回 create 的状态码
 * （1 无效、2 超限、3 内存不足）。注意两个 API 的返回类型不同：create 返回状态码，rebuild 返回 boolean。
 *
 * 日志固定打 `Page created: …`。排查黑屏的第一步就是 `curl /api/console` 里找这一行（根 CLAUDE.md）。
 */
export async function mountPage(bridge: EvenAppBridge, page: PageSpec, tryCreate = true): Promise<number> {
  let r = 1
  if (tryCreate) r = await bridge.createStartUpPageContainer(new CreateStartUpPageContainer(page))
  if (r === 0) {
    console.log('Page created: success')
    return 0
  }
  const again = await bridge.rebuildPageContainer(new RebuildPageContainer(page))
  console.log(`Page created: ${again ? 'rebuilt' : 'FAILED'} (create=${tryCreate ? r : 'skipped'}, rebuild=${again})`)
  return again ? 0 : r
}

export type MenuItem = { id: number; name: string }

/** 实测硬限制（SDK 校验器打出来的）：最多 10 项，名字 32 字节，itemID 是不重复的正整数 */
export const MENU_MAX_ITEMS = 10
export const MENU_NAME_BYTES = 32

export const menuSignature = (items: MenuItem[]): string => items.map((i) => `${i.id}:${i.name}`).join('|')

const enc = new TextEncoder()
/** 按 UTF-8 字节截断，不切断多字节字符。超长时末尾加「…」（本身 3 字节） */
export function truncateUtf8(s: string, max: number): string {
  if (enc.encode(s).length <= max) return s
  let out = ''
  let n = 0
  for (const ch of s) {
    const w = enc.encode(ch).length
    if (n + w > max - 3) break
    out += ch
    n += w
  }
  return out + '…'
}

/**
 * 拼菜单对象。超过 10 项的丢掉，名字超过 32 字节的截断：名字超长会让**整个页面**校验失败，
 * 不是只丢这一项。空数组返回 undefined（不挂菜单）。
 */
export function menuOf(items: MenuItem[]): MenuContainerProperty | undefined {
  const use = items.slice(0, MENU_MAX_ITEMS)
  if (!use.length) return undefined
  return new MenuContainerProperty({
    menuItems: use.map((i) => new MenuItemProperty({ itemID: i.id, itemName: truncateUtf8(i.name, MENU_NAME_BYTES) })),
  })
}
