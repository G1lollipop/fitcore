'use client'

import { useState, type ComponentProps } from 'react'
import { Input } from '@/components/ui/input'

type NumberInputProps = Omit<ComponentProps<typeof Input>, 'value' | 'onChange' | 'type'> & {
  /** The current number; `''` means "left blank" (only with `allowEmpty`). */
  value: number | ''
  onValueChange: (value: number | '') => void
  /** Keep a cleared field blank instead of treating it as 0. */
  allowEmpty?: boolean
  /** Allow decimals (e.g. body weight); whole numbers otherwise. */
  decimals?: boolean
}

/**
 * A non-negative number field that lets the user type freely.
 *
 * Fields that rewrote their value on every keystroke (`Math.max(0, Number(v) || 0)`)
 * could not be cleared before typing a new number, and turned "-95" into 0
 * without a word. This one keeps what is typed, refuses the minus sign and
 * exponent keys, reports the parsed number upward, and tidies the text on blur.
 */
export function NumberInput({
  value,
  onValueChange,
  allowEmpty = false,
  decimals = false,
  onBlur,
  onKeyDown,
  ...props
}: NumberInputProps) {
  const [text, setText] = useState(String(value))
  // Follow outside changes (dialog re-opened, value reset) without fighting
  // the user's typing: only resync when the number itself differs.
  const [prevValue, setPrevValue] = useState(value)
  if (value !== prevValue) {
    setPrevValue(value)
    if (parse(text) !== value) setText(String(value))
  }

  function parse(raw: string): number | '' {
    if (raw.trim() === '') return allowEmpty ? '' : 0
    const n = Number(raw)
    if (!Number.isFinite(n)) return allowEmpty ? '' : 0
    const clamped = Math.max(0, n)
    return decimals ? clamped : Math.round(clamped)
  }

  return (
    <Input
      {...props}
      type="number"
      min={0}
      step={decimals ? 'any' : 1}
      inputMode={decimals ? 'decimal' : 'numeric'}
      value={text}
      onKeyDown={(e) => {
        if (e.key === '-' || e.key === 'e' || e.key === 'E' || e.key === '+') e.preventDefault()
        onKeyDown?.(e)
      }}
      onChange={(e) => {
        // Pasted or dictated text skips the key filter: drop a minus sign
        // there too, rather than turning "-95" into 0.
        const raw = e.target.value.replace(/^-+/, '')
        setText(raw)
        const next = parse(raw)
        setPrevValue(next)
        onValueChange(next)
      }}
      onBlur={(e) => {
        setText(String(parse(text)))
        onBlur?.(e)
      }}
    />
  )
}
