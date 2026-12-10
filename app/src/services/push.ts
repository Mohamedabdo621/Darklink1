import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Haptics from 'expo-haptics';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { supabase } from '../lib/supabase';
import { sendTextMessage, toggleConversationFlag } from './chat';

// فئة إشعارات الرسائل النصية: زر "رد" بحقل نص — الرد من ستارة
// الإشعارات دون فتح التطبيق (opensAppToForeground: false).
// تُسجَّل في setupNotificationHandler؛ والـ Edge Function push-send
// يرسل categoryId: 'darklinkmessage' مع إشعارات new_message فقط.
// ملحوظة: الاسم بدون شرطة — Expo تحذر أن '-' أو ':' في معرّف الفئة
// قد يمنع ظهور أزرارها على أندرويد.
const MESSAGE_CATEGORY_ID = 'darklinkmessage';
const REPLY_ACTION_ID = 'reply';
const MARK_READ_ACTION_ID = 'mark_read';
const MUTE_ACTION_ID = 'mute';

/** قناة إشعارات أندرويد الأساسية — معرّف جديد عشان الإعدادات تطبق
 *  على الأجهزة المثبّت عليها التطبيق أصلًا (أندرويد بيحفظ إعدادات
 *  القناة من أول تثبيت، فتعديل قناة قديمة مكنش هيطبق). القناة دي
 *  بصوت الافتراضي #4؛ وكل صوت من العشرة ليه قناة خاصة بيه
 *  (NOTIFICATION_CHANNEL_ID + رقم الصوت) — push-send بيختار
 *  القناة حسب اختيار المستخدم (profiles.notif_sound). */
export const NOTIFICATION_CHANNEL_ID = 'darklink-notifications';

/** أصوات الإشعارات العشرة — ملفات .wav محزومة مع التطبيق
 *  (app/assets/sounds/). الـ .wav مش الـ .mp3 عشان iOS مبيشغّلش
 *  mp3 كصوت إشعار (لازم wav/caf/aiff)؛ وأندرويد بيشغّل الاتنين.
 *  الافتراضي #4 «الكلاسيك». أسماء العرض في locales
 *  (settings.notifSound1..10). */
export interface NotificationSound {
  id: number;
  file: string;
  asset: number;
}
export const NOTIFICATION_SOUNDS: NotificationSound[] = [
  { id: 1, file: 'sound_1_calm.wav', asset: require('../../assets/sounds/sound_1_calm.wav') },
  { id: 2, file: 'sound_2_pop.wav', asset: require('../../assets/sounds/sound_2_pop.wav') },
  { id: 3, file: 'sound_3_rising.wav', asset: require('../../assets/sounds/sound_3_rising.wav') },
  { id: 7, file: 'sound_7_bird.wav', asset: require('../../assets/sounds/sound_7_bird.wav') },
  { id: 8, file: 'sound_8_bell.wav', asset: require('../../assets/sounds/sound_8_bell.wav') },
  { id: 9, file: 'sound_9_knock.wav', asset: require('../../assets/sounds/sound_9_knock.wav') },
  { id: 10, file: 'sound_10_sparkle.wav', asset: require('../../assets/sounds/sound_10_sparkle.wav') },
];
/** الافتراضي #7 «بلبل» — أي قيمة قديمة (منها أصوات واتساب 4/5/6
 *  المحذوفة) بتقع عليه. */
export const DEFAULT_NOTIFICATION_SOUND = 'sound_7_bird.wav';

/** الصوت من اسم الملف — أي قيمة برّه القايمة (منها أصوات واتساب
 *  4/5/6 المحذوفة) بترجع للافتراضي #7 «بلبل» — بالاسم مش بالفهرس،
 *  عشان الفهرس اتغيّر بعد حذف الأصوات. */
export function notificationSoundByFile(
  file: string | null | undefined,
): NotificationSound {
  return (
    NOTIFICATION_SOUNDS.find((s) => s.file === file) ??
    NOTIFICATION_SOUNDS.find((s) => s.file === DEFAULT_NOTIFICATION_SOUND) ??
    NOTIFICATION_SOUNDS[0]
  );
}

/** معرّف قناة أندرويد لصوت معين (لازم يطابق اللي push-send بيبعته). */
export function notificationChannelIdForSound(file: string): string {
  return `${NOTIFICATION_CHANNEL_ID}-${notificationSoundByFile(file).id}`;
}

