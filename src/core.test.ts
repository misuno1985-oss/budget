import { capital, daysLeft, month, prepaidLeft, tax, toPln } from './calc'
import { parseNotification, splitComment } from './parse'
import { emptyState } from './state'
import type { Rates, State } from './types'

const rates: Rates = { PLN: 1, USD: 4, EUR: 4.5 }
const today = new Date(2026, 10, 3, 15, 30)

describe('разбор уведомлений', () => {
  it('Revolut: исходящий перевод', () => {
    const t = 'Ja otrzyma od Ciebie 20 zł. Spodziewany termin realizacji: Przelew zostanie zrealizowany w kilka sekund.'
    expect(parseNotification(t)).toEqual({ amount: 20, cur: 'PLN', dir: -1 })
  })
  it('поступление', () => {
    expect(parseNotification('Otrzymałeś 1 250,50 zł od Jan Kowalski')).toEqual({ amount: 1250.5, cur: 'PLN', dir: 1 })
    expect(parseNotification('Wpływ na konto: 300,00 PLN')).toMatchObject({ amount: 300, dir: 1 })
  })
  it('оплата картой и валюта впереди', () => {
    expect(parseNotification('Zapłacono 14,90 zł w ZABKA Z1234')).toMatchObject({ amount: 14.9, dir: -1 })
    expect(parseNotification('You spent €12.50 at Lidl')).toEqual({ amount: 12.5, cur: 'EUR', dir: -1 })
  })
  it('знак суммы важнее слов', () => {
    expect(parseNotification('Transakcja: -45,00 PLN')).toMatchObject({ amount: 45, dir: -1 })
    expect(parseNotification('Operacja +45,00 PLN')).toMatchObject({ amount: 45, dir: 1 })
  })
  it('Revolut: «Wydano … Saldo PLN» — списание и остаток', () => {
    expect(parseNotification('Wydano 45 zł\nSaldo PLN: 1 234,56 zł')).toEqual({ amount: 45, cur: 'PLN', dir: -1, balance: 1234.56 })
  })
  it('непонятное — направление 0', () => {
    expect(parseNotification('Coś się stało 10 zł')).toMatchObject({ amount: 10, dir: 0 })
    expect(parseNotification('Bez kwoty')).toMatchObject({ amount: null })
  })
  it('банк и отметка времени из файла', () => {
    expect(splitComment('PKO: 3 lis 2026 o 17:21 - Wpływ 20 zł')).toEqual({ bank: 'pko', text: 'Wpływ 20 zł' })
    expect(splitComment('Revolute: abc')).toEqual({ bank: 'revolut', text: 'abc' })
    expect(splitComment('abc').bank).toBeNull()
  })
})

function sample(): State {
  const s = emptyState()
  s.payday = '2026-11-13'
  s.incomes = [
    { id: 'a', name: 'PKO', amt: { v: 150, cur: 'PLN' } },
    { id: 'b', name: 'Revolut', amt: { v: 1000, cur: 'PLN' } },
  ]
  s.expenses = [{ id: 'c', name: 'Танцы', amt: { v: 0, cur: 'PLN' }, plan: 500 }]
  s.subs = [
    { id: 's1', name: 'Hetzner', day: 5, price: 50, paid: false },
    { id: 's2', name: 'YouTube', day: 8, price: 30, paid: true },
  ]
  s.assets = [
    { id: 'r', name: 'Revolut', amt: { v: 100000, cur: 'PLN' } },
    { id: 'k', name: 'Копилка', amt: { v: 20000, cur: 'PLN' } },
  ]
  s.liabilities = [{ id: 'p', name: 'Долг', amt: { v: 1000, cur: 'PLN' } }]
  s.tax.columns = [
    { id: 't1', name: 'Patreon', rate: 12, items: [{ id: 'x', v: 10000 }] },
    { id: 't2', name: 'Кофе', rate: 12, items: [{ id: 'y', v: 5000 }] },
    { id: 't3', name: 'Зарплата', rate: 6.1, items: [{ id: 'z', v: 50000 }] },
  ]
  s.tax.payments = [{ id: 'q', date: '2026-03-10', amount: 4800 }]
  s.prepaid = { paidOn: '2026-05-08', until: '2026-11-08', amount: 12000 }
  return s
}

describe('расчёты', () => {
  it('остаток и бюджет на день', () => {
    const m = month(sample(), rates, today)
    expect(m.rest).toBe(1100)
    expect(m.days).toBe(10)
    expect(m.perDay).toBe(110)
  })
  it('план не входит в остаток, звёздочки переносятся', () => {
    const s = sample()
    s.toCapital = 100
    s.fromCapital = 30
    expect(month(s, rates, today).rest).toBe(1030)
    const c = capital(s, rates, today)
    expect(c.assets).toBe(120100)
  })
  it('день поступления и прошедшая дата', () => {
    expect(daysLeft('2026-11-03', today)).toBe(0)
    expect(month({ ...sample(), payday: '2026-11-01' }, rates, today).perDay).toBeNull()
  })
  it('налог: 12% и 6,1%, минус взносы', () => {
    const t = tax(sample())
    expect(t.due).toBeCloseTo(4850, 6)
    expect(t.left).toBeCloseTo(50, 6)
  })
  it('квартира наперёд — одна доля в ноябре до 8-го, потом 0', () => {
    const p = sample().prepaid
    expect(prepaidLeft(p, new Date(2026, 4, 8))).toBe(12000)
    expect(prepaidLeft(p, new Date(2026, 5, 8))).toBe(10000)
    expect(prepaidLeft(p, today)).toBe(2000)
    expect(prepaidLeft(p, new Date(2026, 10, 8))).toBe(0)
  })
  it('капитал', () => {
    const c = capital(sample(), rates, today)
    expect(c.onHand).toBeCloseTo(120000 - 1000 - 50, 6)
    expect(c.total).toBeCloseTo(c.onHand + 2000, 6)
  })
  it('валюта: зафиксированный курс и текущий', () => {
    expect(toPln({ v: 100, cur: 'USD' }, rates)).toBe(400)
    expect(toPln({ v: 100, cur: 'USD', rate: 3.9 }, rates)).toBe(390)
  })
})

describe('уведомления меняют счета', () => {
  it('Revolut −20, PKO +20, повтор не считается', async () => {
    const { ingest } = await import('./state')
    const s = sample()
    s.bankLinks = { pko: 'a', revolut: 'b' }
    const c = [
      { id: 2, created_at: '2026-11-03T16:23:00Z', body: 'PKO: 3 lis 2026 o 17:23 - Wpływ 20,00 zł' },
      { id: 1, created_at: '2026-11-03T16:20:00Z', body: 'revolut: 3 lis 2026 o 17:20 - Ja otrzyma od Ciebie 20 zł.' },
    ]
    const s2 = ingest(s, c, rates)
    expect(s2.incomes.find(r => r.id === 'a')!.amt.v).toBe(170)
    expect(s2.incomes.find(r => r.id === 'b')!.amt.v).toBe(980)
    expect(s2.ops.map(o => o.status)).toEqual(['applied', 'applied'])
    const s3 = ingest(s2, c, rates)
    expect(s3.incomes.find(r => r.id === 'a')!.amt.v).toBe(170)
    expect(s.incomes[0].amt.v).toBe(150)
  })
})

