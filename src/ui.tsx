import { useEffect, useRef, useState } from 'react'
import { brandsOf } from './brands'
import { toPln } from './calc'
import { uid } from './state'
import { CURRENCIES, CUR_SIGN, PAY_NAME, type Money, type Pay, type Rates, type Row } from './types'

/** Денежные суммы — всегда с сотыми. */
export const fmt = (n: number, d = 2) =>
  (Math.round(n * 10 ** d) / 10 ** d).toLocaleString('ru-RU', { minimumFractionDigits: d, maximumFractionDigits: d })

const parseNum = (s: string) => {
  const n = Number(s.replace(/[\s ]/g, '').replace(',', '.'))
  return Number.isFinite(n) ? n : 0
}

/** Телефон/планшет: у цифровой клавиатуры iPhone нет «Ввода» — значение вносится, когда уходишь из поля. */
const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches

/**
 * Поле, которое на компьютере вносит значение только по «Ввод» (ушли без «Ввода» — вписанное отменяется),
 * а на телефоне — и при уходе из поля. Пока не подтверждено, поле подсвечено (класс pending).
 */
function Draft({
  shown,
  commit,
  className,
  width,
  placeholder,
  inputMode,
}: {
  shown: string
  commit: (text: string) => void
  className: string
  width?: number
  placeholder?: string
  inputMode?: 'decimal'
}) {
  const [text, setText] = useState(shown)
  const editing = useRef(false)
  const committed = useRef(false)
  useEffect(() => {
    if (!editing.current) setText(shown)
  }, [shown])
  const pending = text !== shown
  return (
    <span className="draft">
      <input
        className={className + (pending ? ' pending' : '')}
        style={width ? { width } : undefined}
        value={text}
        placeholder={placeholder}
        inputMode={touch ? inputMode : undefined}
        enterKeyHint="enter"
        title={pending ? 'Нажмите «Ввод», чтобы внести' : undefined}
        onFocus={() => (editing.current = true)}
        onBlur={() => {
          editing.current = false
          // После «Ввода» оставляем вписанное — значение уже внесено; на телефоне вносим и без «Ввода»; иначе отменяем.
          if (!committed.current) {
            if (touch && text !== shown) commit(text)
            else setText(shown)
          }
          committed.current = false
        }}
        onKeyDown={e => {
          if (e.key === 'Enter') {
            e.preventDefault()
            commit(text)
            committed.current = true
            ;(e.target as HTMLInputElement).blur()
          } else if (e.key === 'Escape') {
            setText(shown)
            ;(e.target as HTMLInputElement).blur()
          }
        }}
        onChange={e => setText(e.target.value)}
      />
      {pending && <span className="enter">↵</span>}
    </span>
  )
}

const numText = (v: number, money: boolean) => (!v ? '' : money ? v.toFixed(2).replace('.', ',') : String(v).replace('.', ','))

/** Число: запятая и пробелы допустимы, вносится по «Ввод». Денежное (по умолчанию) — с сотыми; для дня, года, процента — money={false}. */
export function Num({
  value,
  onChange,
  className,
  width,
  money = true,
}: {
  value: number
  onChange: (n: number) => void
  className?: string
  width?: number
  money?: boolean
}) {
  const commit = (t: string) => onChange(money ? Math.round(parseNum(t) * 100) / 100 : parseNum(t))
  return <Draft shown={numText(value, money)} commit={commit} className={className ?? 'num'} width={width} placeholder={money ? '0,00' : '0'} inputMode="decimal" />
}

/** Текст (название строки), вносится по «Ввод». */
export function Txt({ value, onChange, className, placeholder }: { value: string; onChange: (s: string) => void; className?: string; placeholder?: string }) {
  return <Draft shown={value} commit={t => onChange(t.trim())} className={className ?? 'name'} placeholder={placeholder} />
}

/** Логотипы брендов, найденных в названии. */
export function Logos({ name }: { name: string }) {
  const list = brandsOf(name)
  if (!list.length) return null
  return (
    <span className="logos">
      {list.map(b => (
        <span key={b.key} className="lg">
          <img src={b.src} alt="" />
        </span>
      ))}
    </span>
  )
}

/**
 * Сумма с валютой. Пока курсор в поле — рядом окошко «zł · $ · €»; ничего не выбрали — злотые.
 * В валюте под суммой мелко — сколько это в злотых по курсу NBP.
 * live: курс всегда текущий (для денег, которые лежат в валюте); иначе курс фиксируется в момент выбора.
 */
