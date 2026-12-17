/**
 * قص MP4/MOV بنسخ العينات (stream-copy) بـ TypeScript خالص —
 * بلا أي مفكك/مرمّز عتادي أو برمجي.
 *
 * ده البديل المستقل الأخير في processVideo: لو محرك Media3 وقع
 * (مثلاً مفكك HEVC العتادي رجّع NO_MEMORY على جهاز Alex) والقص
 * الاحتياطي وقع معاه لأنه من نفس المكتبة وبيعيد الترميز، القص هنا
 * بيشتغل على بنية الملف بس: بيختار عينات النافذة المطلوبة (من
 * أقرب إطار مفتاحي قبل البداية، مع edit list بيبدأ العرض من
 * البداية المطلوبة بالظبط) وبيعبد بناء جداول العينات ومواضعها.
 * الناتج بنفس الجودة والترميز الأصليين — وعشان كده ممنوع
 * استخدامه إلا لو المصدر H.264 أصلًا (avc1/avc3، بيتحقق منه
 * processVideo قبل النداء): HEVC يفضل HEVC هنا، ونشره كان سبب
 * فيديو أسود 0:00 عند Alex. الـ moov بيتبني من الصفر
 * (mvhd + traks بس) فميتاداتا الموقع/الجهاز (udta/meta/©xyz)
 * ما بتتنقلش للناتج أبدًا.
 *
 * النطاق: MP4/MOV غير مجزأ (بلا moof) بمسارات stbl عادية — وهو
 * شكل فيديوهات المعرض وإنستجرام. أي شكل تاني بيرمي خطأ واضح
 * والمتصل بيكمل لبديله اللي بعده.
 */

interface Box {
  type: string;
  start: number; // بداية الهيدر
  headerSize: number;
  size: number; // الحجم الكلي بالهيدر
  end: number;
}

interface Sample {
  offset: number;
  size: number;
  dts: number; // بوحدات timescale المسار
  cts: number;
  delta: number;
  cttsOffset: number;
  sync: boolean;
}

interface Track {
  handler: string;
  timescale: number;
  tkhd: Box;
  mdhd: Box;
  hdlr: Box;
  minfHead: Box[]; // vmhd/smhd/nmhd + dinf زي ما هي
  stsd: Box;
  cttsVersion: number | null;
  hadStss: boolean;
  samples: Sample[];
  selected: Sample[];
}

function u32(b: Uint8Array, o: number): number {
  return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
}
function i32(b: Uint8Array, o: number): number {
  return (b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3];
}
function typeAt(b: Uint8Array, o: number): string {
  return String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
}

function parseBoxes(b: Uint8Array, start: number, end: number): Box[] {
  const boxes: Box[] = [];
  let o = start;
  while (o + 8 <= end) {
    let size = u32(b, o);
    const type = typeAt(b, o + 4);
    let headerSize = 8;
    if (size === 1) {
      if (o + 16 > end) break;
      size = u32(b, o + 8) * 0x100000000 + u32(b, o + 12);
      headerSize = 16;
    } else if (size === 0) {
      size = end - o;
    }
    if (size < headerSize || o + size > end) {
      throw new Error(`mp4_bad_box_${type}`);
    }
    boxes.push({ type, start: o, headerSize, size, end: o + size });
    o += size;
  }
  return boxes;
}

function children(b: Uint8Array, box: Box): Box[] {
  return parseBoxes(b, box.start + box.headerSize, box.end);
}
function find(boxes: Box[], type: string): Box | undefined {
  return boxes.find((x) => x.type === type);
}
function raw(b: Uint8Array, box: Box): Uint8Array {
  return b.subarray(box.start, box.end);
}

/** timescale + موضع/حجم حقل المدة في mvhd/tkhd/mdhd حسب النسخة. */
function headerTimescale(b: Uint8Array, box: Box): number {
  const c = box.start + box.headerSize;
  const version = b[c];
  // mvhd/mdhd: vf(4) + إنشاء/تعديل(8 أو 16) ثم timescale
  return u32(b, c + 4 + (version === 1 ? 16 : 8));
}