describe('уведомления в формате банков', () => {
  const rev = 'revolut: 3 lis 2026 o 19:21 - Ja otrzyma od Ciebie 20 zł. Spodziewany termin realizacji: Przelew zostanie zrealizowany w kilka sekund.'
  const pko =
    'PKO: 3 lis 2026 o 19:21 - +20,00 PLN Przelew na telefon - odebrany\n\n\nKonto nadawcy: 11..1111\n\nNadawca: JAN KOWALSKI   \n\nTytuł: PRZELEW NA TELEFON BLIK\n\nNa koncie: 22..2222\n\nStan konta po transakcji: +233,15 PLN'
  it('разбор PKO с остатком', () => {
    expect(parseNotification(splitComment(pko).text)).toEqual({ amount: 20, cur: 'PLN', dir: 1, balance: 233.15 })
  })
  it('PKO ставит остаток банка, Revolut вычитает; отмена возвращает', async () => {
    const { ingest, undoOp } = await import('./state')
    const s = sample()
    s.incomes[0].amt.v = 200 // расходится с банком — остаток банка важнее
    s.bankLinks = { pko: 'a', revolut: 'b' }
    const s2 = ingest(s, [
      { id: 1, created_at: '2026-11-03T18:21:02Z', body: rev },
      { id: 2, created_at: '2026-11-03T18:21:07Z', body: pko },
    ], rates)
    expect(s2.incomes[0].amt.v).toBe(233.15)
    expect(s2.incomes[1].amt.v).toBe(980)
    undoOp(s2, s2.ops[0], rates)
    expect(s2.incomes[0].amt.v).toBe(200)
  })
})

describe('обновление старых данных', () => {
  it('переименовывает бренды один раз и убирает удалённый раздел «Покер»', async () => {
    const { migrate } = await import('./state')
    const old: any = { ...sample(), version: 1, poker: [{ id: 'p', date: '2026-01-01', name: 'x', amount: 1 }] }
    old.subs = [{ id: 's', name: 'Клод', day: 1, price: 1, paid: true }]
    old.tax.columns[1].name = 'Кофе'
    const m = migrate(old)
    expect(m.version).toBe(2)
    expect(m.subs[0].name).toBe('Claude')
    expect(m.tax.columns[1].name).toBe('Buy Me a Coffee')
    expect('poker' in m).toBe(false)
    expect(migrate(m)).toBe(m)
    const v2: any = { ...m, poker: [] }
    expect(migrate(v2)).toEqual(m)
  })
})

describe('ручные операции и защита от двойного учёта', () => {
  const rev = (id: number, at: string, sum: string) => ({ id, created_at: at, body: `revolut: Ja otrzyma od Ciebie ${sum} zł.` })
  async function setup() {
    const st = await import('./state')
    const s = sample()
    s.bankLinks = { pko: 'a', revolut: 'b' }
    return { st, s }
  }
  it('вручную −12,22, через два дня уведомление — второй раз не списывается', async () => {
    const { st, s } = await setup()
    st.addManual(s, 'revolut', -1, 12.22, 'жене', rates, '2026-11-03T19:00:00Z')
    expect(s.incomes[1].amt.v).toBe(987.78)
    const s2 = st.ingest(s, [rev(5, '2026-11-05T09:00:00Z', '12,22')], rates)
    expect(s2.incomes[1].amt.v).toBe(987.78)
    const auto = s2.ops.find(o => o.id === 5)!
    expect(auto.status).toBe('matched')
    expect(s2.ops.find(o => o.manual)!.matchedWith).toBe(5)
  })
  it('другая сумма, другой банк или старше 10 дней — считается как обычно', async () => {
    const { st, s } = await setup()
    st.addManual(s, 'revolut', -1, 12.22, '', rates, '2026-11-03T19:00:00Z')
    const s2 = st.ingest(s, [rev(6, '2026-11-04T09:00:00Z', '12,20'), rev(7, '2026-11-20T09:00:00Z', '12,22')], rates)
    expect(s2.ops.filter(o => o.status === 'matched')).toHaveLength(0)
    expect(s2.incomes[1].amt.v).toBe(963.36)
  })
  it('две одинаковые ручные — два уведомления совпадают по одному', async () => {
    const { st, s } = await setup()
    st.addManual(s, 'revolut', -1, 10, '', rates, '2026-11-03T10:00:00Z')
    st.addManual(s, 'revolut', -1, 10, '', rates, '2026-11-03T11:00:00Z')
    const s2 = st.ingest(s, [rev(8, '2026-11-04T09:00:00Z', '10'), rev(9, '2026-11-04T10:00:00Z', '10'), rev(10, '2026-11-04T11:00:00Z', '10')], rates)
    expect(s2.ops.filter(o => o.status === 'matched')).toHaveLength(2)
    expect(s2.incomes[1].amt.v).toBe(970)
  })
  it('удалить ручную — деньги возвращаются, уведомление ждёт решения; «другие деньги» — учесть', async () => {
    const { st, s } = await setup()
    st.addManual(s, 'revolut', -1, 12.22, '', rates, '2026-11-03T19:00:00Z')
    const s2 = st.ingest(s, [rev(5, '2026-11-04T09:00:00Z', '12,22')], rates)
    st.unmatch(s2, 5, rates)
    expect(s2.incomes[1].amt.v).toBe(975.56)
    const m = s2.ops.find(o => o.manual)!
    st.removeManual(s2, m.id, rates)
    expect(s2.incomes[1].amt.v).toBe(987.78)
  })
  it('предупреждение: такое уведомление уже пришло', async () => {
    const { st, s } = await setup()
    const s2 = st.ingest(s, [rev(5, '2026-11-04T09:00:00Z', '12,22')], rates)
    const probe = { id: 0, at: '2026-11-05T09:00:00Z', bank: 'revolut', text: '', amount: 12.22, cur: 'PLN', dir: -1, status: 'unknown' } as const
    expect(st.findAutoTwin(s2, { ...probe })?.id).toBe(5)
  })
})

