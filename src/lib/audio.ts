/**
 * Downsample Float32 mono audio from `inRate` to `outRate` Hz and convert to
 * 16-bit signed PCM — the format the AssemblyAI streaming WebSocket expects
 * (`encoding=pcm_s16le`, `sample_rate=16000`).
 */
export function downsampleToInt16(
  input: Float32Array,
  inRate: number,
  outRate: number,
): Int16Array {
  const toInt16 = (value: number) => {
    const clamped = Math.max(-1, Math.min(1, value));
    return clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  };
  if (outRate >= inRate) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) out[i] = toInt16(input[i]);
    return out;
  }
  const ratio = inRate / outRate;
  const outLength = Math.floor(input.length / ratio);
  const out = new Int16Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    out[i] = toInt16(sum / (end - start));
  }
  return out;
}
