import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Image as ExpoImage } from 'expo-image';
import { isAppRTL } from '../lib/direction';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { router, useLocalSearchParams } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import {
  AudioModule,
  RecordingPresets,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import { useTranslation } from 'react-i18next';
import { LinearGradient } from 'expo-linear-gradient';
import { Screen } from '../components/ui';
import { Avatar } from '../components/Avatar';
import { PhotoPermissionNotice } from '../components/PhotoPermissionNotice';
import VoiceBubble from '../components/VoiceBubble';
import { LazyImageEditor as ImageEditor } from '../components/image-editor/LazyImageEditor';
import {
  type EditedImage,
  type ImageEditorSource,
} from '../components/image-editor/types';
import { stopSharedVoice } from '../lib/voice/voicePlayback';
import { decodeWaveform } from '../lib/voice/waveformDecode';
import { appAlert } from '../lib/dialog';
import { supabase } from '../lib/supabase';
import { compressImage } from '../lib/media/compressImage';
import { IMAGE_SIZES } from '../lib/media/imageSizes';
import {
  imageContentTypeFromUri,
  imageExtensionFromUri,
} from '../lib/media/imageFormat';
import { readLocalFileBytes } from '../lib/media/localFile';
import { deleteMedia, uploadMediaWithProgress } from '../lib/media/mediaStorage';
import { useAuth } from '../contexts/AuthContext';
import { clearDraft, loadDraft, saveDraft } from '../lib/chat/drafts';
import { createPost, deletePost, fetchPost, postMediaUrl } from '../services/timeline';
import { avatarSignedUrl } from '../services/profile';
import type { Post } from '../lib/types';
import { fonts, radius, spacing, withAlpha } from '../theme';

import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';

const MAX_POST_PHOTOS = 10;
const POST_BODY_LIMIT = 5000;

function fmt(sec: number) {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** رفع صور متعددة لباكت post-media — نفس نمط createPost (ضغط أطول ضلع
 *  1920 @ 90% + مسار uid/timestamp). بيرجع المسارات، أو null لو فشل أي
 *  رفع (وبيمسح اللي اترفع عشان ميبقاش يتيم). */
interface PublishControl {
  cancelled: boolean;
  controller: AbortController;
  abortUpload: (() => void) | null;
}

async function uploadPostImages(
  uid: string,
  uris: string[],
  control: PublishControl,
  onProgress?: (ratio: number) => void,
): Promise<string[] | null> {
  const paths: string[] = [];
  try {
    for (let i = 0; i < uris.length; i++) {
      if (control.cancelled) throw new Error('cancelled');
      const uploadUri = await compressImage(uris[i], IMAGE_SIZES.post);
      // بايتات حقيقية من الملف — fetch().blob() بيرجع الملف المحلي
      // كنص (text/plain) فالرفع كان بيحفظ نص بدل صورة JPEG.
      const bytes = await readLocalFileBytes(uploadUri);
      const ext = imageExtensionFromUri(uploadUri);
      const rawPath = `${uid}/${Date.now()}_${i}.${ext}`;
      // رفع جديد → B2 (بيرجع المسار ببادئة b2/).
      const stored = await uploadMediaWithProgress('post-media', rawPath, bytes, imageContentTypeFromUri(uploadUri), {
        registerAbort: (abort) => {
          control.abortUpload = abort;
        },
        onProgress: (r) => onProgress?.((i + r) / uris.length),
      });
      if (!stored) throw new Error('upload_failed');
      paths.push(stored);
    }
    return paths;
  } catch {
    if (paths.length) {
      await Promise.all(paths.map((p) => deleteMedia('post-media', p)));
    }
    return null;
  }
}

/**
 * مسجل الفويس — مكوّن منفصل بيتركّب بس لما المستخدم يدوس الميكروفون
 * فعليًا، عشان إنشاء مسجل expo-audio (Native) ميحصلش بمجرد فتح الشاشة
 * (مشتبه إنه بيخرّج التطبيق عند ضغط +). بيبدأ التسجيل فور تركيبه،
 * وبيقف لما stopSignal تتغير، وبيبلّغ الأب بالنتيجة. فكّ تركيبه
 * بيحرّر المسجل تلقائيًا (useAudioRecorder).
 */
function LazyVoiceRecorder({
  stopSignal,
  onTick,
  onStopped,
  onError,
}: {
  stopSignal: number;
  onTick: (seconds: number) => void;
  onStopped: (uri: string | null, durationSec: number, waveform: number[] | null) => void;
  onError: () => void;
}) {
  const recorder = useAudioRecorder({
    ...RecordingPresets.HIGH_QUALITY,
    isMeteringEnabled: true,
  });
  const recState = useAudioRecorderState(recorder, 250);
  const startedRef = useRef(false);
  const stoppedRef = useRef(false);
  const durationRef = useRef(0);
  const waveSamplesRef = useRef<number[]>([]);
  useEffect(() => {
    durationRef.current = recState.durationMillis;
    onTick(Math.floor(recState.durationMillis / 1000));
    const metering = recState.metering;
    if (startedRef.current && metering !== undefined && metering > -160) {
      waveSamplesRef.current.push(metering);
    }
  }, [recState.durationMillis, recState.metering, onTick]);

  // بدء التسجيل مرة واحدة عند التركيب (التركيب نفسه هو ضغطة الميكروفون
  // بعد منح الإذن في الأب).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await recorder.prepareToRecordAsync();
        // اتطلب الإيقاف أثناء التجهيز — متبدأش تسجيل أصلًا.
        if (cancelled || stoppedRef.current) return;
        recorder.record();
        startedRef.current = true;
      } catch {
        if (!cancelled && !stoppedRef.current) onError();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [recorder, onError]);

  // الإيقاف: stopSignal بتبدأ بصفر، وأي زيادة معناها ضغطة إيقاف.
  useEffect(() => {
    if (stopSignal === 0 || stoppedRef.current) return;
    stoppedRef.current = true;
    (async () => {
      if (startedRef.current) {
        try {
          await recorder.stop();
        } catch {
          // المسجل واقف أصلًا
        }
        const samples = waveSamplesRef.current;
        let waveform: number[] | null = null;
        if (samples.length > 0) {
          const step = Math.max(1, Math.floor(samples.length / 48));
          waveform = [];
          for (let i = 0; i < samples.length; i += step) {
            waveform.push(Math.min(1, Math.max(0.05, (samples[i] + 60) / 60)));
          }
        }
        const decoded = await decodeWaveform(recorder.uri, 48);
        onStopped(
          recorder.uri,
          Math.max(1, Math.round(durationRef.current / 1000)),
          decoded ?? waveform,
        );
      } else {
        // لسه بيجهّز ومتسجّلش حاجة — مفيش ملف يرجع.
        onStopped(null, 0, null);
      }
    })();
  }, [stopSignal, recorder, onStopped]);

  return null;
}

export default function ComposePost() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { activeIdentityId, profile } = useAuth();
  // إعادة نشر بتعليق: رقم البوست الأصلي من الـ route (بييجي من زرار
  // إعادة النشر في PostCard). من غيره دي شاشة كتابة بوست عادية.
  const { repostOf } = useLocalSearchParams<{ repostOf?: string }>();
  const repostId =
    typeof repostOf === 'string' && repostOf.length > 0 ? repostOf : undefined;
  const [original, setOriginal] = useState<Post | null>(null);
  const [originalLoaded, setOriginalLoaded] = useState(false);
  const [originalImg, setOriginalImg] = useState<string | null>(null);

  useEffect(() => {
    if (!repostId) return;
    let cancelled = false;
    (async () => {
      const found = await fetchPost(repostId);
      if (cancelled) return;
      setOriginal(found);
      setOriginalLoaded(true);
      if (found?.media_path && found.media_type === 'image') {
        setOriginalImg(await postMediaUrl(found.media_path));
      }
    })().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [repostId]);
  const [body, setBody] = useState('');
  // مسودة نص البوست (نفس نمط مسودات الشات في lib/drafts): محفوظة
  // محليًا ومعزولة بالحساب، وبترجع لما تفتح الشاشة تاني، وبتتمسح
  // بعد النشر الناجح. إعادة النشر بتعليق ليها خانة لوحدها لكل بوست
  // أصلي، فتعليق إعادة نشر ما يظهرش في بوست عادي والعكس. النص بس —
  // الصور/الفويس/الاستطلاع مش جزء من المسودة.
  const draftSlot = repostId ? `compose-post:repost:${repostId}` : 'compose-post';
  const bodyRef = useRef('');
  const draftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingDraftRef = useRef<{ accountId: string; slot: string; text: string } | null>(null);
  const draftLoadedForRef = useRef<string | null>(null);
  const publishedRef = useRef(false);

  // استرجاع المسودة عند فتح الشاشة (أو تبديل الحساب/الهدف): نص
  // حساب سابق ما يفضلش ظاهر، والاسترجاع ما يكتبش فوق كتابة بدأت.
  useEffect(() => {
    if (!activeIdentityId) return;
    const key = `${activeIdentityId}:${draftSlot}`;
    if (draftLoadedForRef.current === key) return;
    const switching = draftLoadedForRef.current !== null;
    draftLoadedForRef.current = key;
    if (switching) {
      bodyRef.current = '';
      setBody('');
    }
    void loadDraft(activeIdentityId, draftSlot)
      .then((d) => {
        if (draftLoadedForRef.current === key && bodyRef.current === '' && d) {
          const v = d.slice(0, POST_BODY_LIMIT);
          bodyRef.current = v;
          setBody(v);
        }
      })
      .catch(() => {});
  }, [activeIdentityId, draftSlot]);

  // خروج من الشاشة: احفظ أي مسودة مؤجلة فورًا (إلا لو اتنشرت خلاص).
  useEffect(
    () => () => {
      if (draftTimerRef.current) {
        clearTimeout(draftTimerRef.current);
        draftTimerRef.current = null;
      }
      const pending = pendingDraftRef.current;
      pendingDraftRef.current = null;
      if (pending && !publishedRef.current) {
        void saveDraft(pending.accountId, pending.slot, pending.text);
      }
    },
    [],
  );

  const onChangeBody = (v: string) => {
    const text = v.slice(0, POST_BODY_LIMIT);
    setBody(text);
    bodyRef.current = text;
    publishedRef.current = false;
    if (!activeIdentityId) return;
    // حفظ مؤجل 500ms زي الشات — مش مع كل حرف. الحساب والخانة
    // والنص ملتقطين وقت الكتابة، فتبديل حساب ما يخلطش المسودات.
    const pending = { accountId: activeIdentityId, slot: draftSlot, text };
    pendingDraftRef.current = pending;
    if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
    draftTimerRef.current = setTimeout(() => {
      draftTimerRef.current = null;
      if (pendingDraftRef.current === pending) pendingDraftRef.current = null;
      void saveDraft(pending.accountId, pending.slot, pending.text);
    }, 500);
  };

  /** النشر نجح: المسودة تتمسح وما ترجعش بحفظ مؤجل أو عند الخروج. */
  const clearPublishedDraft = () => {
    publishedRef.current = true;
    if (draftTimerRef.current) {
      clearTimeout(draftTimerRef.current);
      draftTimerRef.current = null;
    }
    pendingDraftRef.current = null;
    void clearDraft(activeIdentityId, draftSlot);
  };
  // صور البوست: لحد 10 صور (صورة واحدة بتفضل على المسار القديم بالظبط،
  // وأكتر من صورة بيترفعوا لـ post-media + صفوف post_media).
  const [imageUris, setImageUris] = useState<string[]>([]);
  // الصور المختارة بتعدي على المحرر الأول؛ الإلغاء ما يدخلش أي صورة.
  const [editorSources, setEditorSources] = useState<ImageEditorSource[]>([]);
  // الفويس: مرفق واحد بس في البوست — الصور والفويس بيلغوا بعض.
  const [mediaUri, setMediaUri] = useState<string | null>(null);
  const [mediaType, setMediaType] = useState<'voice' | null>(null);
  const [voiceDuration, setVoiceDuration] = useState<number | null>(null);
  const [voiceWaveform, setVoiceWaveform] = useState<number[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  // تحكم إلغاء النشر الجاري: إلغاء أثناء الرفع كان بيخرج من الشاشة
  // بس والنشر يكمل في الخلفية، وبعدين تنبيه «تم النشر» يطرد الشاشة
  // الحالية أيًّا كانت. دلوقتي الإلغاء بيوقف الرفع/الإنشاء فعلًا.
  const publishControlRef = useRef<PublishControl | null>(null);
  useEffect(() => () => stopSharedVoice(), []);
  useEffect(
    () => () => {
      const c = publishControlRef.current;
      if (c) {
        c.cancelled = true;
        c.abortUpload?.();
        c.controller.abort();
      }
    },
    [],
  );
  // الاستطلاع: سؤال اختياري + خيارين لحد 4
  const [pollOn, setPollOn] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState<string[]>(['', '']);
  // الفويس: تسجيل سريع من نفس الشاشة — المسجل نفسه بيتنشأ بس عند ضغط
  // الميكروفون (LazyVoiceRecorder)، مش مع فتح الشاشة.
  const [recording, setRecording] = useState(false);
  const [recorderMounted, setRecorderMounted] = useState(false);
  const [stopSignal, setStopSignal] = useState(0);
  const [recSeconds, setRecSeconds] = useState(0);
  // صورتي في بطاقة المعاينة الحية (رابط موقّع زي باقي الشاشات)
  const [myAvatar, setMyAvatar] = useState<string | null>(null);
  const [photoPermDenied, setPhotoPermDenied] = useState(false);
  useEffect(() => {
    let live = true;
    avatarSignedUrl(profile?.avatar_url ?? null)
      .then((u) => {
        if (live) setMyAvatar(u);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [profile?.avatar_url]);
  // زر النشر بينوّر أول ما يبقى فيه نص أو مرفق أو استطلاع (عرض بس —
  // منطق النشر والتحقق في submit زي ما هو بالظبط)
  // الخادم (create_post) بيشترط نصًا حتى مع صورة/فويس، فالزر بينوّر
  // بالنص بس — قبل كده كان بينوّر بالصورة وبعدين يرفض النشر.
  const voicePreviewReady =
    mediaType !== 'voice' || (!!mediaUri && (voiceDuration ?? 0) > 0);
  const publishActive = body.trim().length > 0 && !recording && voicePreviewReady;

  const clearMedia = () => {
    stopSharedVoice();
    setImageUris([]);
    setMediaUri(null);
    setMediaType(null);
    setVoiceDuration(null);
    setVoiceWaveform(null);
  };

  /** اختيار صور (لحد 10 إجمالي) — اختيار متعدد من مكتبة الصور */
  const pickPhotos = async () => {
    if (imageUris.length >= MAX_POST_PHOTOS) {
      appAlert(t('common.error'), t('misc.maxPhotos', { count: MAX_POST_PHOTOS }));
      return;
    }
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      // شرح هادي جوّه الشاشة + زر إعدادات الهاتف، مش رجوع صامت
      setPhotoPermDenied(true);
      return;
    }
    setPhotoPermDenied(false);
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      selectionLimit: MAX_POST_PHOTOS - imageUris.length,
      quality: 1,
    });
    if (res.canceled) return;
    const sources = res.assets
      .filter((a) => a.uri.length > 0 && a.width > 0 && a.height > 0)
      .map((a) => ({ uri: a.uri, width: a.width, height: a.height }));
    if (sources.length) setEditorSources(sources);
  };

  const onEditorConfirm = (images: EditedImage[]) => {
    setEditorSources([]);
    if (!images.length) return;
    // الصور المؤكدة من المحرر بس هي اللي بتلغي الفويس وتدخل المنشور.
    stopSharedVoice();
    setMediaUri(null);
    setMediaType(null);
    setVoiceDuration(null);
    setVoiceWaveform(null);
    setImageUris((prev) =>
      [...prev, ...images.map((image) => image.uri)].slice(0, MAX_POST_PHOTOS),
    );
  };

  const startVoice = async () => {
    if (recording || recorderMounted) return;
    const perm = await AudioModule.requestRecordingPermissionsAsync();
    if (!perm.granted) {
      appAlert(t('common.error'), t('timeline.voicePermission'));
      return;
    }
    // الفويس بيلغي الصور — وتركيب LazyVoiceRecorder هو اللي بينشئ
    // المسجل ويبدأ التسجيل فعليًا. إعادة التسجيل بتمسح المعاينة
    // القديمة بعد منح الإذن بس، فرفض الإذن ما يضيّعش التسجيل.
    stopSharedVoice();
    setImageUris([]);
    setMediaUri(null);
    setMediaType(null);
    setVoiceDuration(null);
    setVoiceWaveform(null);
    setRecSeconds(0);
    setStopSignal(0);
    setRecording(true);
    setRecorderMounted(true);
  };

  const stopVoice = () => {
    if (!recording) return;
    setStopSignal((s) => s + 1);
  };

  const onVoiceStopped = useCallback(
    (uri: string | null, dur: number, waveform: number[] | null) => {
      setRecording(false);
      setRecorderMounted(false);
      if (uri) {
        setMediaUri(uri);
        setMediaType('voice');
        setVoiceDuration(dur);
        setVoiceWaveform(waveform);
      }
    },
    [],
  );

  const onVoiceError = useCallback(() => {
    setRecording(false);
    setRecorderMounted(false);
    appAlert(t('common.error'), t('misc.voiceRecordFailed'));
  }, [t]);

  /** نشر بوست متعدد الصور: رفع الكل الأول، وبعدين إنشاء البوست من غير
   *  media_path، وبعدين صف post_media لكل صورة (position 0..n). لو إنشاء
   *  البوست فشل، الملفات المرفوعة بتتمسح. */
  const submitMulti = async (
    poll: { question: string; options: string[] } | null,
    control: PublishControl,
  ): Promise<{ ok: boolean; reason?: string }> => {
    const { data: session } = await supabase.auth.getSession();
    const uid = session.session?.user.id;
    if (!uid) return { ok: false, reason: 'not_authenticated' };
    const paths = await uploadPostImages(activeIdentityId, imageUris, control, (r) =>
      setUploadPct(Math.round(r * 100)),
    );
    if (!paths) {
      return { ok: false, reason: control.cancelled ? 'cancelled' : 'upload_failed' };
    }
    if (control.cancelled) {
      await Promise.all(paths.map((p) => deleteMedia('post-media', p)));
      return { ok: false, reason: 'cancelled' };
    }
    const res = await createPost(body.trim(), null, null, null, poll, repostId, activeIdentityId, undefined, {
      signal: control.controller.signal,
    });
    if (!res.ok || !res.id) {
      await Promise.all(paths.map((p) => deleteMedia('post-media', p)));
      return { ok: false, reason: res.reason ?? 'error' };
    }
    const { error: mediaErr } = await supabase.from('post_media').insert(
      paths.map((p, i) => ({
        post_id: res.id,
        media_path: p,
        media_type: 'image',
        position: i,
      })),
    );
    if (mediaErr) {
      // البوست اتنشر من غير صور — امسح الملفات وبلّغ المستخدم
      await Promise.all(paths.map((p) => deleteMedia('post-media', p)));
      return { ok: false, reason: 'media_rows_failed' };
    }
    if (control.cancelled) {
      // الإلغاء وصل بعد إنشاء البوست وصفوف صوره — امسح الكل
      if (res.id) await deletePost(res.id).catch(() => false);
      await Promise.all(paths.map((p) => deleteMedia('post-media', p)));
      return { ok: false, reason: 'cancelled' };
    }
    return { ok: true };
  };

  const submit = async () => {
    if (recording || !voicePreviewReady) {
      appAlert(t('common.error'), t('timeline.stopRecordingFirst'));
      return;
    }
    stopSharedVoice();
    // البوست الأصلي اتحذف بعد ما اتفتحت الشاشة — النشر ممنوع.
    if (repostId && originalLoaded && !original) {
      appAlert(t('common.error'), t('timeline.postDeleted'));
      return;
    }
    if (body.trim().length < 1) {
      appAlert(t('common.error'), t('timeline.empty'));
      return;
    }
    const options = pollOptions.map((o) => o.trim()).filter((o) => o.length > 0);
    if (pollOn && options.length < 2) {
      appAlert(t('common.error'), t('timeline.pollNeedTwo'));
      return;
    }
    if (busy) return;
    // نشر المنشور بنفس نبضة إرسال الشات
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    const poll = pollOn ? { question: pollQuestion.trim(), options } : null;
    const control: PublishControl = {
      cancelled: false,
      controller: new AbortController(),
      abortUpload: null,
    };
    publishControlRef.current = control;
    setBusy(true);
    setUploadPct(imageUris.length > 0 || mediaUri ? 0 : null);
    let res: { ok: boolean; reason?: string };
    try {
      res =
      imageUris.length > 1
        ? await submitMulti(poll, control)
        : await createPost(
            body.trim(),
            imageUris[0] ?? mediaUri,
            imageUris.length === 1 ? 'image' : mediaType,
            voiceDuration,
            poll,
            repostId,
            activeIdentityId,
            (r) => setUploadPct(Math.round(r * 100)),
            {
              signal: control.controller.signal,
              registerAbort: (abort) => {
                control.abortUpload = abort;
              },
            },
          );
    } catch {
      res = { ok: false, reason: control.cancelled ? 'cancelled' : 'error' };
    }
    if (publishControlRef.current === control) publishControlRef.current = null;
    setBusy(false);
    setUploadPct(null);
    // ملغي: الشاشة اتقفلت أصلًا بزر الإلغاء — لا تنبيه ولا router.back
    // يطرد الشاشة الحالية اللي المستخدم واقف عليها دلوقتي.
    if (control.cancelled || res.reason === 'cancelled') return;
    if (res.ok) {
      clearPublishedDraft();
      appAlert(
        '',
        t('timeline.posted'),
        [{ text: t('common.ok'), onPress: () => router.back() }],
        'checkmark-circle-outline',
      );
    } else if (res.reason === 'daily_limit') {
      appAlert(t('common.error'), t('timeline.dailyLimit'));
    } else if (res.reason === 'bad_poll') {
      appAlert(t('common.error'), t('timeline.pollNeedTwo'));
    } else if (res.reason === 'upload_failed') {
      appAlert(t('common.error'), t('misc.uploadFailed'));
    } else if (res.reason === 'not_authenticated') {
      appAlert(t('common.error'), t('misc.sessionExpired'));
    } else if (res.reason === 'media_rows_failed') {
      // البوست نفسه اتنشر (من غير الصور) — المسودة ما ترجعش
      clearPublishedDraft();
      appAlert(t('common.error'), t('misc.postPublishedPhotosFailed'), [
        { text: t('common.ok'), onPress: () => router.back() },
      ]);
    } else {
      appAlert(t('common.error'), t('misc.unexpectedError'));
    }
  };

  const onCancel = () => {
    stopSharedVoice();
    const c = publishControlRef.current;
    if (busy && c) {
      c.cancelled = true;
      c.abortUpload?.();
      c.controller.abort();
    }
    router.back();
  };

  return (
    <Screen>
      {editorSources.length ? (
        <ImageEditor
          sources={editorSources}
          defaultRatio="free"
          onCancel={() => setEditorSources([])}
          onConfirm={onEditorConfirm}
        />
      ) : null}
      {recorderMounted ? (
        <LazyVoiceRecorder
          stopSignal={stopSignal}
          onTick={setRecSeconds}
          onStopped={onVoiceStopped}
          onError={onVoiceError}
        />
      ) : null}
      <KeyboardAwareScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}>
        {/* إلغاء يمين ونشر كبسولة يسار — بينوّر مع النص أو المرفق */}
        <View style={styles.topBar}>
          <TouchableOpacity onPress={onCancel} hitSlop={8}>
            <Text style={styles.cancelText}>{t('common.cancel')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={submit}
            disabled={busy || recording || !voicePreviewReady}
            accessibilityLabel={repostId ? t('timeline.quoteRepost') : t('timeline.compose')}
            style={busy ? { opacity: 0.5 } : undefined}>
            {publishActive ? (
              <LinearGradient
                colors={[colors.primary, colors.accent]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={[styles.publishPill, styles.publishPillOn]}>
                <Text style={styles.publishTextOn}>
                  {busy && uploadPct !== null ? `${uploadPct}%` : t('timeline.post')}
                </Text>
              </LinearGradient>
            ) : (
              <View style={styles.publishPill}>
                <Text style={styles.publishText}>{t('timeline.post')}</Text>
              </View>
            )}
          </TouchableOpacity>
        </View>

        {/* بطاقة معاينة حية واحدة: صورة + اسم + شريحة جمهور، والكتابة
            والمرفق والاستطلاع جواها زي ما البوست هيظهر */}
        <View style={styles.previewCard}>
          <View style={styles.authorRow}>
            <TouchableOpacity
              hitSlop={6}
              onPress={() => router.navigate('/(tabs)/profile')}>
              <Avatar
                uri={myAvatar}
                name={profile?.display_name ?? profile?.anonymous_alias ?? ''}
                size={46}
              />
            </TouchableOpacity>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.authorName} numberOfLines={1}>
                {profile?.display_name ?? profile?.anonymous_alias ?? ''}
              </Text>
              <View style={styles.audienceChip}>
                <Ionicons name="globe-outline" size={12} color={colors.primaryBright} />
                <Text style={styles.audienceText}>{t('interests.all')}</Text>
              </View>
            </View>
          </View>
          <TextInput
            style={styles.input}
            value={body}
            onChangeText={onChangeBody}
            placeholder={t('timeline.placeholder')}
            placeholderTextColor={colors.faint}
            cursorColor={colors.accent}
            selectionColor={colors.accent}
            multiline
          />
          {body.length > POST_BODY_LIMIT - 500 ? (
            <Text style={styles.counter}>{body.length}/{POST_BODY_LIMIT}</Text>
          ) : null}

          {mediaUri && mediaType === 'voice' ? (
            <View style={styles.voicePreviewBox}>
              <VoiceBubble
                messageId={`compose-voice-preview:${mediaUri}`}
                mediaPath={null}
                localUri={mediaUri}
                durationSec={voiceDuration}
                waveform={voiceWaveform}
                mine={false}
                bucket="post-media"
                avatarUri={myAvatar}
                avatarName={profile?.display_name ?? profile?.anonymous_alias ?? ''}
                subLabel={t('timeline.voicePreview')}
                fillWidth
              />
              <View style={styles.voicePreviewActions}>
                <TouchableOpacity
                  style={styles.voicePreviewAction}
                  onPress={() => void startVoice()}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityLabel={t('timeline.reRecordVoice')}>
                  <Ionicons name="refresh-outline" size={18} color={colors.primaryBright} />
                  <Text style={styles.voicePreviewActionText}>{t('timeline.reRecordVoice')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.voicePreviewAction}
                  onPress={clearMedia}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityLabel={t('timeline.removeVoice')}>
                  <Ionicons name="trash-outline" size={18} color={colors.danger} />
                  <Text style={[styles.voicePreviewActionText, { color: colors.danger }]}>
                    {t('timeline.removeVoice')}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : null}

          {pollOn ? (
            <View style={styles.pollBox}>
              <TextInput
                style={styles.pollInput}
                value={pollQuestion}
                onChangeText={(v) => setPollQuestion(v.slice(0, 100))}
                placeholder={t('timeline.pollQuestion')}
                placeholderTextColor={colors.faint}
                cursorColor={colors.accent}
                selectionColor={colors.accent}
              />
              {pollOptions.map((opt, i) => (
                <View key={i} style={styles.pollOptRow}>
                  <TextInput
                    style={[styles.pollInput, { flex: 1 }]}
                    value={opt}
                    onChangeText={(v) => {
                      const next = [...pollOptions];
                      next[i] = v.slice(0, 50);
                      setPollOptions(next);
                    }}
                    placeholder={`${t('timeline.pollOption')} ${i + 1}`}
                    placeholderTextColor={colors.faint}
                    cursorColor={colors.accent}
                    selectionColor={colors.accent}
                  />
                  {pollOptions.length > 2 ? (
                    <TouchableOpacity
                      onPress={() => setPollOptions(pollOptions.filter((_, j) => j !== i))}
                      accessibilityRole="button"
                      accessibilityLabel={t('misc.a11yRemovePollOption')}
                      hitSlop={11}>
                      <Ionicons name="close-circle" size={22} color={colors.muted} />
                    </TouchableOpacity>
                  ) : null}
                </View>
              ))}
              {pollOptions.length < 4 ? (
                <TouchableOpacity
                  onPress={() => setPollOptions([...pollOptions, ''])}
                  style={styles.addOpt}>
                  <Ionicons name="add-circle-outline" size={20} color={colors.primaryBright} />
                  <Text style={styles.addOptText}>{t('timeline.addOption')}</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null}

          {repostId ? (
            originalLoaded && original ? (
              <View style={styles.quoteCard}>
                <Text style={styles.quoteName}>{original.shown_name}</Text>
                {original.body ? (
                  <Text style={styles.quoteBody} numberOfLines={4}>{original.body}</Text>
                ) : null}
                {original.repost_body ? (
                  <Text style={styles.quoteBody} numberOfLines={4}>{original.repost_body}</Text>
                ) : null}
                {originalImg ? (
                  <ExpoImage source={{ uri: originalImg }} style={styles.quoteImg} contentFit="contain" cachePolicy="memory-disk" allowDownscaling recyclingKey={originalImg} />
                ) : null}
                {original.media_type === 'video' ? (
                  <Text style={styles.quoteMeta}>{t('timeline.video')}</Text>
                ) : null}
                {original.media_type === 'voice' ? (
                  <Text style={styles.quoteMeta}>{t('timeline.voice')}</Text>
                ) : null}
              </View>
            ) : originalLoaded ? (
              <View style={styles.quoteCard}>
                <Text style={styles.quoteDeleted}>{t('timeline.postDeleted')}</Text>
              </View>
            ) : null
          ) : null}
        </View>

        {/* صف أدوات واحد مسمى — الوظائف الفعلية بس: صورة / فويس / استطلاع
            (مفيش كاميرا ولا إيموجي في الشاشة دي فمش بنخترعهم) */}
        <View style={styles.toolsRow}>
          <TouchableOpacity style={styles.tool} onPress={() => void pickPhotos()}>
            <View style={[styles.toolCircle, imageUris.length > 0 && styles.toolCircleOn]}>
              <Ionicons
                name="image-outline"
                size={22}
                color={imageUris.length > 0 ? colors.onPrimary : colors.primaryBright}
              />
            </View>
            <Text style={styles.toolLabel}>
              {t('timeline.photo')}
              {imageUris.length > 0 ? ` ${imageUris.length}/${MAX_POST_PHOTOS}` : ''}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.tool}
            onPress={() => (recording ? stopVoice() : void startVoice())}>
            <View style={styles.toolCircle}>
              <Ionicons
                name={recording ? 'stop-circle' : 'mic-outline'}
                size={22}
                color={recording ? colors.danger : colors.primaryBright}
              />
            </View>
            <Text style={[styles.toolLabel, recording && { color: colors.danger }]}>
              {recording
                ? `${t('timeline.recording')} ${fmt(recSeconds)}`
                : mediaType === 'voice'
                  ? t('timeline.reRecordVoice')
                  : t('timeline.voice')}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.tool} onPress={() => setPollOn((v) => !v)}>
            <View style={[styles.toolCircle, pollOn && styles.toolCircleOn]}>
              <Ionicons
                name={pollOn ? 'stats-chart' : 'stats-chart-outline'}
                size={22}
                color={pollOn ? colors.onPrimary : colors.primaryBright}
              />
            </View>
            <Text style={styles.toolLabel}>{t('timeline.addPoll')}</Text>
          </TouchableOpacity>
        </View>
        {photoPermDenied ? (
          <PhotoPermissionNotice onDismiss={() => setPhotoPermDenied(false)} />
        ) : null}
        {imageUris.length === 1 ? (
          <View style={styles.attachWrap}>
            <ExpoImage
              source={{ uri: imageUris[0] }}
              style={styles.preview}
              contentFit="contain"
              cachePolicy="memory"
              allowDownscaling
              recyclingKey={imageUris[0]}
            />
            <TouchableOpacity
              style={styles.attachDelete}
              onPress={() => setImageUris([])}
              hitSlop={6}
              accessibilityLabel={t('timeline.removePhoto')}>
              <Ionicons name="close" size={18} color={colors.white} />
            </TouchableOpacity>
          </View>
        ) : null}
        {imageUris.length > 1 ? (
          <View style={styles.thumbsRow}>
            {imageUris.map((uri, i) => (
              <View key={`${uri}-${i}`} style={styles.thumbWrap}>
                <ExpoImage source={{ uri }} style={styles.thumb} contentFit="contain" cachePolicy="memory" allowDownscaling recyclingKey={uri} />
                <TouchableOpacity
                  style={styles.thumbX}
                  hitSlop={10}
                  onPress={() =>
                    setImageUris(imageUris.filter((_, j) => j !== i))
                  }
                  accessibilityLabel={t('timeline.removePhoto')}>
                  <Ionicons name="close" size={13} color={colors.white} />
                </TouchableOpacity>
                <Text style={styles.thumbCount}>
                  {i + 1}/{imageUris.length}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
        {imageUris.length === 0 ? <View style={{ height: spacing.xxl }} /> : null}
      </KeyboardAwareScrollView>
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  scroll: { flex: 1 },
  scrollContent: { flexGrow: 1 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.sm + 2,
    paddingHorizontal: spacing.xs,
  },
  cancelText: { color: colors.muted, fontWeight: '600', fontSize: fonts.sizes.md },
  publishPill: {
    backgroundColor: colors.surfaceLight,
    borderRadius: radius.full,
    paddingHorizontal: 26,
    paddingVertical: 9,
  },
  publishPillOn: {
    shadowColor: colors.primary,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.35,
    shadowRadius: 14,
    elevation: 5,
  },
  publishText: { color: colors.muted, fontWeight: '700', fontSize: fonts.sizes.md },
  publishTextOn: { color: colors.onPrimary, fontWeight: '700', fontSize: fonts.sizes.md },
  /** بطاقة المعاينة الحية الواحدة — سطح هادي بحواف دائرية كبيرة، بلا إطار */
  previewCard: {
    backgroundColor: colors.surface,
    borderRadius: 24,
    padding: 18,
    marginTop: spacing.sm,
  },
  authorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
  },
  authorName: { color: colors.text, fontWeight: '700', fontSize: fonts.sizes.md + 1 },
  audienceChip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
    backgroundColor: withAlpha(colors.primary, 0.16),
    borderRadius: radius.full,
    paddingHorizontal: 11,
    paddingVertical: 3,
    marginTop: 3,
  },
  audienceText: { color: colors.primaryBright, fontSize: fonts.sizes.xs + 1, fontWeight: '600' },
  /** مساحة كتابة كبيرة ودودة بلا إطار — المؤشر | البنفسجي بس زي واتساب */
  input: {
    color: colors.text,
    fontSize: 19,
    lineHeight: 31,
    minHeight: 120,
    marginTop: spacing.md,
    textAlignVertical: 'top',
    outlineWidth: 0,
    outlineStyle: 'none' as 'solid',
    ...( { caretColor: colors.accent } as unknown as object ),
  },
  counter: { color: colors.faint, fontSize: fonts.sizes.xs, textAlign: isAppRTL() ? 'left' : 'right', marginTop: 4 },
  /** بطاقة البوست الأصلي المضمّنة في إعادة النشر بتعليق — للعرض فقط */
  quoteCard: {
    backgroundColor: colors.surfaceLight,
    borderRadius: radius.lg,
    padding: spacing.md,
    marginTop: spacing.md,
  },
  quoteName: { color: colors.text, fontWeight: '700', fontSize: fonts.sizes.md },
  quoteBody: { color: colors.muted, fontSize: fonts.sizes.md, lineHeight: 22, marginTop: 4 },
  quoteImg: {
    width: '100%',
    height: 180,
    borderRadius: radius.md,
    marginTop: spacing.sm,
    backgroundColor: colors.surfaceLight,
  },
  quoteMeta: { color: colors.faint, fontSize: fonts.sizes.sm, marginTop: spacing.sm },
  quoteDeleted: { color: colors.danger, fontSize: fonts.sizes.md, fontWeight: '700' },
  /** معاينة الصورة تحت الأدوات: بتملأ المساحة الفاضية كلها لحد آخر
   *  الشاشة، والصورة كاملة جواها بلا قص (contain) زي ما اعتمد Alex. */
  attachWrap: {
    position: 'relative',
    flex: 1,
    minHeight: 260,
    borderRadius: 24,
    overflow: 'hidden',
    marginBottom: spacing.lg,
    backgroundColor: colors.surface,
  },
  preview: {
    width: '100%',
    height: '100%',
  },
  attachDelete: {
    position: 'absolute',
    top: 10,
    end: 10,
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(10, 8, 18, 0.65)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbsRow: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignContent: 'flex-start',
    gap: spacing.sm,
    marginBottom: spacing.lg,
  },
  // إطار هادي خلف الصورة الكاملة (contain): الخلفية تملأ الفراغ
  // حوالين الصورة بدل قصّها، بنفس سطح المعاينة المفردة
  thumbWrap: {
    width: '31.5%',
    aspectRatio: 1,
    position: 'relative',
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: colors.surfaceLight,
  },
  thumb: {
    width: '100%',
    height: '100%',
    borderRadius: 18,
    backgroundColor: colors.surfaceLight,
  },
  thumbX: {
    position: 'absolute',
    top: 6,
    end: 6,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(10, 8, 18, 0.65)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbCount: {
    position: 'absolute',
    bottom: 6,
    start: 8,
    // كبسولة داكنة خفيفة عشان العدد يفضل مقروء فوق خلفية
    // الـ contain الفاتحة زي ما كان فوق الصورة نفسها
    backgroundColor: 'rgba(10, 8, 18, 0.45)',
    borderRadius: 8,
    overflow: 'hidden',
    paddingHorizontal: 6,
    paddingVertical: 1,
    color: colors.white,
    fontSize: fonts.sizes.xs,
    fontWeight: '700',
    textShadowColor: 'rgba(0,0,0,0.8)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  voicePreviewBox: {
    marginTop: spacing.md,
    paddingVertical: spacing.sm + 2,
    paddingHorizontal: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceLight,
  },
  voicePreviewActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.xs,
  },
  voicePreviewAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    paddingHorizontal: spacing.xs,
  },
  voicePreviewActionText: {
    color: colors.primaryBright,
    fontSize: fonts.sizes.sm,
    fontWeight: '700',
  },
  /** صف أدوات واحد مسمى تحت البطاقة — دايرة هادية + اسم صغير */
  toolsRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingTop: spacing.lg,
    paddingBottom: spacing.md,
  },
  tool: { alignItems: 'center', gap: 6, minWidth: 72 },
  toolCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolCircleOn: { backgroundColor: colors.primary },
  toolLabel: { color: colors.muted, fontSize: fonts.sizes.xs + 1, fontWeight: '600' },
  /** الاستطلاع بشكل موحد جوه البطاقة: حقول سطح هادي بحواف دائرية، بلا خطوط */
  pollBox: { gap: spacing.sm, marginTop: spacing.md },
  pollInput: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    paddingHorizontal: 14,
    paddingVertical: spacing.sm + 3,
    backgroundColor: colors.surfaceLight,
    borderRadius: 14,
    outlineWidth: 0,
    outlineStyle: 'none' as 'solid',
    ...( { caretColor: colors.accent } as unknown as object ),
  },
  pollOptRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  // paddingVertical 12: هدف لمس ≥44 لصف «إضافة اختيار» النصي
  addOpt: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 12 },
  addOptText: { color: colors.primaryBright, fontWeight: '700', fontSize: fonts.sizes.sm },
});