describe('списание на подписку ставит галочку', () => {
  async function setup() {
    const st = await import('./state')
    const s = sample()
    s.bankLinks = { pko: 'a', revolut: 'b' }
    s.subs = [
      { id: 'h', name: 'Hetzner', day: 5, price: 50, paid: false },
      { id: 'i', name: 'iCloud+', day: 17, price: 5, paid: false },
      { id: 'c', name: 'Canal+ / Polsat', day: 19, price: 120, paid: false },
      { id: 'f', name: 'Цветы', day: 18, price: 300, paid: false },
      { id: 'y', name: 'YouTube Premium', day: 8, price: 30, paid: true },
    ]
    return { st, s }
  }
  const c = (id: number, body: string) => ({ id, created_at: '2026-11-05T09:00:00Z', body })
  it('однозначное название — галочка сразу, даже если цена другая', async () => {
    const { st, s } = await setup()
    const s2 = st.ingest(s, [c(1, 'revolut: Zapłacono 54,10 zł w HETZNER ONLINE GMBH')], rates)
    expect(s2.subs.find(x => x.id === 'h')!.paid).toBe(true)
    expect(s2.ops[0].subId).toBe('h')
  })
  it('общее название — только если сумма близка к цене', async () => {
    const { st, s } = await setup()
    const s2 = st.ingest(s, [c(1, 'revolut: Zapłacono 4,99 zł w APPLE.COM/BILL'), c(2, 'revolut: Zapłacono 49,99 zł w APPLE.COM/BILL')], rates)
    expect(s2.subs.find(x => x.id === 'i')!.paid).toBe(true)
    expect(s2.ops.find(o => o.id === 2)!.subId).toBeUndefined()
  })
  it('два бренда в одной строке, подписка без бренда, поступление не считается', async () => {
    const { st, s } = await setup()
    const s2 = st.ingest(s, [c(1, 'PKO: -120,00 PLN Płatność kartą POLSAT BOX'), c(2, 'revolut: Wpływ 300 zł kwiaty'), c(3, 'revolut: Zapłacono 300 zł Kwiaciarnia Цветы')], rates)
    expect(s2.subs.find(x => x.id === 'c')!.paid).toBe(true)
    expect(s2.ops.find(o => o.id === 2)!.subId).toBeUndefined()
    expect(s2.subs.find(x => x.id === 'f')!.paid).toBe(true)
  })
  it('уже оплаченная не трогается; отмена операции снимает галочку', async () => {
    const { st, s } = await setup()
    const s2 = st.ingest(s, [c(1, 'revolut: Zapłacono 30 zł YouTube'), c(2, 'revolut: Zapłacono 50 zł Hetzner')], rates)
    expect(s2.ops.find(o => o.id === 1)!.subId).toBeUndefined()
    st.undoOp(s2, s2.ops.find(o => o.id === 2)!, rates)
    expect(s2.subs.find(x => x.id === 'h')!.paid).toBe(false)
  })
  it('ручная запись с заметкой тоже ставит галочку, удаление снимает', async () => {
    const { st, s } = await setup()
    const op = st.addManual(s, 'revolut', -1, 50, 'Hetzner за ноябрь', rates)
    expect(s.subs.find(x => x.id === 'h')!.paid).toBe(true)
    st.removeManual(s, op.id, rates)
    expect(s.subs.find(x => x.id === 'h')!.paid).toBe(false)
  })
})

describe('подписки частями и в евро', () => {
  async function setup() {
    const st = await import('./state')
    const s = sample()
    s.bankLinks = { pko: 'a', revolut: 'b' }
    s.subs = [
      { id: 'net', name: 'T-Mobile (интернет)', day: 10, price: 84.98, paid: false },
      { id: 'tel', name: 'T-Mobile (телефоны)', day: 10, price: 105, paid: false, partial: true },
      { id: 'gpt', name: 'ChatGPT', day: 20, price: 23, cur: 'EUR', paid: false },
      { id: 'fl', name: 'Цветы', day: 18, price: 300, paid: false },
    ]
    return { st, s }
  }
  const c = (id: number, body: string) => ({ id, created_at: '2026-11-10T09:00:00Z', body })
  const tm = (id: number, sum: string) => c(id, `PKO: -${sum} PLN Zakup przy użyciu karty T-MOBILE POLSKA`)
  it('телефоны: 35 + 35 копятся, третьи 35 ставят галочку; интернет — по своей сумме', async () => {
    const { st, s } = await setup()
    let s2 = st.ingest(s, [tm(1, '35,00'), tm(2, '84,98'), tm(3, '35,00')], rates)
    const tel = () => s2.subs.find(x => x.id === 'tel')!
    expect(tel().paidAmt).toBe(70)
    expect(tel().paid).toBe(false)
    expect(s2.subs.find(x => x.id === 'net')!.paid).toBe(true)
    const { month } = await import('./calc')
    expect(month(s2, rates, today).subs).toBeCloseTo(35 + 23 * 4.5 + 300, 6) // остаток телефонов + ChatGPT в евро + цветы
    s2 = st.ingest(s2, [tm(4, '35,00')], rates)
    expect(tel().paid).toBe(true)
    st.undoOp(s2, s2.ops.find(o => o.id === 4)!, rates)
    expect(tel().paid).toBe(false)
    expect(tel().paidAmt).toBe(70)
    st.undoOp(s2, s2.ops.find(o => o.id === 1)!, rates)
    expect(tel().paidAmt).toBe(35)
  })
  it('телефоны разом за 105 — сразу галочка', async () => {
    const { st, s } = await setup()
    const s2 = st.ingest(s, [tm(1, '105,00')], rates)
    expect(s2.subs.find(x => x.id === 'tel')!.paid).toBe(true)
    expect(s2.subs.find(x => x.id === 'net')!.paid).toBe(false)
  })
  it('ChatGPT в евро узнаётся по сумме в злотых; цветы — STEMBYSTEM около 300', async () => {
    const { st, s } = await setup()
    const s2 = st.ingest(s, [c(1, 'PKO: -94,10 PLN OPENAI *CHATGPT SUBSCR'), c(2, 'PKO: -155,00 PLN WWW.STEMBYSTEM.FLOWERS'), c(3, 'PKO: -295,00 PLN WWW.STEMBYSTEM.FLOWERS')], rates)
    expect(s2.subs.find(x => x.id === 'gpt')!.paid).toBe(true)
    expect(s2.ops.find(o => o.id === 2)!.subId).toBeUndefined()
    expect(s2.ops.find(o => o.id === 3)!.subId).toBe('fl')
  })
})

describe('доходы в валюте для налога', () => {
  it('злотые как пришли, евро и доллары — по курсу за день до, с округлением до гроша', async () => {
    const { itemPln, tax } = await import('./calc')
    expect(itemPln({ id: 'a', v: 1557.26 })).toBe(1557.26)
    expect(itemPln({ id: 'b', v: 1000, cur: 'EUR', rate: 4.2142 })).toBe(4214.2)
    expect(itemPln({ id: 'c', v: 10, cur: 'USD' })).toBe(0)
    const s = sample()
    s.tax.columns = [{ id: 'z', name: 'Зарплата', rate: 6, items: [{ id: 'e', v: 1000, cur: 'EUR', rate: 4, date: '2026-02-10' }, { id: 'p', v: 1000, date: '2026-02-11' }] }]
    s.tax.payments = []
    expect(tax(s).due).toBe(300)
  })
})

