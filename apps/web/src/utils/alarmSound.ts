const CHIME_EVERY_MS = 4000;

/** A soft two-note chime, repeated until the returned function is called. Blocked audio is silent. */
export function startChime(): () => void {
  let context: AudioContext | null = null;
  try {
    context = new AudioContext();
    void context.resume().catch(() => undefined);
  } catch {
    return () => undefined;
  }
  const audio = context;
  const note = (frequency: number, at: number): void => {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.value = frequency;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(0.06, at + 0.05);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.9);
    osc.connect(gain).connect(audio.destination);
    osc.start(at);
    osc.stop(at + 1);
  };
  const chime = (): void => {
    try {
      note(660, audio.currentTime);
      note(880, audio.currentTime + 0.35);
    } catch {
      // Audio the browser will not play stays quiet.
    }
  };
  chime();
  const timer = setInterval(chime, CHIME_EVERY_MS);
  return () => {
    clearInterval(timer);
    void audio.close().catch(() => undefined);
  };
}