/** مفتاح اختيار الصوت — AsyncStorage محلي للجهاز (مراية لاختيار
 *  الخادم في profiles.notif_sound — الخادم هو المرجع اللي push-send
 *  بيقراه). الغياب = الافتراضي #4. */
const NOTIF_SOUND_KEY = 'darklink:notif-sound';

export async function getNotificationSound(): Promise<string> {
  try {
    const v = await AsyncStorage.getItem(NOTIF_SOUND_KEY);
    return notificationSoundByFile(v).file;
  } catch {
    return DEFAULT_NOTIFICATION_SOUND;
  }
}

/** حفظ اختيار الصوت: محليًا + على الخادم (عشان push-send يبعت
 *  بيه). الصوت شغال دايمًا — مفيش إيقاف، اختيار بس. */
export async function setNotificationSound(
  file: string,
  userId?: string,
): Promise<void> {
  const valid = notificationSoundByFile(file).file;
  try {
    await AsyncStorage.setItem(NOTIF_SOUND_KEY, valid);
  } catch {
    // تجاهل — الخادم بيضل
  }
  if (userId) {
    try {
      await supabase
        .from('profiles')
        .update({ notif_sound: valid })
        .eq('id', userId);
    } catch {
      // تجاهل — المحلي بيضل، والخادم بيتزامن في الفتحة الجاية
    }
  }
}

/** مفتاح الاهتزاز — AsyncStorage محلي للجهاز بس (مش على الخادم).
 *  الغياب = شغال (الافتراضي). */
const NOTIF_VIBRATE_KEY = 'darklink:notif-vibrate';
/** مفتاح تفضيلات أنواع الإشعارات — نفس المفتاح في settings.tsx
 *  (الأنواع المعطّلة محليًا). */
const NOTIF_PREFS_KEY = 'darklink:notif-prefs';

/** الاهتزاز شغال؟ (افتراضي: شغال — الغياب أو '1' يعني شغال) */
export async function isNotificationVibrationEnabled(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(NOTIF_VIBRATE_KEY)) !== '0';
  } catch {
    return true;
  }
}

export async function setNotificationVibrationEnabled(
  v: boolean,
): Promise<void> {
  try {
    await AsyncStorage.setItem(NOTIF_VIBRATE_KEY, v ? '1' : '0');
  } catch {
    // تجاهل — المفتاح هيفضل على حاله
  }
}

// التنقل من الإشعارات لا يعمل قبل اكتمال تحميل التطبيق — نؤجله حتى الجاهزية
let navReady = false;
let pendingNav: { conversation_id?: string | null } | null = null;

export function setNavReady() {
  navReady = true;
  if (pendingNav) {
    const p = pendingNav;
    pendingNav = null;
    goToNotification(p);
  }
}

function goToNotification(data: { conversation_id?: string | null }) {
  try {
    if (data?.conversation_id) {
      // via=notification: الشات بيتفتح زي ما هو (الشات اللي الرسالة
      // فيه) من غير حلّ بهوية الفاتح — المستخدم ضغط عشان يشوف رسالة معينة.
      router.push({
        pathname: '/chat/[id]',
        params: { id: data.conversation_id, via: 'notification' },
      });
    } else {
      router.push('/notifications');
    }
  } catch {
    // التنقل فشل (التطبيق لم يجهز بعد) — نتجاهل بهدوء
  }
}

/** تسجيل فئة الرد من الإشعار (زر "رد" + حقل نص). الشكل مطابق
 *  تمامًا لنوع NotificationAction في expo-notifications ~58.1.10
 *  (textInput: { submitButtonTitle, placeholder }، و
 *  options.opensAppToForeground: false عشان الرد يتبعت من غير
 *  ما التطبيق يتفتح — على أندرويد من الستارة مباشرة، وعلى iOS
 *  لما التطبيق يصحى في الخلفية). */
async function registerMessageReplyCategory(): Promise<void> {
  try {
    await Notifications.setNotificationCategoryAsync(MESSAGE_CATEGORY_ID, [
      {
        identifier: REPLY_ACTION_ID,
        buttonTitle: 'رد',
        textInput: { submitButtonTitle: 'إرسال', placeholder: 'اكتب ردك...' },
        options: { opensAppToForeground: false },
      },
      {
        identifier: MARK_READ_ACTION_ID,
        buttonTitle: 'تمييز كمقروءة',
        options: { opensAppToForeground: false },
      },
      {
        identifier: MUTE_ACTION_ID,
        buttonTitle: 'كتم',
        options: { opensAppToForeground: false },
      },
    ]);
  } catch {
    // الفئات غير مدعومة على هذه المنصة (مثلًا الويب) — الرد من
    // الإشعار مش متاح، وباقي الإشعارات شغالة عادي
  }
}