describe('подписки и расходы: «плачу сам»', () => {
  it('выписка не ставит галочку «плачу сам»; разовый вычет уменьшает месяц и пропадает с новым месяцем', async () => {
    const st = await import('./state')
    const calc = await import('./calc')
    const s = sample()
    s.payday = '2026-11-20'
    s.subs = [
      { id: 'm', name: 'Kwartirka Test', day: 10, price: 1000, paid: false, manual: true, once: 100 },
      { id: 'a', name: 'Kwartirka Auto', day: 10, price: 1000, paid: false },
    ]
    const op = { id: 1, at: '2026-11-10T10:00:00Z', dir: -1, amount: 1000, cur: 'PLN', text: 'KWARTIRKA TEST' } as never
    st.markSub(s, op, rates)
    expect(s.subs[0].paid).toBe(false)
    expect(s.subs[1].paid).toBe(true)
    expect(calc.subMonth(s.subs[0], rates)).toBe(900)
    expect(calc.subRemaining(s.subs[0], rates)).toBe(900)
    expect(calc.payTotals(s, rates).subsAll.none).toBe(1900)
    st.setPayday(s, '2026-12-20')
    expect(s.subs[0].once).toBeUndefined()
    expect(calc.subRemaining(s.subs[0], rates)).toBe(1000)
    st.undoNewCycle(s)
    expect(s.subs[0].once).toBe(100)
  })
})

describe('«плачу сам»: галочка — на срок, а не на месяц', () => {
  it('длинный месяц: два срока, отметили первый — ждёт второй, в остатке один', async () => {
    const st = await import('./state')
    const calc = await import('./calc')
    const s = sample()
    s.lastCycle = { at: '2026-12-11T10:00:00Z', payday: '2026-12-11', facts: [], subs: [] }
    s.payday = '2027-01-14'
    s.subs = [
      { id: 'r', name: 'Жильё', day: 12, price: 1000, paid: false, manual: true },
      { id: 'c', name: 'Взносы', day: 10, price: 200, paid: false, manual: true, paidUntil: '2026-12-10' },
      { id: 'e', name: 'Свет', day: 20, price: 50, paid: false, manual: true },
    ]
    const t = new Date(2026, 11, 13)
    const dm = (i: number) => calc.dm(calc.nextDue(s.subs[i], s, t).date)
    expect(dm(0)).toBe('12.12')
    expect(calc.subPaid(s.subs[0], s, t)).toBe(false)
    expect(calc.subRemaining(s.subs[0], rates, s, t)).toBe(2000)
    st.setSubPaid(s, 0, true, t)
    expect(s.subs[0].paidUntil).toBe('2026-12-12')
    expect(dm(0)).toBe('12.01')
    expect(calc.subPaid(s.subs[0], s, t)).toBe(true)
    expect(calc.subRemaining(s.subs[0], rates, s, t)).toBe(1000)
    // Взносы за 10.12 оплачены: следующий срок 10.01, напоминание с 08.01.
    expect(dm(1)).toBe('10.01')
    expect(calc.subPaid(s.subs[1], s, t)).toBe(true)
    expect(calc.subRemaining(s.subs[1], rates, s, t)).toBe(200)
    expect(calc.dueReminders(s, new Date(2027, 0, 7)).map(r => s.subs[r.i].id)).toEqual(['e']) // свет за 20.12 просрочен
    expect(calc.dueReminders(s, new Date(2027, 0, 8)).map(r => s.subs[r.i].id)).toEqual(['e', 'c'])
    // Свет не оплачен: срок 20.12, без галочки.
    expect(dm(2)).toBe('20.12')
    expect(calc.subPaid(s.subs[2], s, t)).toBe(false)
    expect(calc.month(s, rates, t).subs).toBe(1000 + 200 + 50)
    // Сняли галочку — 12.12 снова не оплачен.
    st.setSubPaid(s, 0, false, t)
    expect(dm(0)).toBe('12.12')
    expect(calc.subRemaining(s.subs[0], rates, s, t)).toBe(2000)
  })
})

