/**
 * The signal at the end of a rest: two short tones made on the spot (no audio
 * file) and, where the device can, a vibration. It needs the page to be open and
 * the screen on; a web page cannot promise anything on a locked phone.
 */

let context: AudioContext | null = null

/**
 * Browsers only allow sound after a tap, and iPhones stop it again when the app
 * was in the background. Call this from taps, so it is ready when the rest ends.
 */
export function primeRestSound(): void {
  try {
    if (!context) {
      if (typeof AudioContext === 'undefined') return
      context = new AudioContext()
    }
    if (context.state !== 'running') context.resume().catch(() => {})
  } catch {
    // No sound on this device: the screen still shows that the rest is over.
  }
}

/** Give the sound device back when the training screen closes. */
export function releaseRestSound(): void {
  const closing = context
  context = null
  closing?.close().catch(() => {})
}

export function playRestCue({ muted }: { muted: boolean }): void {
  try {
    navigator.vibrate?.([200, 100, 200])
  } catch {
    // Not supported or not allowed.
  }
  // A context that is not running would play the tones later, when they are wrong.
  if (muted || context?.state !== 'running') return
  try {
    const now = context.currentTime
    for (const [start, frequency] of [
      [0, 880],
      [0.22, 1175],
    ] as const) {
      const tone = context.createOscillator()
      const volume = context.createGain()
      tone.frequency.value = frequency
      // Faded in and out: cutting a tone off makes it click.
      volume.gain.setValueAtTime(0.0001, now + start)
      volume.gain.exponentialRampToValueAtTime(0.4, now + start + 0.02)
      volume.gain.exponentialRampToValueAtTime(0.0001, now + start + 0.2)
      tone.connect(volume).connect(context.destination)
      tone.start(now + start)
      tone.stop(now + start + 0.21)
    }
  } catch {
    // As above: the screen shows it.
  }
}