/** الرد من الإشعار: يرسل النص للمحادثة دون فتح التطبيق.
 *  يرجع true لو اتبعت الرد (فلا داعي للتنقل)، و false لو لازم
 *  التنقل العادي (ضغطة عادية، أو رد بلا محادثة/جلسة). */
async function handleNotificationReply(
  response: Notifications.NotificationResponse,
): Promise<boolean> {
  const replyText = response.userText?.trim();
  if (response.actionIdentifier !== REPLY_ACTION_ID || !replyText) {
    return false;
  }
  const data = response.notification.request.content.data as {
    conversation_id?: string | null;
  };
  if (data?.conversation_id) {
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const me = session?.user?.id;
      if (me) {
        await sendTextMessage(data.conversation_id, me, replyText);
        // الرد اتبعت — نقفل الإشعار من الستارة عشان السبينر يوقف
        // (فشل القفل نفسه مش لازم يكسر حاجة: الرد اتبعت خلاص).
        try {
          await Notifications.dismissNotificationAsync(
            response.notification.request.identifier,
          );
        } catch {
          // تجاهل — الإشعار هيفضل ظاهر بس الرد وصل
        }
        return true;
      }
    } catch {
      // فشل الإرسال — نقع على التنقل لشاشة الإشعارات
    }
  }
  if (navReady) goToNotification({ conversation_id: null });
  else pendingNav = { conversation_id: null };
  return true;
}

/** قفل إشعارات محادثة معينة من الستارة لما الشات بتاعها يتفتح ويتقرا.
 *  بيمسح إشعارات المحادثة دي بس (data.conversation_id) — إشعارات
 *  الشاتات التانية بتفضل زي ما هي. الفشل هنا مش لازم يكسر أي حاجة:
 *  الشات بيفتح عادي حتى لو الإشعار فضل في الستارة. */
/** تمييز كمقروءة من الإشعار: RPC موجود + قفل الإشعار من الستارة. */
async function handleNotificationMarkRead(
  response: Notifications.NotificationResponse,
): Promise<boolean> {
  if (response.actionIdentifier !== MARK_READ_ACTION_ID) return false;
  const data = response.notification.request.content.data as {
    conversation_id?: string | null;
  };
  if (data?.conversation_id) {
    try {
      await supabase.rpc('mark_conversation_read', {
        p_conversation: data.conversation_id,
      });
    } catch {
      // تجاهل — القفل بيتم حتى لو الـ RPC فشل
    }
  }
  try {
    await Notifications.dismissNotificationAsync(
      response.notification.request.identifier,
    );
  } catch {
    // تجاهل
  }
  return true;
}

/** كتم من الإشعار: نفس toggleConversationFlag المستخدم في الشات. */
async function handleNotificationMute(
  response: Notifications.NotificationResponse,
): Promise<boolean> {
  if (response.actionIdentifier !== MUTE_ACTION_ID) return false;
  const data = response.notification.request.content.data as {
    conversation_id?: string | null;
  };
  if (data?.conversation_id) {
    try {
      await toggleConversationFlag(data.conversation_id, 'muted_for');
    } catch {
      // تجاهل
    }
  }
  try {
    await Notifications.dismissNotificationAsync(
      response.notification.request.identifier,
    );
  } catch {
    // تجاهل
  }
  return true;
}

/** بند 44 — ضغطة الإشعار والتطبيق مقفول تمامًا: المستمع العادي
 *  مبيشتغلش لأن العملية مكنتش موجودة أصلًا، فلازم نقرا الإشعار
 *  اللي فتح التطبيق بنفسنا. بتتنده مرة واحدة بعد استعادة الجلسة
 *  (من _layout)؛ لو مفيش جلسة لسه بنستنى لحد 5 ثواني وبعدين نسيبها
 *  (التنقل من غير جلسة هيضيع في إعادة توجيه الدخول). */