describe('уведомления сами разносятся по вкладкам', () => {
  async function setup() {
    const st = await import('./state')
    const s = sample()
    s.bankLinks = { pko: 'a', revolut: 'b' }
    s.tax.columns = [
      { id: 'pt', name: 'Patreon', rate: 12, items: [] },
      { id: 'zp', name: 'Зарплата', rate: 6, items: [] },
      { id: 'bm', name: 'Buy Me a Coffee', rate: 12, items: [{ id: 'old', v: 300.5, date: '2026-10-23' }] },
    ]
    s.tax.payments = []
    s.expenses = [{ id: 'ch', name: 'Чынш + электр', amt: { v: 0, cur: 'PLN' }, plan: 1500 }]
    s.rent = []
    // Личные правила в тесте — вымышленные.
    s.rules = [
      { kind: 'income', match: 'acme', column: 'зарплат', keepBalance: true },
      { kind: 'skip', match: 'fundacja testowa' },
      { kind: 'expense', match: 'energia sp', row: 'электр', rent: 'electr' },
    ]
    return { st, s }
  }
  const c = (id: number, at: string, body: string) => ({ id, created_at: at, body })
  it('Patreon и Payoneer — в Patreon, Citibank — в Buy Me a Coffee, повтор не добавляется', async () => {
    const { st, s } = await setup()
    const s2 = st.ingest(s, [
      c(1, '2026-11-05T10:00:00Z', 'revolut: Otrzymano 100,10 zł od PATREON, INC.'),
      c(2, '2026-11-06T10:00:00Z', 'revolut: Otrzymano 200,20 zł od PAYONEER EUROPE'),
      c(3, '2026-10-23T10:00:00Z', 'revolut: Otrzymano 300,50 zł od CITIBANK EUROPE'),
    ], rates)
    const col = (id: string) => s2.tax.columns.find(x => x.id === id)!
    expect(col('pt').items.map(x => [x.date, x.v, x.auto])).toEqual([['2026-11-05', 100.1, 1], ['2026-11-06', 200.2, 2]])
    expect(col('bm').items).toHaveLength(1)
    expect(s2.ops.find(o => o.id === 3)!.booked?.existed).toBe(true)
  })
  it('личное правило: зарплата в евро — в налоги, остаток карты не меняется; «skip» — не в налоги', async () => {
    const { st, s } = await setup()
    const s2 = st.ingest(s, [
      c(1, '2026-11-10T10:00:00Z', 'revolut: Otrzymano 1000,00 € od ACME OU'),
      c(2, '2026-11-12T10:00:00Z', 'PKO: +5000,00 PLN Przelew na konto FUNDACJA TESTOWA'),
    ], rates)
    expect(s2.tax.columns.find(x => x.id === 'zp')!.items[0]).toMatchObject({ v: 1000, cur: 'EUR', date: '2026-11-10' })
    expect(s2.incomes[1].amt.v).toBe(1000)
    expect(s2.tax.columns.flatMap(x => x.items)).toHaveLength(2)
    expect(s2.incomes[0].amt.v).toBe(150 + 5000)
  })
  it('налог на микрорахунок — во взносы; чынш — в факт и историю; личное правило для электричества; отмена всё убирает', async () => {
    const { st, s } = await setup()
    const s2 = st.ingest(s, [
      c(1, '2026-11-10T10:00:00Z', 'PKO: -400,00 PLN Przelew do org. podatkowego URZĄD SKARBOWY'),
      c(2, '2026-11-12T10:00:00Z', 'PKO: -900,00 PLN Przelew wychodzący WSPÓLNOTA MIESZKANIOWA TESTOWA 1'),
      c(3, '2026-11-13T10:00:00Z', 'PKO: -100,00 PLN Przelew ENERGIA SP. Z O.O.'),
    ], rates)
    expect(s2.tax.payments).toEqual([expect.objectContaining({ date: '2026-11-10', amount: 400, auto: 1 })])
    expect(s2.expenses[0].amt.v).toBe(1000)
    expect(s2.rent.map(r => [r.chynsh, r.electr])).toEqual([[0, 100], [900, 0]])
    for (const id of [3, 2, 1]) st.undoOp(s2, s2.ops.find(o => o.id === id)!, rates)
    expect(s2.expenses[0].amt.v).toBe(0)
    expect(s2.rent).toHaveLength(0)
    expect(s2.tax.payments).toHaveLength(0)
  })
  it('ручная запись тоже разносится', async () => {
    const { st, s } = await setup()
    st.addManual(s, 'revolut', 1, 300, 'Patreon', rates, '2026-11-15T10:00:00Z')
    expect(s.tax.columns[0].items[0]).toMatchObject({ v: 300, date: '2026-11-15' })
  })
})

describe('новая дата поступления — новый месяц', () => {
  it('следующий месяц — обнуляет факт и галочки; тот же месяц или назад — нет; можно вернуть', async () => {
    const { setPayday, undoNewCycle } = await import('./state')
    const s = sample()
    s.expenses[0].amt.v = 500
    s.subs[1].paid = true
    setPayday(s, '2026-11-10')
    setPayday(s, '2026-11-18')
    setPayday(s, '2026-11-02')
    expect(s.expenses[0].amt.v).toBe(500)
    setPayday(s, '2026-12-13')
    expect(s.expenses[0].amt.v).toBe(0)
    expect(s.subs.every(x => !x.paid)).toBe(true)
    expect(s.expenses[0].plan).toBe(500)
    undoNewCycle(s)
    expect(s.payday).toBe('2026-11-02')
    expect(s.expenses[0].amt.v).toBe(500)
    expect(s.subs[1].paid).toBe(true)
  })
})