export function MoneyInput({ m, onChange, rates, live }: { m: Money; onChange: (m: Money) => void; rates: Rates; live?: boolean }) {
  const [menu, setMenu] = useState(false)
  return (
    <div
      className="money"
      onFocus={() => setMenu(true)}
      onBlur={e => !e.currentTarget.contains(e.relatedTarget as Node) && setMenu(false)}
    >
      <div className="money-in">
        <Num value={m.v} onChange={v => onChange({ ...m, v })} />
        {m.cur !== 'PLN' && <span className="cur">{CUR_SIGN[m.cur]}</span>}
      </div>
      {m.cur !== 'PLN' && <div className="conv">≈ {fmt(toPln(m, rates))} zł</div>}
      {menu && (
        <div className="menu">
          {CURRENCIES.map(c => (
            <button
              key={c}
              type="button"
              className={c === m.cur ? 'on' : ''}
              // Не уводить курсор из поля: вписанная сумма и «Ввод» продолжают работать.
              onMouseDown={e => e.preventDefault()}
              onClick={() => {
                if (c !== m.cur) onChange({ v: m.v, cur: c, ...(c === 'PLN' || live ? {} : { rate: rates[c] }) })
              }}
            >
              {CUR_SIGN[c]}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function Rows({
  rows,
  onChange,
  rates,
  live,
  withPlan,
  withPay,
  addLabel = '+ строка',
  extra,
}: {
  rows: Row[]
  onChange: (rows: Row[]) => void
  rates: Rates
  live?: boolean
  withPlan?: boolean
  /** Колонка «чем платим»: PKO / Revolut / Готувка (для расходов). */
  withPay?: boolean
  addLabel?: string
  extra?: (r: Row) => React.ReactNode
}) {
  const set = (i: number, patch: Partial<Row>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  // Перетаскивание строк за ручку ⠿: откуда тянем и куда встанет (индекс «перед какой строкой»).
  const [from, setFrom] = useState<number | null>(null)
  const [to, setTo] = useState<number | null>(null)
  const drop = () => {
    if (from !== null && to !== null && to !== from && to !== from + 1) {
      const next = [...rows]
      const [moved] = next.splice(from, 1)
      next.splice(to > from ? to - 1 : to, 0, moved)
      onChange(next)
    }
    setFrom(null)
    setTo(null)
  }
  return (
    <>
      <table className={'rows' + (from !== null ? ' dragging' : '')}>
        {withPlan && rows.length > 0 && (
          <thead>
            <tr>
              <th />
              <th />
              {withPay && <th>Счёт</th>}
              <th className="r">план</th>
              <th className="r">факт</th>
              <th />
            </tr>
          </thead>
        )}
        <tbody>
          {rows.map((r, i) => (
            <tr
              key={r.id}
              className={(from === i ? 'moving' : '') + (to === i ? ' dropbefore' : '') + (to === rows.length && i === rows.length - 1 ? ' dropafter' : '')}
              onDragOver={e => {
                if (from === null) return
                e.preventDefault()
                const box = e.currentTarget.getBoundingClientRect()
                setTo(e.clientY < box.top + box.height / 2 ? i : i + 1)
              }}
              onDrop={e => {
                e.preventDefault()
                drop()
              }}
            >
              <td className="grip">
                <span
                  draggable
                  title="Перетащите, чтобы поменять порядок"
                  onDragStart={e => {
                    e.dataTransfer.effectAllowed = 'move'
                    e.dataTransfer.setData('text/plain', r.name)
                    const tr = e.currentTarget.closest('tr')
                    if (tr) e.dataTransfer.setDragImage(tr, 12, 16)
                    setFrom(i)
                  }}
                  onDragEnd={() => {
                    setFrom(null)
                    setTo(null)
                  }}
                >
                  ⠿
                </span>
              </td>
              <td>
                <div className="nmcell">
                  <Logos name={r.name} />
                  <Txt value={r.name} placeholder="Название" onChange={name => set(i, { name })} />
                  {extra?.(r)}
                </div>
              </td>
              {withPay && (
                <td>
                  <select
                    className={'subbank' + (r.pay ? ' ' + r.pay : '')}
                    value={r.pay ?? ''}
                    title="С какого счёта платится"
                    onChange={e => {
                      const { pay: _, ...rest } = r
                      onChange(rows.map((x, j) => (j === i ? (e.target.value ? { ...rest, pay: e.target.value as Pay } : rest) : x)))
                    }}
                  >
                    <option value="">—</option>
                    {(Object.keys(PAY_NAME) as Pay[]).map(p => (
                      <option key={p} value={p}>
                        {PAY_NAME[p]}
                      </option>
                    ))}
                  </select>
                </td>
              )}
              {withPlan && (
                <td className="r">
                  <span className="plancell">
                    <Num className="num plan" width={86} value={r.plan ?? 0} onChange={plan => set(i, { plan })} />
                    {r.amt.v ? (
                      <button
                        className="tofact back"
                        title="Убрать факт (план остаётся)"
                        aria-label="Убрать факт, план остаётся"
                        disabled={!r.plan}
                        onClick={() => set(i, { amt: { ...r.amt, v: 0 } })}
                      >
                        ←
                      </button>
                    ) : (
                      <button
                        className="tofact"
                        title="Перенести план в факт"
                        aria-label="Перенести план в факт"
                        disabled={!r.plan}
                        onClick={() => set(i, { amt: { v: r.plan ?? 0, cur: 'PLN' } })}
                      >
                        →
                      </button>
                    )}
                  </span>
                </td>
              )}
              <td className="r">
                <MoneyInput m={r.amt} rates={rates} live={live} onChange={amt => set(i, { amt })} />
              </td>
              <td className="del">
                <button
                  className="x"
                  aria-label="Удалить строку"
                  onClick={() => confirm(`Удалить «${r.name || 'строку'}»?`) && onChange(rows.filter((_, j) => j !== i))}
                >
                  ×
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button className="add" onClick={() => onChange([...rows, { id: uid(), name: '', amt: { v: 0, cur: 'PLN' }, ...(withPlan ? { plan: 0 } : {}) }])}>
        {addLabel}
      </button>
    </>
  )
}
