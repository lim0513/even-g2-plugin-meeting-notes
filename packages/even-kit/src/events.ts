// 眼镜输入事件的信封。
//
// 两条实测规律（根 CLAUDE.md），四个工程原来各抄了一份：
//
// 1. **CLICK_EVENT 是 0，protobuf 不传零值字段**，所以单击到手时信封里的 eventType 是 undefined。
//    默认值必须在**确认信封存在之后**才能兜：写成 `event.sysEvent?.eventType ?? CLICK_EVENT`
//    会让所有不带 sysEvent 的事件（滚动、退出……）都被当成单击。
// 2. **手势装在哪个信封里取决于捕获容器是什么**：捕获容器是文本容器时，滑动走 textEvent
//    而不是 sysEvent。只查一个信封的后果是整类手势静默失效。所以判断要把几个信封一起看。
//
// 菜单选中（menuItemClickEvent）是独立信封，不带 sysEvent/listEvent/textEvent，要单独判。
import { OsEventTypeList, type EvenHubEvent } from '@evenrealities/even_hub_sdk'

export function eventTypeOf(envelope?: { eventType?: OsEventTypeList } | null): OsEventTypeList | null {
  if (!envelope) return null
  return envelope.eventType ?? OsEventTypeList.CLICK_EVENT
}

export type EnvelopeTypes = {
  sys: OsEventTypeList | null
  list: OsEventTypeList | null
  text: OsEventTypeList | null
  /** 三个信封里任何一个是这个类型 */
  has: (t: OsEventTypeList) => boolean
}

/** 一次把三个信封都解开。`has()` 就是「dir(sys) || dir(txt)」那条规矩的封装 */
export function envelopeTypes(event: EvenHubEvent): EnvelopeTypes {
  const sys = eventTypeOf(event.sysEvent)
  const list = eventTypeOf(event.listEvent)
  const text = eventTypeOf(event.textEvent)
  const all = [sys, list, text]
  return { sys, list, text, has: (t) => all.includes(t) }
}

/** 上下滑：+1 下、−1 上、0 不是滑动。三个信封一起看 */
export function scrollOf(event: EvenHubEvent): -1 | 0 | 1 {
  const e = envelopeTypes(event)
  if (e.has(OsEventTypeList.SCROLL_BOTTOM_EVENT)) return 1
  if (e.has(OsEventTypeList.SCROLL_TOP_EVENT)) return -1
  return 0
}

/** 系统把页面收掉（正常退出或异常退出）。只会出现在 sysEvent 里 */
export function isExit(event: EvenHubEvent): boolean {
  const sys = eventTypeOf(event.sysEvent)
  return sys === OsEventTypeList.SYSTEM_EXIT_EVENT || sys === OsEventTypeList.ABNORMAL_EXIT_EVENT
}