describe('сверка с выпиской банка', () => {
  const feedOf = (fetchedAt: string, available: number, tx: any[], role = 'pko') => ({
    fetchedAt,
    sessions: { pko: { valid_until: '2027-05-01T00:00:00Z' } },
    errors: [],
    accounts: [{ uid: 'u1', bank: role as any, role, cur: 'PLN', last4: '0000', available, booked: null, at: fetchedAt, tx }],
  })
  const t = (id: string, date: string, amount: number, dir: 1 | -1, text = 'Sklep', pending = false) => ({ id, date, amount, cur: 'PLN', dir, pending, text })

  it('пропущенная операция добавляется, остаток — как в банке', async () => {
    const { ingest } = await import('./state')
    const { reconcile } = await import('./bank')
    let s = sample()
    s.bankLinks = { pko: 'a', revolut: 'b' }
    s.bankSync = { since: '2026-11-01', fetchedAt: '' }
    s = ingest(s, [{ id: 1, created_at: '2026-11-04T09:00:00Z', body: 'PKO: 4 lis 2026 o 10:00 - Zapłacono 10,00 zł w Piekarnia' }], rates)
    expect(s.incomes[0].amt.v).toBe(140)
    const f = feedOf('2026-11-04T16:00:00Z', 125, [t('A', '2026-11-04', 10, -1, 'Piekarnia'), t('B', '2026-11-04', 15, -1, 'Kiosk')])
    const s2 = reconcile(s, f, rates)
    expect(s2.ops.filter(o => o.fromBank).map(o => o.amount)).toEqual([15])
    expect(s2.ops.find(o => o.amount === 10)!.bankTx).toBe('A')
    expect(s2.incomes[0].amt.v).toBe(125)
    // Та же выписка второй раз ничего не меняет.
    expect(reconcile(s2, f, rates)).toBe(s2)
  })

  it('ручная запись, которую банк ещё не провёл, не пропадает при новой выписке; проведённая — не списывается дважды', async () => {
    const { addManual } = await import('./state')
    const { reconcile } = await import('./bank')
    let s = sample()
    s.bankLinks = { pko: 'a', revolut: 'b' }
    s.bankSync = { since: '2026-11-01', start: '2026-11-01', fetchedAt: '' }
    addManual(s, 'pko', -1, 40, 'перевод в воскресенье', rates, '2026-11-08T12:00:00Z')
    expect(s.incomes[0].amt.v).toBe(110)
    // Выписка в тот же день, позже записи: банк перевод ещё не провёл, остаток прежний.
    s = reconcile(s, feedOf('2026-11-08T16:00:00Z', 150, []), rates)
    expect(s.incomes[0].amt.v).toBe(110)
    // В понедельник банк провёл: запись совпала с операцией, остаток — как в банке.
    s = reconcile(s, feedOf('2026-11-09T16:00:00Z', 110, [t('X', '2026-11-09', 40, -1, 'Przelew')]), rates)
    expect(s.ops.find(o => o.amount === 40)!.bankTx).toBe('X')
    expect(s.ops.filter(o => o.amount === 40)).toHaveLength(1)
    expect(s.incomes[0].amt.v).toBe(110)
  })

  it('прошлое до подключения не добавляется, с дня подключения — добавляется; остаток выравнивается', async () => {
    const { reconcile } = await import('./bank')
    const s = sample()
    s.bankLinks = { pko: 'a', revolut: 'b' }
    const s2 = reconcile(s, feedOf('2026-11-04T16:00:00Z', 140, [t('old', '2026-11-01', 99, -1), t('new', '2026-11-04', 10, -1)]), rates)
    expect(s2.ops.map(o => o.bankTx)).toEqual(['new'])
    expect(s2.bankSync).toMatchObject({ start: '2026-11-04', since: '2026-11-04' })
    expect(s2.incomes[0].amt.v).toBe(140)
  })

  it('Revolut проводит сразу — его операции добавляются с дня подключения', async () => {
    const { reconcile } = await import('./bank')
    const s = sample()
    s.bankLinks = { pko: 'a', revolut: 'b' }
    const f = feedOf('2026-11-04T16:00:00Z', 988, [t('r1', '2026-11-04', 12, -1, 'Jan T'), t('r0', '2026-11-03', 5, -1)], 'revolut')
    const s2 = reconcile(s, f, rates)
    expect(s2.ops.map(o => o.amount)).toEqual([12])
    expect(s2.incomes[1].amt.v).toBe(988)
  })

  it('прежняя сверка со старыми правилами разбирается заново, без дублей', async () => {
    const { reconcile } = await import('./bank')
    const s = sample()
    s.bankLinks = { pko: 'a', revolut: 'b' }
    const f = feedOf('2026-11-04T16:00:00Z', 988, [t('r1', '2026-11-04', 12, -1)], 'revolut')
    s.bankSync = { since: '2026-11-07', fetchedAt: f.fetchedAt }
    const s2 = reconcile(s, f, rates)
    expect(s2.ops).toHaveLength(1)
    expect(s2.bankSync).toMatchObject({ start: '2026-11-04', since: '2026-11-04' })
    expect(reconcile(s2, f, rates)).toBe(s2)
  })

  it('уведомление после выписки: не дублируется, а новое прибавляется к остатку', async () => {
    const { ingest } = await import('./state')
    const { reconcile } = await import('./bank')
    let s = sample()
    s.bankLinks = { pko: 'a', revolut: 'b' }
    s.bankSync = { since: '2026-11-01', fetchedAt: '' }
    s = reconcile(s, feedOf('2026-11-04T16:00:00Z', 140, [t('A', '2026-11-04', 10, -1)]), rates)
    // Запоздавший пуш о той же покупке и новый пуш о следующей.
    s = ingest(s, [
      { id: 5, created_at: '2026-11-04T16:10:00Z', body: 'PKO: 4 lis 2026 o 17:10 - Zapłacono 10,00 zł w Sklep' },
      { id: 6, created_at: '2026-11-04T17:00:00Z', body: 'PKO: 4 lis 2026 o 18:00 - Zapłacono 7,00 zł w Kawa' },
    ], rates)
    expect(s.ops.find(o => o.id === 5)!.status).toBe('matched')
    expect(s.incomes[0].amt.v).toBe(133)
    // Следующая выписка ещё не видит кофе (он в обработке у банка) — остаток всё равно учитывает пуш.
    const s2 = reconcile(s, feedOf('2026-11-04T16:30:00Z', 140, [t('A', '2026-11-04', 10, -1)]), rates)
    expect(s2.incomes[0].amt.v).toBe(133)
  })

  it('«в обработке» → проведено с новым номером: без дубля', async () => {
    const { reconcile } = await import('./bank')
    let s = sample()
    s.bankLinks = { pko: 'a', revolut: 'b' }
    s.bankSync = { since: '2026-11-01', fetchedAt: '' }
    s = reconcile(s, feedOf('2026-11-04T10:00:00Z', 130, [t('P1', '2026-11-04', 20, -1, 'Kino', true)]), rates)
    s = reconcile(s, feedOf('2026-11-05T10:00:00Z', 130, [t('B1', '2026-11-05', 20, -1, 'Kino')]), rates)
    expect(s.ops.filter(o => o.amount === 20)).toHaveLength(1)
    expect(s.ops[0]).toMatchObject({ bankTx: 'B1', bankPending: false })
  })

  it('из выписки ставится галочка подписки', async () => {
    const { reconcile } = await import('./bank')
    const s = sample()
    s.bankLinks = { pko: 'a', revolut: 'b' }
    s.bankSync = { since: '2026-11-01', fetchedAt: '' }
    const s2 = reconcile(s, feedOf('2026-11-05T10:00:00Z', 100, [t('H', '2026-11-05', 50, -1, 'HETZNER ONLINE GMBH')]), rates)
    expect(s2.subs.find(x => x.id === 's1')!.paid).toBe(true)
  })
})

describe('описание операции из выписки', () => {
  it('без служебных кодов и склеенного города', async () => {
    const { txLabel } = await import('./bank')
    expect(txLabel('WarszawaSKLEP ZIELONY 7PL')).toBe('SKLEP ZIELONY 7')
    expect(txLabel('00000012345678901 · MOBILE-PAYMENT-POS-NO-CARD-TX-CODE')).toBe('BLIK в магазине')
    expect(txLabel('JAN TESTOWNA · P · TRANSFER-IN')).toBe('JAN TESTOWNA · P · перевод')
    expect(txLabel('BANK XY1234Z 01 · CASH-IN-ATM')).toBe('внесение наличных')
    expect(txLabel('KrakowKAWA NA LAWIEPL')).toBe('KAWA NA LAWIE')
    expect(txLabel('Kawiarnia Test')).toBe('Kawiarnia Test')
  })
})