export async function handleLaunchNotification(): Promise<void> {
  try {
    const response = await Notifications.getLastNotificationResponseAsync();
    if (!response) return;
    const data = response.notification.request.content.data as {
      conversation_id?: string | null;
    };
    if (!data?.conversation_id) return;
    // استنى الجلسة (AuthProvider بيستعيدها بشكل غير متزامن)
    for (let i = 0; i < 10; i++) {
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (session) break;
      } catch {
        // تجاهل وحاول تاني
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    if (navReady) goToNotification(data);
    else pendingNav = data;
  } catch {
    // تجاهل — التطبيق بيفتح على الرئيسية عادي
  }
}

export async function dismissNotificationsForConversation(
  conversationId: string,
): Promise<void> {
  try {
    const presented = await Notifications.getPresentedNotificationsAsync();
    for (const n of presented) {
      const data = n.request.content.data as {
        conversation_id?: string | null;
      };
      if (data?.conversation_id === conversationId) {
        try {
          await Notifications.dismissNotificationAsync(n.request.identifier);
        } catch {
          // تجاهل — إشعار واحد فشل قفله مش لازم يكسر الباقي
        }
      }
    }
  } catch {
    // فشل جلب الإشعارات المعروضة — الشات يفتح عادي
  }
}

/** قنوات إشعارات أندرويد (اهتزاز خفيف + صوت الملف المخصص).
 *  بتتنده عند بدء التطبيق من setupNotificationHandler — لازم
 *  القنوات تكون موجودة على الجهاز قبل ما توصل رسالة بـ channelId،
 *  وإلا أندرويد بيحط الرسالة في قناة افتراضية. القناة الأساسية
 *  بصوت #4 + قناة لكل صوت من العشرة — push-send بيختار القناة
 *  حسب اختيار المستخدم (profiles.notif_sound). */
async function setupNotificationChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    const channels = [
      { id: NOTIFICATION_CHANNEL_ID, sound: DEFAULT_NOTIFICATION_SOUND },
      ...NOTIFICATION_SOUNDS.map((s) => ({
        id: `${NOTIFICATION_CHANNEL_ID}-${s.id}`,
        sound: s.file,
      })),
    ];
    for (const ch of channels) {
      await Notifications.setNotificationChannelAsync(ch.id, {
        name: 'DARKLINK',
        importance: AndroidImportance.HIGH,
        vibrationPattern: [0, 100],
        sound: ch.sound,
      });
    }
  } catch {
    // القناة اختيارية — الإشعارات بتفضل شغالة على القناة الافتراضية
  }
}

/** إعداد سلوك الإشعارات أثناء فتح التطبيق + التنقل عند الضغط عليها */
export function setupNotificationHandler() {
  try {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
      }),
    });
    void registerMessageReplyCategory();
    void setupNotificationChannel();
    // اهتزاز خفيف عند وصول إشعار والتطبيق مفتوح — الصوت في
    // المقدمة بييجي من الـ handler (shouldPlaySound)، فهنا
    // الاهتزاز بس. مفيش اهتزاز لو المفتاح مقفول، أو نوع الإشعار
    // معطّل، أو المحادثة مكتومة.
    Notifications.addNotificationReceivedListener((notification) => {
      void (async () => {
        try {
          if (!(await isNotificationVibrationEnabled())) return;
          const data = notification.request.content.data as {
            type?: string;
            conversation_id?: string | null;
          };
          if (data?.type) {
            try {
              const raw = await AsyncStorage.getItem(NOTIF_PREFS_KEY);
              const disabled = raw ? (JSON.parse(raw) as string[]) : [];
              if (Array.isArray(disabled) && disabled.includes(data.type))
                return;
            } catch {
              // تجاهل — كمّل للاهتزاز
            }
          }
          if (data?.conversation_id) {
            const {
              data: { session },
            } = await supabase.auth.getSession();
            const me = session?.user?.id;
            if (me) {
              const { data: conv } = await supabase
                .from('conversations')
                .select('muted_for')
                .eq('id', data.conversation_id)
                .maybeSingle();
              if (((conv?.muted_for ?? []) as string[]).includes(me)) return;
            }
          }
          await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        } catch {
          // الاهتزاز اختياري — لا نعطّل أي حاجة
        }
      })();
    });
    Notifications.addNotificationResponseReceivedListener((response) => {
      void (async () => {
        const replied = await handleNotificationReply(response);
        if (replied) return;
        if (await handleNotificationMarkRead(response)) return;
        if (await handleNotificationMute(response)) return;
        const data = response.notification.request.content.data as {
          conversation_id?: string | null;
        };
        if (navReady) goToNotification(data);
        else pendingNav = data;
      })();
    });
  } catch {
    // الإشعارات اختيارية — لا نعطّل التطبيق لو فشلت
  }
}

