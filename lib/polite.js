/**
 * 礼貌让路(takeover 用):用户正在动鼠标键盘时,不直接抢——
 * 亮等待光带(amber),等用户停手 10 秒再执行;55 秒还不停手就停下不执行,
 * 黄灯保持,让用户重选控制方案(不是放弃任务)。
 *
 * 1.0.0:空闲检测(GetLastInputInfo)搬进常驻 worker 的 idle 动作,
 * 不再每次 takeover 都起一个 pwsh 进程(那一步就要 300-500ms)。
 * 调用方传 getIdleMs:async () => 毫秒数,onBusy 在确认用户忙碌时调用一次。
 */
export async function politeWait(getIdleMs, onBusy) {
  const started = Date.now()
  let lit = false
  while (true) {
    let idle = 10000
    try {
      const v = await getIdleMs()
      idle = Number.isFinite(Number(v)) ? Number(v) : 10000
    } catch { idle = 10000 }
    if (idle >= 10000) return { lit, timedOut: false }
    if (!lit) { lit = true; if (onBusy) onBusy() }
    if (Date.now() - started > 55000) return { lit, timedOut: true }
    await new Promise((r) => setTimeout(r, 250))
  }
}