describe('дата следующего списания подписки', () => {
  const st = () => {
    const s = sample()
    s.payday = '2026-11-10'
    return s
  }
  it('не оплачена — в этом месяце бюджета, оплачена — месяцем позже', async () => {
    const { nextDue, dm } = await import('./calc')
    const s = st()
    const t = new Date(2026, 10, 4)
    expect(dm(nextDue({ id: 'a', name: 'A', day: 8, price: 1, paid: false }, s, t).date)).toBe('8.11')
    expect(dm(nextDue({ id: 'a', name: 'A', day: 3, price: 1, paid: true }, s, t).date)).toBe('3.12')
    expect(dm(nextDue({ id: 'a', name: 'A', day: 19, price: 1, paid: true }, s, t).date)).toBe('19.11')
    expect(dm(nextDue({ id: 'a', name: 'A', day: 31, price: 1, paid: true }, s, t).date)).toBe('30.11')
  })
  it('день прошёл, а списания нет — просрочка; PKO проводит с задержкой — три дня отсрочки', async () => {
    const { nextDue } = await import('./calc')
    const s = st()
    const a = { id: 'a', name: 'A', day: 3, price: 1, paid: false }
    expect(nextDue(a, s, new Date(2026, 10, 6)).overdue).toBe(false)
    expect(nextDue(a, s, new Date(2026, 10, 7)).overdue).toBe(true)
    expect(nextDue({ id: 'a', name: 'A', day: 8, price: 1, paid: false }, s, new Date(2026, 10, 4)).overdue).toBe(false)
    // Прошлый раз списалось с Revolut — он проводит сразу, отсрочки нет.
    s.ops.push({ id: 1, at: '2026-10-03T10:00:00Z', bank: 'revolut', text: 'A', amount: 1, cur: 'PLN', dir: -1, status: 'applied', subId: 'a' })
    expect(nextDue(a, s, new Date(2026, 10, 4)).overdue).toBe(true)
  })
  it('«плачу сам» — плашка за 2 дня до срока и после него, пока не оплачено', async () => {
    const { dueReminders, dm } = await import('./calc')
    const s = st()
    s.payday = '2026-12-10' // месяц бюджета — с 10.11
    s.subs = [
      { id: 'a', name: 'Счёт', day: 22, price: 10, paid: false, manual: true },
      { id: 'b', name: 'Автосписание', day: 21, price: 10, paid: false },
      { id: 'c', name: 'Пополнение', day: 15, price: 5, paid: false, manual: true },
      { id: 'd', name: 'Уже оплачено', day: 21, price: 5, paid: true, manual: true },
    ]
    expect(dueReminders(s, new Date(2026, 10, 12))).toEqual([])
    expect(dueReminders(s, new Date(2026, 10, 13)).map(r => s.subs[r.i].id)).toEqual(['c'])
    const r = dueReminders(s, new Date(2026, 10, 20))
    expect(r.map(x => [s.subs[x.i].id, dm(x.date), x.late])).toEqual([
      ['c', '15.11', true],
      ['a', '22.11', false],
    ])
    s.subs[0].paid = true
    expect(dueReminders(s, new Date(2026, 10, 20)).map(x => s.subs[x.i].id)).toEqual(['c'])
  })
  it('карты и готувка: расходы по факту, подписки — все и остаток', async () => {
    const { payTotals } = await import('./calc')
    const s = st()
    s.expenses = [
      { id: 'e1', name: 'А', amt: { v: 100, cur: 'PLN' }, plan: 500, pay: 'pko' },
      { id: 'e2', name: 'Б', amt: { v: 40, cur: 'PLN' }, pay: 'revolut' },
      { id: 'e3', name: 'В', amt: { v: 30, cur: 'PLN' }, plan: 300, pay: 'cash' },
      { id: 'e4', name: 'Г', amt: { v: 7, cur: 'PLN' } },
    ]
    s.subs = [
      { id: 'a', name: 'A', day: 1, price: 10, paid: true, bank: 'pko' },
      { id: 'b', name: 'B', day: 2, price: 20, paid: false, bank: 'revolut' },
      { id: 'c', name: 'C', day: 3, price: 5, paid: false, bank: 'cash' },
      { id: 'd', name: 'D', day: 4, price: 2, paid: false },
    ]
    const t = payTotals(s, rates)
    expect(t.exp).toEqual({ card: 140, cash: 30, none: 7 })
    expect(t.subsAll).toEqual({ card: 30, cash: 5, none: 2 })
    expect(t.subsLeft).toEqual({ card: 20, cash: 5, none: 2 })
    expect(t.total).toEqual({ card: 170, cash: 35, none: 9 })
  })
  it('списали на день раньше — подписка переезжает на этот день; отмена возвращает', async () => {
    const { ingest, undoOp } = await import('./state')
    let s = sample()
    s.bankLinks = { pko: 'a', revolut: 'b' }
    s.subs[0].day = 5
    s = ingest(s, [{ id: 9, created_at: '2026-11-04T10:00:00Z', body: 'revolut: 4 lis 2026 o 11:00 - Zapłacono 50,00 zł w HETZNER' }], rates)
    expect(s.subs[0]).toMatchObject({ paid: true, day: 4 })
    undoOp(s, s.ops[0], rates)
    expect(s.subs[0]).toMatchObject({ paid: false, day: 5 })
  })
})

describe('одинаковые суммы в разные дни', () => {
  it('вчерашняя ручная запись не съедает сегодняшний перевод', async () => {
    const { addManual } = await import('./state')
    const { reconcile } = await import('./bank')
    const s = sample()
    s.bankLinks = { pko: 'a', revolut: 'b' }
    addManual(s, 'revolut', -1, 12, 'Яну', rates, '2026-11-03T18:00:00Z')
    const tx = (id: string, date: string) => ({ id, date, amount: 12, cur: 'PLN', dir: -1 as const, pending: false, text: 'Jan T' })
    const f = {
      fetchedAt: '2026-11-04T16:00:00Z',
      sessions: {},
      errors: [],
      accounts: [{ uid: 'u', bank: 'revolut' as const, role: 'revolut', cur: 'PLN', last4: '0', available: 976, booked: null, at: '2026-11-04T16:00:00Z', tx: [tx('y', '2026-11-03'), tx('t', '2026-11-04')] }],
    }
    const s2 = reconcile(s, f, rates)
    expect(s2.ops.find(o => o.manual)!.bankTx).toBe('y')
    expect(s2.ops.filter(o => o.fromBank).map(o => o.bankTx)).toEqual(['t'])
  })
})

describe('уведомления без суммы', () => {
  it('в список операций не попадают', async () => {
    const { ingest } = await import('./state')
    const s = sample()
    const s2 = ingest(s, [{ id: 3, created_at: '2026-11-04T16:00:00Z', body: 'revolut: Stuknij, aby wyświetlić szczegóły.' }], rates)
    expect(s2.ops).toHaveLength(0)
    expect(s2.lastCommentId).toBe(3)
  })
})

describe('подписки через Apple и порядок списка', () => {
  const feedOf = (tx: any[]) => ({
    fetchedAt: '2026-11-20T16:00:00Z',
    sessions: {},
    errors: [],
    accounts: [{ uid: 'u1', bank: 'pko' as any, role: 'pko', cur: 'PLN', last4: '0000', available: 100, booked: null, at: '2026-11-20T16:00:00Z', tx }],
  })
  const apple = (id: string, date: string, amount: number) => ({ id, date, amount, cur: 'PLN', dir: -1, pending: false, text: 'APPLE.COM/BILAPPLE.COM/BILLIE' })
  const withApple = () => {
    const s = sample()
    s.bankLinks = { pko: 'a', revolut: 'b' }
    s.bankSync = { since: '2026-11-01', start: '2026-11-01', fetchedAt: '' }
    s.subs = [
      { id: 'cloud', name: 'iCloud+', day: 18, price: 9.5, paid: false },
      { id: 'school', name: 'Librus', day: 12, price: 9.5, paid: false },
      { id: 'kid', name: 'Apple — ChatGPT дочки', day: 7, price: 21, paid: false },
    ]
    return s
  }

  it('одинаковая цена — галочку получает подписка, ближайшая по дню', async () => {
    const { reconcile } = await import('./bank')
    const s = reconcile(withApple(), feedOf([apple('x1', '2026-11-12', 9.5)]), rates)
    expect(s.subs.map(x => x.paid)).toEqual([false, true, false])
    const s2 = reconcile(withApple(), feedOf([apple('x2', '2026-11-18', 9.5)]), rates)
    expect(s2.subs.map(x => x.paid)).toEqual([true, false, false])
  })

  it('подписка с «Apple» в названии узнаёт списание APPLE.COM/BILL', async () => {
    const { reconcile } = await import('./bank')
    const s = reconcile(withApple(), feedOf([apple('x3', '2026-11-07', 21)]), rates)
    expect(s.subs.find(x => x.id === 'kid')!.paid).toBe(true)
  })

  it('сверху ближайшие неоплаченные, оплаченные — внизу', async () => {
    const { subOrder } = await import('./calc')
    const s = withApple()
    s.payday = '2026-11-10'
    s.subs[1].paid = true
    const order = subOrder(s, new Date(2026, 10, 11)).map(i => s.subs[i].id)
    expect(order).toEqual(['cloud', 'kid', 'school'])
  })
})

