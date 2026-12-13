import type { Money, Pay, Rates, Row, State, Sub, TaxItem } from './types'

export const DAY = 864e5

export function toPln(m: Money, rates: Rates): number {
  if (m.cur === 'PLN') return m.v
  return m.v * (m.rate ?? rates[m.cur] ?? 0)
}

export const sumRows = (rows: Row[], rates: Rates) => rows.reduce((a, r) => a + toPln(r.amt, rates), 0)

/** Полночь по местному времени для даты вида 2026-11-13. */
export function parseDate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, (m || 1) - 1, d || 1)
}

export function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

export function daysLeft(payday: string, today: Date): number {
  if (!payday) return 0
  return Math.round((parseDate(payday).getTime() - startOfDay(today).getTime()) / DAY)
}

export const subPln = (x: Sub, rates: Rates) => toPln({ v: x.price, cur: x.cur ?? 'PLN' }, rates)
/** Сколько по подписке платится в этом месяце: цена минус разовый вычет. */
export const subMonth = (x: Sub, rates: Rates) => Math.max(0, subPln(x, rates) - (x.once ?? 0))
/** Сколько по подписке ещё не списано: сумма этого месяца минус уже оплаченные части. */
export const subRemaining = (x: Sub, rates: Rates) => (x.paid ? 0 : Math.max(0, subMonth(x, rates) - (x.paidAmt ?? 0)))
export const subsLeft = (s: State, rates: Rates) => s.subs.reduce((a, x) => a + subRemaining(x, rates), 0)

/** Суммы по способу оплаты: с карт (PKO и Revolut), готувкой и без указанного счёта. */
export type PaySplit = { card: number; cash: number; none: number }
const split = <T,>(xs: T[], pay: (x: T) => Pay | undefined, pln: (x: T) => number): PaySplit =>
  xs.reduce(
    (a, x) => {
      const p = pay(x)
      a[p === 'cash' ? 'cash' : p ? 'card' : 'none'] += pln(x)
      return a
    },
    { card: 0, cash: 0, none: 0 },
  )

/**
 * Карты и готувка: расходы — по факту; подписки — все за месяц и сколько ещё осталось списать;
 * вместе — факт расходов плюс все подписки за месяц.
 */
export function payTotals(s: State, rates: Rates) {
  const exp = split(s.expenses, r => r.pay, r => toPln(r.amt, rates))
  const subsAll = split(s.subs, x => x.bank, x => subMonth(x, rates))
  const subsLeft = split(s.subs, x => x.bank, x => subRemaining(x, rates))
  const add = (a: PaySplit, b: PaySplit): PaySplit => ({ card: a.card + b.card, cash: a.cash + b.cash, none: a.none + b.none })
  // Сколько ещё уйдёт: факт расходов плюс то, что осталось списать по подпискам и «плачу сам» (как в «Всего» расходов).
  return { exp, subsAll, subsLeft, total: add(exp, subsAll), left: add(exp, subsLeft) }
}

/** Сколько сейчас на картах: строки доходов, привязанные к PKO и Revolut. */
export function onCards(s: State, rates: Rates): number {
  const ids = [s.bankLinks.pko, s.bankLinks.revolut].filter(Boolean)
  return s.incomes.filter(r => ids.includes(r.id)).reduce((a, r) => a + toPln(r.amt, rates), 0)
}

export function month(s: State, rates: Rates, today: Date) {
  const income = sumRows(s.incomes, rates) + s.fromCapital
  const subs = subsLeft(s, rates)
  const expense = sumRows(s.expenses, rates) + subs + s.toCapital
  const rest = income - expense
  const days = daysLeft(s.payday, today)
  return { income, expense, subs, rest, days, perDay: days > 0 ? rest / days : null }
}

