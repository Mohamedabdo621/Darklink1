import { useSyncExternalStore } from 'react';
import { createAudioPlayer, type AudioPlayer, type AudioStatus } from 'expo-audio';
import { resolveVoiceUri } from './voiceUri';

/** مشغّل صوتي واحد مشترك لكل التطبيق — فويس واحد بس في نفس الوقت
 *  أبدًا (حتى فويس مرة واحدة بيوقف المشترك وبيتوقف بيه).
 *  التشغيل التلقائي المتتابع للسلاسل المتصلة بس: الفويس اللي بعده
 *  مباشرة في الشات من غير أي رسالة بينهما — أي رسالة بينهما تقطع
 *  السلسلة. لو اللي بعده لسه بيتحمل، بنستناه يجهز ونشغّله أول ما
 *  يوصل؛ أي دوسة فويس تانية أثناء الانتظار بتلغيه فورًا. */

export interface VoicePlaybackSnapshot {
  /** id الرسالة اللي شغالة/متوقفة حاليًا — null لو مفيش حاجة */
  currentId: string | null;
  playing: boolean;
  currentTime: number;
  duration: number;
  /** id فويس مستنيينه يتحمّل عشان يشتغل (سلسلة أو دوسة يدوية) */
  pendingId: string | null;
}

const EMPTY_SNAPSHOT: VoicePlaybackSnapshot = {
  currentId: null,
  playing: false,
  currentTime: 0,
  duration: 0,
  pendingId: null,
};

let player: AudioPlayer | null = null;
/** آخر حالة معروفة — مرجع ثابت بين الإشعارات (لـ useSyncExternalStore) */
let snapshot: VoicePlaybackSnapshot = EMPTY_SNAPSHOT;
const listeners = new Set<() => void>();
/** سجل الـ URIs المحلولة (ملف كاش أو رابط موقّع) — بيتعبى من كل
 *  VoiceBubble لما الـ uri بتاعها يجهز، وبيفضل حتى لو الفقاعة
 *  اتشالت من الشاشة (عشان التشغيل التلقائي يلاقي اللي بعده). */
const uriRegistry = new Map<string, string>();
/** مصدر كل فويس (bucket + مسار) — الشات بيسجّل كل فويساته، فاللي
 *  بعده في السلسلة يقدر يتحمّل حتى لو فقاعته مش معروضة دلوقتي. */
const sourceRegistry = new Map<
  string,
  { bucket: 'voice-notes' | 'post-media'; mediaPath: string; encrypted: { accountId: string; clientId: string } | null }
>();
/** خريطة السلسلة: id الفويس → id اللي بعده مباشرة لو فويس متصل،
 *  أو null لو أي رسالة تانية بينهما (السلسلة مقطوعة). بتتحدّث مع
 *  كل تغيير في رسايل الشات، فالرسالة الجديدة اللي توصل أثناء
 *  التشغيل بتقطع/تكمل السلسلة حسب مكانها فعلًا. */
const chainNext = new Map<string, string | null>();
/** سرعة التشغيل المختارة لكل رسالة (1/1.5/2) — الافتراضي 1 */
const rateRegistry = new Map<string, number>();
/** حارس ضد معالجة نفس حدث الانتهاء مرتين (didJustFinish ممكن يتكرر) */
let finishedGuard = '';
/** مهلة انتظار فويس بيتحمل — بعدها الانتظار بيتلغي بدل تعليق أبدي */
let pendingTimer: ReturnType<typeof setTimeout> | null = null;
/** موقّف خارجي (فويس مرة واحدة بمشغّله الخاص) — أي تشغيل هنا
 *  بيوقّفه، وتشغيله هو بيوقّف المشترك: فويس واحد بس في نفس الوقت. */
let externalStopper: (() => void) | null = null;