describe('таблица в раскладке старого листа', () => {
  it('блоки на своих местах, формулы ссылаются на нужные ячейки', async () => {
    const { buildGrid, sheetBody } = await import('./sheet')
    const s = sample()
    s.payday = '2026-11-10'
    s.subs = Array.from({ length: 15 }, (_, i) => ({ id: 's' + i, name: 'Сервис ' + i, day: i + 1, price: 10, paid: i > 0 }))
    s.rent = [{ id: 'r', date: '2026-01-05', chynsh: 900, electr: 100, rent: 3000, note: '' }]
    const g = buildGrid(s, rates, new Date(2026, 10, 7))
    expect(g.get('B1')!.v).toBe('Доходы')
    expect(g.get('E16')!.f).toBe('=SUM(B16-D16)')
    // 15 подписок — «ИТОГО» опускается на строку 17, «Подписки» в расходах берут её.
    expect(g.get('L17')!.v).toBe('ИТОГО:')
    expect(g.get('D12')!.f).toBe('=M17')
    expect(g.get('M2')!.v).toBe(10)
    expect(g.get('A23')!.v).toBe('Итого:')
    expect(g.get('B24')!.v).toBe('Чынш')
    expect(g.get('A25')).toMatchObject({ date: '2026-01-05', fmt: 'dd.mm.yyyy' })
    expect(g.get('F1')).toMatchObject({ date: '2026-10-10', fmt: 'dd.mm' })
    expect(g.get('G1')!.v).toBe(31)
    const body = sheetBody(g, 'Бюджет', '2026')
    const cell = body.sheets[0].data[0].rowData[15].values[4] as any
    expect(cell.userEnteredValue.formulaValue).toBe('=SUM(B16-D16)')
    expect((body.sheets[0].data[0].rowData[0].values[5] as any).userEnteredValue.numberValue).toBe(46305)
  })
})

describe('переводы в сбережения Revolut', () => {
  const feedOf = (tx: any[]) => ({
    fetchedAt: '2026-11-20T16:00:00Z',
    sessions: {},
    errors: [],
    accounts: [{ uid: 'u2', bank: 'revolut' as any, role: 'revolut', cur: 'PLN', last4: '0000', available: 100, booked: null, at: '2026-11-20T16:00:00Z', tx }],
  })
  const t = (id: string, amount: number, dir: 1 | -1, text: string) => ({ id, date: '2026-11-20', amount, cur: 'PLN', dir, pending: false, text })
  const withSaving = () => {
    const s = sample()
    s.bankLinks = { pko: 'a', revolut: 'b' }
    s.bankSync = { since: '2026-11-01', start: '2026-11-01', fetchedAt: '' }
    s.assets = [{ id: 'sv', name: 'Oszczędności', amt: { v: 1000, cur: 'PLN' } }]
    return s
  }

  it('«To Oszczędności» прибавляет, «From Oszczędności» вычитает', async () => {
    const { reconcile } = await import('./bank')
    const s = reconcile(withSaving(), feedOf([t('a1', 250, -1, 'To Oszczędności'), t('a2', 40, 1, 'From Oszczędności')]), rates)
    expect(s.assets[0].amt.v).toBe(1210)
  })

  it('отмена операции возвращает сумму обратно', async () => {
    const { reconcile } = await import('./bank')
    const { undoOp } = await import('./state')
    const s = reconcile(withSaving(), feedOf([t('a3', 300, -1, 'To Oszczędności')]), rates)
    expect(s.assets[0].amt.v).toBe(1300)
    undoOp(s, s.ops.find(o => o.bankTx === 'a3')!, rates)
    expect(s.assets[0].amt.v).toBe(1000)
  })
})

describe('выписка операций', () => {
  const op = (id: number, at: string, bank: 'pko' | 'revolut', dir: 1 | -1, amount: number, status: any = 'applied', extra: any = {}) =>
    ({ id, at, bank, text: 'Sklep ' + id, amount, cur: 'PLN', dir, status, fromBank: true, ...extra }) as any
  const st = () => {
    const s = sample()
    s.ops = [
      op(1, '2026-11-05T12:00:00', 'pko', -1, 10),
      op(2, '2026-11-06T12:00:00', 'revolut', 1, 100),
      op(3, '2026-11-07T12:00:00', 'pko', -1, 20, 'matched'),
      op(4, '2026-11-08T12:00:00', 'pko', -1, 5, 'unknown'),
      op(5, '2026-11-09T12:00:00', 'revolut', -1, 30, 'applied', { fromBank: false, manual: true, note: 'наличные' }),
      op(6, '2026-12-01T12:00:00', 'pko', -1, 99),
    ]
    return s
  }
  it('только учтённые операции за период, по банку', async () => {
    const { statementRows, statementTotals } = await import('./statement')
    const all = statementRows(st(), 'all', '2026-11-01', '2026-11-30')
    expect(all.map(r => r.out || r.inc)).toEqual([30, 100, 10])
    expect(all[0]).toMatchObject({ source: 'вручную', text: 'наличные' })
    expect(statementRows(st(), 'pko', '2026-11-01', '2026-11-30').map(r => r.out)).toEqual([10])
    expect(statementTotals(all).PLN).toEqual({ inc: 100, out: 40, diff: 60, count: 3 })
  })
  it('страница для PDF с названием и итогами', async () => {
    const { statementHtml } = await import('./statement')
    const html = statementHtml(st(), 'all', '2026-11-01', '2026-11-30')
    expect(html).toContain('<title>Выписка PKO и Revolut 01.11–30.11.2026</title>')
    expect(html).toContain('+60,00 zł')
  })
})
