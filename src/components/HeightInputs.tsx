import { useState } from 'react'
import { cmToFeetInches, feetInchesToCm, formatHeight } from '../lib/height'

/**
 * Two-way synced height inputs: editing cm updates ft + in, editing ft/in
 * updates cm. The parent stores the canonical height_cm.
 */
export function HeightInputs({
  valueCm,
  onChange,
  idPrefix = 'height',
}: {
  valueCm: number | null
  onChange: (cm: number | null) => void
  idPrefix?: string
}) {
  const [cmText, setCmText] = useState(valueCm == null ? '' : String(valueCm))
  const init = valueCm == null ? null : cmToFeetInches(valueCm)
  const [ftText, setFtText] = useState(init ? String(init.feet) : '')
  const [inText, setInText] = useState(init ? String(init.inches) : '')
  const [seen, setSeen] = useState<number | null>(valueCm)

  // External change (e.g. profile loaded from Dexie) -> refresh the fields.
  if (valueCm !== seen) {
    setSeen(valueCm)
    const parsed = cmText === '' ? null : Number(cmText)
    if (parsed !== valueCm) {
      setCmText(valueCm == null ? '' : String(valueCm))
      const fi = valueCm == null ? null : cmToFeetInches(valueCm)
      setFtText(fi ? String(fi.feet) : '')
      setInText(fi ? String(fi.inches) : '')
    }
  }

  function emit(cm: number | null) {
    setSeen(cm)
    onChange(cm)
  }

  function onCm(v: string) {
    setCmText(v)
    if (v === '') { setFtText(''); setInText(''); emit(null); return }
    const cm = Number(v)
    if (!Number.isFinite(cm)) return
    const fi = cmToFeetInches(cm)
    setFtText(String(fi.feet))
    setInText(String(fi.inches))
    emit(Math.round(cm))
  }

  function onFtIn(ft: string, inch: string) {
    setFtText(ft)
    setInText(inch)
    if (ft === '' && inch === '') { setCmText(''); emit(null); return }
    const cm = feetInchesToCm(Number(ft || 0), Number(inch || 0))
    setCmText(String(cm))
    emit(cm)
  }

  return (
    <fieldset className="space-y-1">
      <legend className="text-sm font-semibold">
        Height {valueCm != null && <span className="font-normal text-muted">· {formatHeight(valueCm)}</span>}
      </legend>
      <div className="grid grid-cols-3 gap-2">
        <label className="block text-xs font-bold text-muted" htmlFor={idPrefix + '-cm'}>cm
          <input id={idPrefix + '-cm'} className="input min-h-11" type="number" inputMode="numeric" min={100} max={260}
            value={cmText} onChange={(e) => onCm(e.target.value)} />
        </label>
        <label className="block text-xs font-bold text-muted" htmlFor={idPrefix + '-ft'}>ft
          <input id={idPrefix + '-ft'} className="input min-h-11" type="number" inputMode="numeric" min={3} max={8}
            value={ftText} onChange={(e) => onFtIn(e.target.value, inText)} />
        </label>
        <label className="block text-xs font-bold text-muted" htmlFor={idPrefix + '-in'}>in
          <input id={idPrefix + '-in'} className="input min-h-11" type="number" inputMode="numeric" min={0} max={11}
            value={inText} onChange={(e) => onFtIn(ftText, e.target.value)} />
        </label>
      </div>
    </fieldset>
  )
}