function emit() {
  listeners.forEach((l) => l());
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

function getSnapshot(): VoicePlaybackSnapshot {
  return snapshot;
}

/** إلغاء انتظار فويس بيتحمل (أي دوسة أخرى بتلغيه) */
export function cancelPendingVoice() {
  if (pendingTimer) {
    clearTimeout(pendingTimer);
    pendingTimer = null;
  }
  if (snapshot.pendingId) {
    snapshot = { ...snapshot, pendingId: null };
    emit();
  }
}

/** إيقاف داخلي: مفيش رسالة نشطة — التقدم بيرجع صفر في الفقاعات */
function clearActive() {
  snapshot = { ...snapshot, currentId: null, playing: false, currentTime: 0 };
  emit();
}

/** إيقاف المشترك من بره (فويس مرة واحدة بدأ) — بيلغي الانتظار كمان */
export function stopSharedVoice() {
  cancelPendingVoice();
  if (player && snapshot.playing) player.pause();
  if (snapshot.currentId) clearActive();
}

/** تسجيل موقّف المشغّل الخارجي (مرة واحدة) — بيرجع دالة إلغاء التسجيل */
export function registerExternalVoiceStopper(stop: () => void): () => void {
  externalStopper = stop;
  return () => {
    if (externalStopper === stop) externalStopper = null;
  };
}

function onStatus(status: AudioStatus) {
  const next: VoicePlaybackSnapshot = {
    currentId: snapshot.currentId,
    playing: status.playing,
    currentTime: status.currentTime,
    duration: status.duration,
    pendingId: snapshot.pendingId,
  };
  if (
    next.playing !== snapshot.playing ||
    next.currentTime !== snapshot.currentTime ||
    next.duration !== snapshot.duration
  ) {
    snapshot = next;
    emit();
  }
  if (status.didJustFinish && snapshot.currentId) {
    const key = `${snapshot.currentId}:${Math.round(status.duration * 10)}`;
    if (finishedGuard !== key) {
      finishedGuard = key;
      advance();
    }
  }
}

function getPlayer(): AudioPlayer {
  if (!player) {
    player = createAudioPlayer(null, { updateInterval: 100 });
    player.addListener('playbackStatusUpdate', onStatus);
  }
  return player;
}

function startPlayback(id: string, uri: string) {
  if (pendingTimer) {
    clearTimeout(pendingTimer);
    pendingTimer = null;
  }
  externalStopper?.();
  const p = getPlayer();
  finishedGuard = '';
  p.replace({ uri });
  p.setPlaybackRate(rateRegistry.get(id) ?? 1, 'high');
  snapshot = { ...snapshot, currentId: id, currentTime: 0, pendingId: null };
  emit();
  p.play();
}

/** استنى فويس لسه بيتحمل: أول ما الـ uri يجهز (من فقاعته أو من
 *  تجهيزنا إحنا من مصدره المسجل) بيشتغل فورًا. الانتظار بيتلغي
 *  بأي دوسة فويس أخرى أو بعد مهلة، ولو التحميل فشل بيتلغي. */
function waitForVoice(id: string) {
  if (pendingTimer) clearTimeout(pendingTimer);
  snapshot = {
    ...snapshot,
    currentId: null,
    playing: false,
    currentTime: 0,
    pendingId: id,
  };
  emit();
  pendingTimer = setTimeout(() => {
    pendingTimer = null;
    if (snapshot.pendingId === id) cancelPendingVoice();
  }, 30_000);
  const source = sourceRegistry.get(id);
  if (source) {
    resolveVoiceUri(source.bucket, source.mediaPath, source.encrypted).then((uri) => {
      if (snapshot.pendingId !== id) return; // اتلغى الانتظار خلاص
      if (uri) {
        uriRegistry.set(id, uri);
        startPlayback(id, uri);
      } else {
        cancelPendingVoice();
      }
    });
  }
}

/** بعد انتهاء رسالة: شغّل اللي بعدها بس لو سلسلة متصلة (فويس
 *  مباشرة بعدها من غير أي رسالة بينهما) — غير كده وقّف. اللي بعده
 *  لسه بيتحمل؟ بنستناه بدل ما نقف. */
function advance() {
  const current = snapshot.currentId;
  if (!current) return;
  const nextId = chainNext.get(current) ?? null;
  if (!nextId) {
    clearActive();
    return;
  }
  const uri = uriRegistry.get(nextId);
  if (uri) {
    startPlayback(nextId, uri);
  } else {
    waitForVoice(nextId);
  }
}

/** سجّل الـ uri المحلول لرسالة صوتية (بيتنادى من VoiceBubble) —
 *  لو ده الفويس اللي مستنيينه، بيشتغل فورًا. */
export function registerVoiceUri(messageId: string, uri: string) {
  uriRegistry.set(messageId, uri);
  if (snapshot.pendingId === messageId) startPlayback(messageId, uri);
}

/** سجّل مصدر فويس عشان يقدر يتحمّل عند الحاجة حتى لو فقاعته مش
 *  معروضة (الشات بيسجّل كل فويساته، والفقاعة بتسجّل نفسها). */
export function registerVoiceSource(
  messageId: string,
  bucket: 'voice-notes' | 'post-media',
  mediaPath: string | null,
  encrypted?: { accountId: string; clientId: string } | null,
) {
  if (mediaPath)
    sourceRegistry.set(messageId, { bucket, mediaPath, encrypted: encrypted ?? null });
}

/** تحديث خريطة السلاسل المتصلة لشات (id → اللي بعده مباشرة أو null) */
export function registerVoiceChain(nextById: Map<string, string | null>) {
  for (const [id, next] of nextById) chainNext.set(id, next);
}

/** سجّل سرعة التشغيل المختارة لرسالة — وطبّقها فورًا لو هي اللي شغالة */
export function setVoiceRate(messageId: string, rate: number) {
  rateRegistry.set(messageId, rate);
  if (player && snapshot.currentId === messageId) {
    player.setPlaybackRate(rate, 'high');
  }
}

/** تشغيل/إيقاف رسالة صوتية: دوسة على اللي شغالة بتوقفها، ودوسة على
 *  رسالة تانية بتوقف الحالية وتشغّل الجديدة — اتنين مبيشتغلوش مع
 *  بعض. دوسة على فويس لسه بيتحمل (uri=null) بتخليه يشتغل أول ما
 *  يجهز، وأي دوسة أخرى أثناء الانتظار بتلغيه (بما فيها دوسة تانية
 *  على نفس الفويس المنتظَر). */
export function toggleVoice(
  messageId: string,
  uri: string | null,
  opts?: { rate?: number; nextId?: string | null },
) {
  const p = getPlayer();
  if (opts?.rate !== undefined) rateRegistry.set(messageId, opts.rate);
  if (opts && 'nextId' in opts) chainNext.set(messageId, opts.nextId ?? null);
  // أي دوسة أثناء انتظار فويس بيتحمل بتلغي الانتظار أولًا
  if (snapshot.pendingId) {
    const wasPending = snapshot.pendingId;
    cancelPendingVoice();
    if (wasPending === messageId && !uri) return; // دوسة تانية عليه = إلغاء
  }
  if (!uri) {
    // لسه بيتحمل: وقّف اللي شغال واستناه يجهز فيشتغل لوحده
    if (player && snapshot.playing) p.pause();
    externalStopper?.();
    waitForVoice(messageId);
    return;
  }
  uriRegistry.set(messageId, uri);
  if (snapshot.currentId === messageId) {
    if (snapshot.playing) {
      p.pause();
    } else {
      externalStopper?.();
      if (snapshot.duration > 0 && snapshot.currentTime >= snapshot.duration - 0.2) {
        p.seekTo(0).catch(() => {});
      }
      p.setPlaybackRate(rateRegistry.get(messageId) ?? 1, 'high');
      p.play();
    }
    return;
  }
  startPlayback(messageId, uri);
}

/** سحب الموجة لنقطة معينة: لو الفويس شغال/موقوف بيتنقل فورًا،
 *  ولو مش نشط بيبدأ تشغيله من النقطة دي. صامت تمامًا عند أي فشل. */
export function seekVoice(
  messageId: string,
  ratio: number,
  uri: string | null,
  opts?: { rate?: number; nextId?: string | null; durationSec?: number | null },
) {
  const r = Math.min(1, Math.max(0, ratio));
  if (opts?.rate !== undefined) rateRegistry.set(messageId, opts.rate);
  if (opts && 'nextId' in opts) chainNext.set(messageId, opts.nextId ?? null);
  const p = getPlayer();
  if (snapshot.currentId === messageId && snapshot.duration > 0) {
    p.seekTo(r * snapshot.duration).catch(() => {});
    if (!snapshot.playing) p.play();
    return;
  }
  if (!uri) return;
  uriRegistry.set(messageId, uri);
  startPlayback(messageId, uri);
  const dur = opts?.durationSec ?? 0;
  if (dur > 0) {
    setTimeout(() => {
      if (snapshot.currentId === messageId) {
        p.seekTo(r * (snapshot.duration || dur)).catch(() => {});
      }
    }, 350);
  }
}

/** حالة التشغيل لرسالة واحدة — للعرض بس: التقدم بيظهر لما الفقاعة
 *  دي هي النشطة، غير كده صفر والوقت هو المدة الكاملة. pending =
 *  مستنيين الفويس ده يتحمّل عشان يشتغل. */
export function useVoicePlayback(messageId: string) {
  const snap = useSyncExternalStore(subscribe, getSnapshot);
  const isActive = snap.currentId === messageId;
  return {
    isActive,
    playing: isActive && snap.playing,
    currentTime: isActive ? snap.currentTime : 0,
    duration: isActive ? snap.duration : 0,
    pending: snap.pendingId === messageId,
  };
}