async function currentToken(): Promise<string | null> {
  try {
    if (!Device.isDevice) return null;
    // لا نطلب الإذن تلقائيًا أبدًا هنا — فقط نتحقق من الحالة الحالية.
    // طلب الإذن يتم من شاشة الإشعارات عند ضغط المستخدم، أو مرة واحدة
    // عند أول فتح للرئيسية بعد الدخول (askNotificationPermissionOnce).
    const perm = await Notifications.getPermissionsAsync();
    if (perm.status !== 'granted') return null;
    const projectId = Constants.expoConfig?.extra?.eas?.projectId as
      | string
      | undefined;
    if (!projectId) return null;
    const res = await Notifications.getExpoPushTokenAsync({ projectId });
    return res.data;
  } catch {
    return null;
  }
}

/** طلب إذن الإشعارات صراحةً من المستخدم (من شاشة الإشعارات، أو من
 *  أول فتح للرئيسية بعد الدخول — نافذة النظام بس) */
export async function requestNotificationPermission(): Promise<boolean> {
  try {
    const res = await Notifications.requestPermissionsAsync();
    return res.status === 'granted';
  } catch {
    return false;
  }
}

/** مفتاح "اتسأل مرة واحدة" — بيتمنع إعادة السؤال التلقائي للأبد. */
const NOTIFICATION_PROMPT_KEY = 'darklink:notification-prompt-asked';

/** طلب إذن الإشعارات مرة واحدة عند أول فتح للرئيسية بعد الدخول:
 *  لو الحالة 'undetermined' بيطلع نافذة النظام مرة واحدة بس؛ ولو
 *  ممنوحة بيسجّل توكن الجهاز زي العادي؛ ولو مرفوضة مبيعملش حاجة
 *  (التفعيل اليدوي من شاشة الإشعارات لسه متاح). مفيش شاشة مخصصة
 *  ولا أي واجهة إضافية — نافذة النظام بس. العلامة بتتسجّل قبل
 *  الطلب عشان لو التطبيق اتقفل وسط النافذة ميتسألش تاني. */
export async function askNotificationPermissionOnce(
  userId: string,
): Promise<void> {
  try {
    const asked = await AsyncStorage.getItem(NOTIFICATION_PROMPT_KEY);
    if (asked) return;
    await AsyncStorage.setItem(NOTIFICATION_PROMPT_KEY, '1');
    const perm = await Notifications.getPermissionsAsync();
    if (perm.status === 'undetermined') {
      const granted = await requestNotificationPermission();
      if (granted) await registerPushToken(userId);
    } else if (perm.status === 'granted') {
      await registerPushToken(userId);
    }
    // denied → لا شيء؛ التفعيل اليدوي من شاشة الإشعارات.
  } catch {
    // الإشعارات اختيارية — لا نعطّل الرئيسية لو فشلت
  }
}

/** تسجيل توكن الجهاز الحالي لحساب المستخدم (بعد تسجيل الدخول) */
export async function registerPushToken(userId: string): Promise<void> {
  try {
    const token = await currentToken();
    if (!token) return;
    await supabase.from('push_tokens').upsert(
      {
        user_id: userId,
        token,
        platform: Platform.OS,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,token' },
    );
    // إصلاح دائم للتكرار (بند 45): أي توكن قديم لنفس المستخدم
    // بيتمسح لما توكن جديد يتسجّل — فميفضلش غير توكن الجهاز الحالي.
    try {
      await supabase
        .from('push_tokens')
        .delete()
        .eq('user_id', userId)
        .neq('token', token);
    } catch {
      // تجاهل — التسجيل نفسه نجح
    }
  } catch {
    // الإشعارات اختيارية — لا نعطّل التطبيق لو فشلت
  }
}

/** حذف توكن هذا الجهاز عند تسجيل الخروج */
export async function unregisterPushToken(userId: string): Promise<void> {
  try {
    const token = await currentToken();
    if (!token) return;
    await supabase
      .from('push_tokens')
      .delete()
      .eq('user_id', userId)
      .eq('token', token);
  } catch {
    // تجاهل
  }
}
