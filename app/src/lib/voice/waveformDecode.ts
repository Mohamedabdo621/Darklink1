/**
 * موجة فويس حقيقية من فكّ الملف نفسه (react-native-audio-api)
 * بدل عينات الـ metering التقريبية. فكّ بمعدل 8000Hz بس عشان
 * الذاكرة، وسقف زمني صامت: أي فشل/بطء يرجع null والمستدعي
 * يستخدم موجة الـ metering زي قبل كده — الإرسال عمره ما يتعطل.
 */
export async function decodeWaveform(
  uri: string | null | undefined,
  buckets = 48,
): Promise<number[] | null> {
  if (!uri) return null;
  try {
    const { decodeAudioData } = await import('react-native-audio-api');
    const buffer = await Promise.race([
      decodeAudioData(uri, 8000),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('waveform-decode-timeout')), 1500),
      ),
    ]);
    if (!buffer.length || !buffer.numberOfChannels) return null;
    const data = buffer.getChannelData(0);
    const per = Math.max(1, Math.floor(data.length / buckets));
    const out: number[] = [];
    let peak = 0;
    for (let b = 0; b < buckets; b++) {
      const start = b * per;
      if (start >= data.length) break;
      const end = Math.min(data.length, start + per);
      let sum = 0;
      for (let i = start; i < end; i++) sum += data[i] * data[i];
      const rms = Math.sqrt(sum / Math.max(1, end - start));
      out.push(rms);
      if (rms > peak) peak = rms;
    }
    if (!out.length || peak <= 0) return null;
    return out.map((v) => Math.min(1, Math.max(0.05, v / peak)));
  } catch {
    return null;
  }
}