function monthsBetween(a: Date, b: Date): number {
  let n = (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth()
  if (b.getDate() < a.getDate()) n--
  return n
}

/**
 * Неизрасходованная часть оплаты квартиры наперёд: сумма делится поровну на оплаченные месяцы,
 * с каждым прошедшим месяцем от даты оплаты прибавка уменьшается на одну долю.
 */
export function prepaidLeft(p: State['prepaid'], today: Date): number {
  if (!p.paidOn || !p.until || !p.amount) return 0
  const from = parseDate(p.paidOn)
  const to = parseDate(p.until)
  const t = startOfDay(today)
  if (t >= to || t < from) return t < from ? p.amount : 0
  const total = Math.max(1, monthsBetween(from, to))
  const passed = Math.max(0, monthsBetween(from, t))
  return Math.max(0, (p.amount * (total - passed)) / total)
}

/** Доход в злотых для налога: злотые как пришли, валюта — по курсу NBP за день до поступления. */
export const itemPln = (x: TaxItem) => (!x.cur || x.cur === 'PLN' ? x.v : Math.round(x.v * (x.rate ?? 0) * 100) / 100)

export function tax(s: State) {
  const cols = s.tax.columns.map(c => {
    const income = c.items.reduce((a, x) => a + itemPln(x), 0)
    return { id: c.id, income, due: (income * c.rate) / 100 }
  })
  const due = cols.reduce((a, c) => a + c.due, 0)
  const paid = s.tax.payments.reduce((a, x) => a + x.amount, 0)
  return { cols, due, paid, left: due - paid }
}

export function capital(s: State, rates: Rates, today: Date) {
  const assets = sumRows(s.assets, rates) + s.toCapital
  const taxLeft = Math.max(0, tax(s).left)
  const debts = sumRows(s.liabilities, rates) + taxLeft + s.fromCapital
  const onHand = assets - debts
  const prepaid = prepaidLeft(s.prepaid, today)
  return { assets, debts, taxLeft, onHand, prepaid, total: onHand + prepaid }
}

const daysIn = (y: number, m: number) => new Date(y, m + 1, 0).getDate()
const onDay = (y: number, m: number, day: number) => new Date(y, m, Math.min(Math.max(1, day), daysIn(y, m)))

/** Начало текущего месяца бюджета: прошлая дата поступления (или за месяц до следующей). */
export function cycleStart(s: State, today: Date): Date {
  if (s.lastCycle?.payday) return parseDate(s.lastCycle.payday)
  if (s.payday) {
    const p = parseDate(s.payday)
    return onDay(p.getFullYear(), p.getMonth() - 1, p.getDate())
  }
  return new Date(today.getFullYear(), today.getMonth(), 1)
}

/**
 * Сколько дней ждать списания после его дня, прежде чем считать просрочкой. День подписки — когда уходят деньги;
 * PKO показывает карточную оплату в выписке через 1–3 дня, Revolut — сразу. Банк — по прошлому списанию этой подписки.
 */
export function subGrace(x: Sub, s: State): number {
  const last = s.ops.filter(o => o.subId === x.id).sort((a, b) => b.at.localeCompare(a.at))[0]
  return last?.bank === 'revolut' ? 0 : 3
}

/**
 * Следующее списание подписки: первый её день начиная с начала месяца бюджета;
 * уже оплачена — тот же день месяцем позже. Не оплачена, а день прошёл (с отсрочкой на проведение банком) — просрочка.
 */
export function nextDue(x: Sub, s: State, today: Date): { date: Date; overdue: boolean } {
  const st = cycleStart(s, today)
  let d = onDay(st.getFullYear(), st.getMonth(), x.day)
  if (d < st) d = onDay(st.getFullYear(), st.getMonth() + 1, x.day)
  if (x.paid) d = onDay(d.getFullYear(), d.getMonth() + 1, x.day)
  const late = new Date(d.getFullYear(), d.getMonth(), d.getDate() + subGrace(x, s))
  return { date: d, overdue: !x.paid && late < startOfDay(today) }
}

/** За сколько дней до срока напоминать об оплате вручную. */
export const REMIND_DAYS = 2

/**
 * Что пора оплатить самому: подписки с отметкой «плачу сам», не оплаченные, срок через REMIND_DAYS дней или раньше
 * (прошедший срок тоже — «просрочено»). По сроку, ближайшие первыми.
 */
export function dueReminders(s: State, today: Date): { i: number; date: Date; late: boolean }[] {
  const t = startOfDay(today)
  return s.subs
    .flatMap((x, i) => {
      if (!x.manual || x.paid) return []
      const { date } = nextDue(x, s, today)
      const from = new Date(date.getFullYear(), date.getMonth(), date.getDate() - REMIND_DAYS)
      return from <= t ? [{ i, date, late: date < t }] : []
    })
    .sort((a, b) => a.date.getTime() - b.date.getTime())
}

/** Порядок подписок в списке: сначала неоплаченные по ближайшему сроку (просроченные — первыми), оплаченные — в самом низу. */
export function subOrder(s: State, today: Date): number[] {
  const due = s.subs.map(x => nextDue(x, s, today).date.getTime())
  return s.subs.map((_, i) => i).sort((a, b) => Number(s.subs[a].paid) - Number(s.subs[b].paid) || due[a] - due[b])
}

export const dm = (d: Date) => `${d.getDate()}.${String(d.getMonth() + 1).padStart(2, '0')}`