function patchDuration(
  b: Uint8Array,
  box: Box,
  duration: number,
  kind: 'mvhd' | 'mdhd' | 'tkhd',
): Uint8Array {
  const out = new Uint8Array(raw(b, box));
  const c = box.headerSize;
  const version = out[c];
  let off: number;
  if (kind === 'tkhd') {
    // vf(4) + إنشاء/تعديل + trackId(4) + محجوز(4) ثم المدة
    off = c + 4 + (version === 1 ? 16 : 8) + 8;
  } else {
    // vf(4) + إنشاء/تعديل + timescale(4) ثم المدة
    off = c + 4 + (version === 1 ? 16 : 8) + 4;
  }
  if (version === 1) {
    writeU32(out, off, Math.floor(duration / 0x100000000));
    writeU32(out, off + 4, duration >>> 0);
  } else {
    writeU32(out, off, Math.min(duration, 0xffffffff));
  }
  return out;
}

function writeU32(b: Uint8Array, o: number, v: number): void {
  b[o] = (v >>> 24) & 0xff;
  b[o + 1] = (v >>> 16) & 0xff;
  b[o + 2] = (v >>> 8) & 0xff;
  b[o + 3] = v & 0xff;
}

function concat(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function makeBox(type: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + payload.length);
  writeU32(out, 0, out.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(payload, 8);
  return out;
}

function fullBox(type: string, version: number, payload: Uint8Array): Uint8Array {
  const body = new Uint8Array(4 + payload.length);
  body[0] = version;
  body.set(payload, 4);
  return makeBox(type, body);
}

function u32s(values: number[]): Uint8Array {
  const out = new Uint8Array(values.length * 4);
  values.forEach((v, i) => writeU32(out, i * 4, v >>> 0));
  return out;
}

/** جدول (count, value) مضغوط التكرار زي stts/ctts. */
function rleBox(type: string, version: number, values: number[]): Uint8Array {
  const entries: number[] = [];
  for (const v of values) {
    if (entries.length >= 2 && entries[entries.length - 1] === v) {
      entries[entries.length - 2] += 1;
    } else {
      entries.push(1, v);
    }
  }
  return fullBox(
    type,
    version,
    concat([u32s([entries.length / 2]), u32s(entries)]),
  );
}

function parseTrack(b: Uint8Array, trak: Box): Track {
  const trakChildren = children(b, trak);
  const tkhd = find(trakChildren, 'tkhd');
  const mdia = find(trakChildren, 'mdia');
  if (!tkhd || !mdia) throw new Error('mp4_track_missing_parts');
  const mdiaChildren = children(b, mdia);
  const mdhd = find(mdiaChildren, 'mdhd');
  const hdlr = find(mdiaChildren, 'hdlr');
  const minf = find(mdiaChildren, 'minf');
  if (!mdhd || !hdlr || !minf) throw new Error('mp4_track_missing_parts');
  const handler = typeAt(b, hdlr.start + hdlr.headerSize + 8);
  const timescale = headerTimescale(b, mdhd);
  if (!timescale) throw new Error('mp4_bad_timescale');

  const minfChildren = children(b, minf);
  const stbl = find(minfChildren, 'stbl');
  if (!stbl) throw new Error('mp4_track_missing_stbl');
  const minfHead = minfChildren.filter((x) =>
    ['vmhd', 'smhd', 'nmhd', 'dinf'].includes(x.type),
  );
  const stblChildren = children(b, stbl);
  const stsd = find(stblChildren, 'stsd');
  const stts = find(stblChildren, 'stts');
  const stsc = find(stblChildren, 'stsc');
  const stsz = find(stblChildren, 'stsz');
  const stco = find(stblChildren, 'stco') ?? find(stblChildren, 'co64');
  if (!stsd || !stts || !stsc || !stsz || !stco) {
    throw new Error('mp4_track_missing_tables');
  }

  // أحجام العينات
  const stszC = stsz.start + stsz.headerSize;
  const fixedSize = u32(b, stszC + 4);
  const count = u32(b, stszC + 8);
  if (count <= 0 || count > 2_000_000) throw new Error('mp4_bad_sample_count');
  const sizes: number[] = new Array(count);
  for (let i = 0; i < count; i++) {
    sizes[i] = fixedSize || u32(b, stszC + 12 + i * 4);
  }

  // مدد العينات (dts تراكمي)
  const deltas: number[] = new Array(count).fill(0);
  {
    const c = stts.start + stts.headerSize;
    const entries = u32(b, c + 4);
    let idx = 0;
    for (let e = 0; e < entries && idx < count; e++) {
      const n = u32(b, c + 8 + e * 8);
      const d = u32(b, c + 12 + e * 8);
      for (let k = 0; k < n && idx < count; k++) deltas[idx++] = d;
    }
    if (idx < count) throw new Error('mp4_bad_stts');
  }

  // إزاحات العرض (B-frames)
  const cttsBox = find(stblChildren, 'ctts');
  const cttsOffsets: number[] = new Array(count).fill(0);
  let cttsVersion: number | null = null;
  if (cttsBox) {
    const c = cttsBox.start + cttsBox.headerSize;
    cttsVersion = b[c];
    const entries = u32(b, c + 4);
    let idx = 0;
    for (let e = 0; e < entries && idx < count; e++) {
      const n = u32(b, c + 8 + e * 8);
      const off = cttsVersion === 1 ? i32(b, c + 12 + e * 8) : u32(b, c + 12 + e * 8);
      for (let k = 0; k < n && idx < count; k++) cttsOffsets[idx++] = off;
    }
  }

  // الإطارات المفتاحية
  const stssBox = find(stblChildren, 'stss');
  const syncSet = new Set<number>();
  if (stssBox) {
    const c = stssBox.start + stssBox.headerSize;
    const entries = u32(b, c + 4);
    for (let e = 0; e < entries; e++) syncSet.add(u32(b, c + 8 + e * 4) - 1);
  }

  // مواضع العينات من الـ chunks
  const chunkOffsets: number[] = [];
  {
    const c = stco.start + stco.headerSize;
    const entries = u32(b, c + 4);
    const wide = stco.type === 'co64';
    for (let e = 0; e < entries; e++) {
      chunkOffsets.push(
        wide
          ? u32(b, c + 8 + e * 8) * 0x100000000 + u32(b, c + 12 + e * 8)
          : u32(b, c + 8 + e * 4),
      );
    }
  }
  const stscEntries: { firstChunk: number; perChunk: number }[] = [];
  {
    const c = stsc.start + stsc.headerSize;
    const entries = u32(b, c + 4);
    for (let e = 0; e < entries; e++) {
      stscEntries.push({
        firstChunk: u32(b, c + 8 + e * 12),
        perChunk: u32(b, c + 12 + e * 12),
      });
    }
  }
  const offsets: number[] = new Array(count).fill(-1);
  let sampleIdx = 0;
  for (let chunk = 1; chunk <= chunkOffsets.length && sampleIdx < count; chunk++) {
    let perChunk = 0;
    for (const e of stscEntries) {
      if (e.firstChunk <= chunk) perChunk = e.perChunk;
    }
    let pos = chunkOffsets[chunk - 1];
    for (let k = 0; k < perChunk && sampleIdx < count; k++) {
      offsets[sampleIdx] = pos;
      pos += sizes[sampleIdx];
      sampleIdx += 1;
    }
  }
  if (sampleIdx < count) throw new Error('mp4_bad_chunk_map');

  const samples: Sample[] = new Array(count);
  let dts = 0;
  for (let i = 0; i < count; i++) {
    if (offsets[i] < 0 || offsets[i] + sizes[i] > b.length) {
      throw new Error('mp4_sample_out_of_range');
    }
    samples[i] = {
      offset: offsets[i],
      size: sizes[i],
      dts,
      cts: dts + cttsOffsets[i],
      delta: deltas[i],
      cttsOffset: cttsOffsets[i],
      sync: !stssBox || syncSet.has(i),
    };
    dts += deltas[i];
  }

  return {
    handler,
    timescale,
    tkhd,
    mdhd,
    hdlr,
    minfHead,
    stsd,
    cttsVersion,
    hadStss: !!stssBox,
    samples,
    selected: [],
  };
}

interface OutChunk {
  track: Track;
  samples: Sample[];
  offset: number;
  firstCtsSec: number;
}

/**
 * يقص [startSec, endSec] من MP4/MOV بنسخ العينات ويرجع بايتات
 * ملف جديد moov قبل mdat (faststart). بيرمي Error لو الشكل مش
 * مدعوم — المتصل يقرر البديل اللي بعده.
 */
export function trimMp4Bytes(
  input: Uint8Array,
  startSec: number,
  endSec: number,
): Uint8Array {
  if (input.length < 16 || endSec <= startSec) throw new Error('mp4_bad_input');
  const top = parseBoxes(input, 0, input.length);
  const ftyp = find(top, 'ftyp');
  const moov = find(top, 'moov');
  if (!ftyp || !moov) throw new Error('mp4_missing_ftyp_moov');
  if (find(top, 'moof')) throw new Error('mp4_fragmented_unsupported');
  const moovChildren = children(input, moov);
  const mvhd = find(moovChildren, 'mvhd');
  if (!mvhd) throw new Error('mp4_missing_mvhd');
  const movieTimescale = headerTimescale(input, mvhd) || 1000;
  const segmentDuration = Math.round((endSec - startSec) * movieTimescale);

  const tracks = moovChildren
    .filter((x) => x.type === 'trak')
    .map((t) => parseTrack(input, t));
  const video = tracks.find((t) => t.handler === 'vide');
  if (!video) throw new Error('mp4_no_video_track');

  // اختيار العينات لكل مسار
  for (const track of tracks) {
    const ts = track.timescale;
    if (track === video) {
      let startIdx = 0;
      for (let i = 0; i < track.samples.length; i++) {
        const s = track.samples[i];
        if (s.sync && s.cts / ts <= startSec + 0.001) startIdx = i;
      }
      let endIdx = startIdx;
      for (let i = startIdx; i < track.samples.length; i++) {
        if (track.samples[i].cts / ts < endSec - 0.001) endIdx = i;
      }
      track.selected = track.samples.slice(startIdx, endIdx + 1);
    } else {
      track.selected = track.samples.filter(
        (s) => s.cts / ts >= startSec - 0.05 && s.cts / ts < endSec - 0.001,
      );
    }
  }
  const kept = tracks.filter((t) => t.selected.length > 0);
  if (!kept.includes(video)) throw new Error('mp4_empty_selection');

  // تقسيم المختار لـ chunks حوالي ثانية، وترتيبها زمنياً للتشغيل السلس
  const chunks: OutChunk[] = [];
  const chunksByTrack = new Map<Track, OutChunk[]>();
  for (const track of kept) {
    const list: OutChunk[] = [];
    let current: Sample[] = [];
    let currentDur = 0;
    for (const s of track.selected) {
      current.push(s);
      currentDur += s.delta;
      if (currentDur >= track.timescale || current.length >= 120) {
        list.push({
          track,
          samples: current,
          offset: 0,
          firstCtsSec: current[0].cts / track.timescale,
        });
        current = [];
        currentDur = 0;
      }
    }
    if (current.length) {
      list.push({
        track,
        samples: current,
        offset: 0,
        firstCtsSec: current[0].cts / track.timescale,
      });
    }
    chunksByTrack.set(track, list);
    chunks.push(...list);
  }
  chunks.sort((a, b) => a.firstCtsSec - b.firstCtsSec);

  const buildMoov = (): Uint8Array => {
    const trakBoxes = kept.map((track) => {
      const first = track.selected[0];
      const last = track.selected[track.selected.length - 1];
      const mediaDuration = last.dts + last.delta - first.dts;
      // بداية العرض المطلوبة على خط زمن المسار الجديد
      const mediaTime = Math.max(
        0,
        Math.round(startSec * track.timescale) - first.dts,
      );
      const elst =
        mediaTime <= 0x7fffffff && segmentDuration <= 0xffffffff
          ? fullBox(
              'elst',
              0,
              concat([u32s([1, segmentDuration, mediaTime, 0x00010000])]),
            )
          : fullBox(
              'elst',
              1,
              concat([
                u32s([
                  1,
                  Math.floor(segmentDuration / 0x100000000),
                  segmentDuration >>> 0,
                  Math.floor(mediaTime / 0x100000000),
                  mediaTime >>> 0,
                  0x00010000,
                ]),
              ]),
            );
      const trackChunks = chunksByTrack.get(track) ?? [];
      // stsc: تجميع الـ chunks المتتالية بنفس عدد العينات
      const stscEntries: number[] = [];
      trackChunks.forEach((chunk, i) => {
        const prev = stscEntries[stscEntries.length - 2];
        if (i === 0 || prev !== chunk.samples.length) {
          stscEntries.push(i + 1, chunk.samples.length, 1);
        }
      });
      const stblParts: Uint8Array[] = [
        raw(input, track.stsd),
        rleBox('stts', 0, track.selected.map((s) => s.delta)),
      ];
      if (track.cttsVersion !== null) {
        stblParts.push(
          rleBox('ctts', track.cttsVersion, track.selected.map((s) => s.cttsOffset)),
        );
      }
      if (track.hadStss) {
        const syncIdx = track.selected
          .map((s, i) => (s.sync ? i + 1 : 0))
          .filter((i) => i > 0);
        if (syncIdx.length && syncIdx.length < track.selected.length) {
          stblParts.push(fullBox('stss', 0, u32s([syncIdx.length, ...syncIdx])));
        }
      }
      stblParts.push(
        fullBox('stsc', 0, concat([u32s([stscEntries.length / 3]), u32s(stscEntries)])),
        fullBox(
          'stsz',
          0,
          concat([
            u32s([0, track.selected.length]),
            u32s(track.selected.map((s) => s.size)),
          ]),
        ),
        fullBox(
          'stco',
          0,
          concat([u32s([trackChunks.length]), u32s(trackChunks.map((c) => c.offset))]),
        ),
      );
      const minf = makeBox(
        'minf',
        concat([
          ...track.minfHead.map((x) => raw(input, x)),
          makeBox('stbl', concat(stblParts)),
        ]),
      );
      const mdia = makeBox(
        'mdia',
        concat([
          patchDuration(input, track.mdhd, mediaDuration, 'mdhd'),
          raw(input, track.hdlr),
          minf,
        ]),
      );
      return makeBox(
        'trak',
        concat([
          patchDuration(input, track.tkhd, segmentDuration, 'tkhd'),
          makeBox('edts', elst),
          mdia,
        ]),
      );
    });
    return makeBox(
      'moov',
      concat([patchDuration(input, mvhd, segmentDuration, 'mvhd'), ...trakBoxes]),
    );
  };

  // مرورين: الأول لقياس حجم moov، والتاني بالمواضع الحقيقية
  const ftypBytes = raw(input, ftyp);
  const moovSize = buildMoov().length;
  const mdatHeaderSize = 8;
  let pos = ftypBytes.length + moovSize + mdatHeaderSize;
  for (const chunk of chunks) {
    chunk.offset = pos;
    for (const s of chunk.samples) pos += s.size;
  }
  const moovBytes = buildMoov();
  const mdatSize = pos - (ftypBytes.length + moovBytes.length);
  const mdatHeader = new Uint8Array(mdatHeaderSize);
  writeU32(mdatHeader, 0, mdatSize);
  mdatHeader.set([0x6d, 0x64, 0x61, 0x74], 4); // mdat

  const parts: Uint8Array[] = [ftypBytes, moovBytes, mdatHeader];
  for (const chunk of chunks) {
    for (const s of chunk.samples) {
      parts.push(input.subarray(s.offset, s.offset + s.size));
    }
  }
  return concat(parts);
}

/**
 * كودك مسار الفيديو من بايتات صندوق moov لوحده (من غير قراءة
 * الملف كله): بيمشي trak → mdia → (hdlr=vide) → minf → stbl →
 * stsd ويرجع نوع أول sample entry زي 'avc1' أو 'hvc1'/'hev1'.
 * null لو البنية مش مفهومة — المتصل يعاملها كغير مؤكدة ويرفض
 * النشر بدل ما ينشر كودك ما يعرفوش بصمت.
 */
export function mp4VideoCodecFromMoov(moov: Uint8Array): string | null {
  try {
    if (moov.length < 8 || typeAt(moov, 4) !== 'moov') return null;
    const top = parseBoxes(moov, 0, moov.length);
    const moovBox = find(top, 'moov');
    if (!moovBox) return null;
    for (const trak of children(moov, moovBox).filter((x) => x.type === 'trak')) {
      const mdia = find(children(moov, trak), 'mdia');
      if (!mdia) continue;
      const mdiaChildren = children(moov, mdia);
      const hdlr = find(mdiaChildren, 'hdlr');
      if (!hdlr || typeAt(moov, hdlr.start + hdlr.headerSize + 8) !== 'vide') {
        continue;
      }
      const minf = find(mdiaChildren, 'minf');
      const stbl = minf ? find(children(moov, minf), 'stbl') : undefined;
      const stsd = stbl ? find(children(moov, stbl), 'stsd') : undefined;
      if (!stsd) return null;
      // stsd: version/flags(4) + entry_count(4) ثم أول entry: size(4)+type(4)
      const entryCountAt = stsd.start + stsd.headerSize + 4;
      if (entryCountAt + 12 > stsd.end || u32(moov, entryCountAt) < 1) return null;
      return typeAt(moov, entryCountAt + 8);
    }
    return null;
  } catch {
    return null;
  }
}

/** H.264 بس هو المسموح نشره — avc3 نفس الكودك بتغليف مختلف. */
export function isH264Codec(codec: string | null): boolean {
  return codec === 'avc1' || codec === 'avc3';
}
