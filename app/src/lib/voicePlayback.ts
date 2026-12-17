import { useSyncExternalStore } from 'react';
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer, type AudioStatus } from 'expo-audio';

/** مشغّل صوتي واحد مشترك لكل التطبيق — مفيش رسالتين صوتيتين يشتغلوا
 *  مع بعض أبدًا، والتشغيل التلقائي المتتابع (زي واتساب) بيشتغل من هنا.
 *  كل VoiceBubble بتسجّل الـ uri المحلول بتاعها هنا (سجل messageId -> uri)
 *  وبتقرأ الحالة من هنا — مفيش useAudioPlayer لكل فقاعة. */

export interface VoicePlaybackSnapshot {
  /** id الرسالة اللي شغالة/متوقفة حاليًا — null لو مفيش حاجة */
  currentId: string | null;
  playing: boolean;
  currentTime: number;
  duration: number;
  error: string | null;
}

const EMPTY_SNAPSHOT: VoicePlaybackSnapshot = {
  currentId: null,
  playing: false,
  currentTime: 0,
  duration: 0,
  error: null,
};

let player: AudioPlayer | null = null;
/** آخر حالة معروفة — مرجع ثابت بين الإشعارات (لـ useSyncExternalStore) */
let snapshot: VoicePlaybackSnapshot = EMPTY_SNAPSHOT;
const listeners = new Set<() => void>();
/** سجل الـ URIs المحلولة (ملف كاش أو رابط موقّع) — بيتعبى من كل
 *  VoiceBubble لما الـ uri بتاعها يجهز، وبيفضل حتى لو الفقاعة
 *  اتشالت من الشاشة (عشان التشغيل التلقائي يلاقي اللي بعده). */
const uriRegistry = new Map<string, string>();
/** سرعة التشغيل المختارة لكل رسالة (1/1.5/2) — الافتراضي 1 */
const rateRegistry = new Map<string, number>();
/** ترتيب الرسايل الصوتية في الشات الحالي (من الأقدم للأحدث) — بيتضبط
 *  لما المستخدم يدوس تشغيل على رسالة في شات؛ بوستات المجتمع ملهاش قايمة */
let queue: string[] = [];
/** حارس ضد معالجة نفس حدث الانتهاء مرتين (didJustFinish ممكن يتكرر) */
let finishedGuard = '';
/** فويس متتالي مستني الـ uri بتاعه يجهز عشان يكمل تلقائيًا */
let pendingNextId: string | null = null;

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

/** إيقاف داخلي: مفيش رسالة نشطة — التقدم بيرجع صفر في الفقاعات */
function clearActive() {
  snapshot = { ...snapshot, currentId: null, playing: false, currentTime: 0 };
  emit();
}

function onStatus(status: AudioStatus) {
  const next: VoicePlaybackSnapshot = {
    currentId: snapshot.currentId,
    playing: status.playing,
    currentTime: status.currentTime,
    duration: status.duration,
    error: status.error,
  };
  if (
    next.playing !== snapshot.playing ||
    next.currentTime !== snapshot.currentTime ||
    next.duration !== snapshot.duration ||
    next.error !== snapshot.error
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
  const p = getPlayer();
  // الشات بيجهّز المسجّل بوضع التسجيل؛ قبل التشغيل نرجع لوضع تشغيل
  // صريح عشان الصوت يطلع من السماعة الرئيسية مش وضع مكالمة/تسجيل.
  setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false }).catch(() => {});
  finishedGuard = '';
  p.replace({ uri });
  p.setPlaybackRate(rateRegistry.get(id) ?? 1, 'high');
  snapshot = { ...snapshot, currentId: id, currentTime: 0, error: null };
  emit();
  p.play();
}

/** بعد انتهاء رسالة: شغّل اللي بعدها في نفس الشات — لو مفيش، وقّف */
function advance() {
  const current = snapshot.currentId;
  if (!current) return;
  const idx = queue.indexOf(current);
  const nextId = idx >= 0 ? queue[idx + 1] : undefined;
  if (!nextId) {
    clearActive();
    return;
  }
  const uri = uriRegistry.get(nextId);
  if (!uri) {
    // اللي بعده لسه بيجهز (تنزيل/فك تشفير) — استناه: أول ما فقاعته
    // تسجّل الـ uri يشتغل تلقائيًا. أي دوسة تشغيل تانية بتلغي الانتظار
    pendingNextId = nextId;
    clearActive();
    return;
  }
  startPlayback(nextId, uri);
}

/** سجّل الـ uri المحلول لرسالة صوتية (بيتنادى من VoiceBubble) */
export function registerVoiceUri(messageId: string, uri: string) {
  uriRegistry.set(messageId, uri);
  if (pendingNextId === messageId) {
    pendingNextId = null;
    startPlayback(messageId, uri);
  }
}

/** سجّل سرعة التشغيل المختارة لرسالة — وطبّقها فورًا لو هي اللي شغالة */
export function setVoiceRate(messageId: string, rate: number) {
  rateRegistry.set(messageId, rate);
  if (player && snapshot.currentId === messageId) {
    player.setPlaybackRate(rate, 'high');
  }
}

/** تشغيل/إيقاف رسالة صوتية: دوسة على اللي شغالة بتوقفها، ودوسة على
 *  رسالة تانية بتوقف الحالية وتشغّل الجديدة — اتنين مبيشتغلوش مع بعض */
export function toggleVoice(
  messageId: string,
  uri: string,
  opts?: { rate?: number; queue?: string[] },
) {
  const p = getPlayer();
  pendingNextId = null;
  if (opts?.queue) queue = opts.queue;
  if (opts?.rate !== undefined) rateRegistry.set(messageId, opts.rate);
  if (snapshot.currentId === messageId) {
    if (snapshot.playing) {
      p.pause();
    } else {
      if (snapshot.duration > 0 && snapshot.currentTime >= snapshot.duration - 0.2) {
        p.seekTo(0).catch(() => {});
      }
      setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false }).catch(() => {});
      p.setPlaybackRate(rateRegistry.get(messageId) ?? 1, 'high');
      p.play();
    }
    return;
  }
  startPlayback(messageId, uri);
}

/** حالة التشغيل لرسالة واحدة — للعرض بس: التقدم بيظهر لما الفقاعة
 *  دي هي النشطة، غير كده صفر والوقت هو المدة الكاملة */
export function useVoicePlayback(messageId: string) {
  const snap = useSyncExternalStore(subscribe, getSnapshot);
  const isActive = snap.currentId === messageId;
  return {
    isActive,
    playing: isActive && snap.playing,
    currentTime: isActive ? snap.currentTime : 0,
    duration: isActive ? snap.duration : 0,
    error: isActive ? snap.error : null,
  };
}
