import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Haptics from 'expo-haptics';
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { AndroidImportance } from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { supabase } from '../lib/supabase';
import { fetchMessages, markMessagesDelivered, sendTextMessage } from './chat';
import { readChatCache, writeChatCache } from '../lib/chat/chatMessageCache';
import { logError } from './errorLog';
import i18n from '../i18n';

// فئة إشعارات الرسائل النصية: زر "رد" بحقل نص — الرد من ستارة
// الإشعارات دون فتح التطبيق (opensAppToForeground: false).
// تُسجَّل في setupNotificationHandler؛ والـ Edge Function push-send
// يرسل categoryId: 'darklinkmessage' مع إشعارات new_message فقط.
// ملحوظة: الاسم بدون شرطة — Expo تحذر أن '-' أو ':' في معرّف الفئة
// قد يمنع ظهور أزرارها على أندرويد.
const MESSAGE_CATEGORY_ID = 'darklinkmessage';
const REPLY_ACTION_ID = 'reply';
const BACKGROUND_NOTIFICATION_TASK = 'darklink-background-notification';

interface NotificationReplyData {
  conversation_id?: string | null;
  recipient_id?: string | null;
  user_id?: string | null;
  target_user_id?: string | null;
  message_id?: string | null;
}

function stableReplyClientId(
  notificationId: string,
  conversationId: string,
  messageId: string | null | undefined,
  replyText: string,
): string {
  // نفس ضغطة الرد لو اتعالجت مرتين (مستمع + خلفية/فتح بارد)
  // تطلع نفس client_id فالخادم يمنع التكرار، ونص مختلف يطلع
  // معرّف مختلف فالرد التاني المقصود ما يضيعش.
  const seed = `${notificationId}|${conversationId}|${messageId ?? ''}|${replyText}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < seed.length; i++) {
    const code = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = Math.imul(h2 + code, 0x85ebca6b) >>> 0;
  }
  return `notif-reply-${h1.toString(36)}${h2.toString(36)}`;
}

/** إرسال رد الإشعار فعليًا — مشترك بين المستمع العادي ومهمة
 *  الخلفية. بيرجع true بس لو الرسالة اتبعتت فعلًا؛ مربوط بالحساب
 *  المستلم لو الإشعار شايله، وبمشاركة الحساب الحالي في المحادثة
 *  في كل الأحوال، فإشعار قديم لحساب سابق ما يبعتش من حساب تاني. */
async function sendNotificationReply(
  data: NotificationReplyData,
  replyText: string,
  notificationId: string,
): Promise<boolean> {
  try {
    const conversationId = data.conversation_id;
    if (!conversationId || !replyText.trim()) return false;
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const me = session?.user?.id;
    if (!me) return false;
    const recipient =
      data.recipient_id ?? data.target_user_id ?? data.user_id ?? null;
    if (recipient && recipient !== me) return false;
    const { data: conv, error } = await supabase
      .from('conversations')
      .select('user_a,user_b')
      .eq('id', conversationId)
      .maybeSingle();
    if (error || !conv) return false;
    if (conv.user_a !== me && conv.user_b !== me) return false;
    const sent = await sendTextMessage(
      conversationId,
      me,
      replyText,
      null,
      null,
      stableReplyClientId(
        notificationId,
        conversationId,
        data.message_id,
        replyText.trim(),
      ),
    );
    return !!sent;
  } catch {
    return false;
  }
}

// مهمة خلفية: على أندرويد بتشتغل عند دوسة زر الرد حتى والتطبيق
// مقفول تمامًا — كده يقدر يرد على كذا شخص من الستارة من غير ما
// يفتح التطبيق. كل محادثة إشعارها لوحده (threadId = المحادثة في
// push-send) فالرد بيروح لصاحبه الصح.
if (Platform.OS !== 'web') {
  try {
    TaskManager.defineTask<Notifications.NotificationTaskPayload>(
      BACKGROUND_NOTIFICATION_TASK,
      async ({ data, error }) => {
        if (error || !data || !('actionIdentifier' in data)) {
          // وصول إشعار رسالة والتطبيق مقفول/خلفية = الجهاز استلم
          // فعلًا والنت مفتوح: علّم الوصول خادميًا فالمرسل يشوف
          // علامتين، وامسح أي إشعار قديم لنفس المحادثة من الستارة
          // (يبقى الجديد بس).
          const notif = (
            data as { notification?: Notifications.Notification } | null
          )?.notification;
          const d = notif?.request.content.data as
            | { conversation_id?: string | null }
            | undefined;
          if (d?.conversation_id) {
            await markMessagesDelivered(d.conversation_id);
            await dismissOlderForConversation(
              d.conversation_id,
              notif?.request.identifier,
            );
          }
          await updateGroupSummary();
          return Notifications.BackgroundNotificationTaskResult.NoData;
        }
        const response = data as Notifications.NotificationResponse;
        const replyText = response.userText?.trim();
        const replyData = response.notification.request.content
          .data as NotificationReplyData;
        if (
          response.actionIdentifier !== REPLY_ACTION_ID ||
          !replyText ||
          !replyData?.conversation_id
        ) {
          return Notifications.BackgroundNotificationTaskResult.NoData;
        }
        const sent = await sendNotificationReply(
          replyData,
          replyText,
          response.notification.request.identifier,
        );
        if (sent) {
          try {
            await Notifications.dismissNotificationAsync(
              response.notification.request.identifier,
            );
          } catch {
            // الرد وصل — بقاء الإشعار مش مشكلة
          }
          await updateGroupSummary();
          return Notifications.BackgroundNotificationTaskResult.NewData;
        }
        return Notifications.BackgroundNotificationTaskResult.Failed;
      },
    );
    void Notifications.registerTaskAsync(BACKGROUND_NOTIFICATION_TASK).catch(
      () => {},
    );
  } catch {
    // الخلفية اختيارية — المستمع العادي لسه شغال والتطبيق مفتوح
  }
}

/** قناة إشعارات أندرويد الأساسية — معرّف جديد عشان الإعدادات تطبق
 *  على الأجهزة المثبّت عليها التطبيق أصلًا (أندرويد بيحفظ إعدادات
 *  القناة من أول تثبيت، فتعديل قناة قديمة مكنش هيطبق). القناة دي
 *  بصوت الافتراضي #7 «بلبل»؛ وكل صوت من السبعة ليه قناة خاصة بيه
 *  (NOTIFICATION_CHANNEL_ID + رقم الصوت) — push-send بيختار
 *  القناة حسب اختيار المستخدم (profiles.notif_sound). */
export const NOTIFICATION_CHANNEL_ID = 'darklink-notifications';

/** أصوات الإشعارات السبعة — ملفات .wav محزومة مع التطبيق
 *  (app/assets/sounds/). الـ .wav مش الـ .mp3 عشان iOS مبيشغّلش
 *  mp3 كصوت إشعار (لازم wav/caf/aiff)؛ وأندرويد بيشغّل الاتنين.
 *  الافتراضي #7 «بلبل». أسماء العرض في locales
 *  (settings.notifSound<id>). الأصوات 4/5/6 اتشالت نهائيًا
 *  بقرار Alex (2026-12-12) — أي اختيار محفوظ ليها بيقع
 *  بأمان على الافتراضي في notificationSoundByFile. */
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
export const DEFAULT_NOTIFICATION_SOUND = 'sound_7_bird.wav';

/** الصوت من اسم الملف — أي قيمة برّه القايمة (ومنها اختيار
 *  محفوظ لصوت اتشال) بترجع للافتراضي #1 من غير انهيار. */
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
 *  بيقراه). الغياب = الافتراضي #7 «بلبل». */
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
 *  بيه). الصوت شغال دايمًا — مفيش إيقاف، اختيار بس.
 *  إعداد صادق: لو الخادم رفض/ما حدّثش صف، المحلي يرجع للقديم
 *  والدالة ترجع false عشان الواجهة ترجع وتنبّه — ما يبانش محفوظ
 *  وهو مش محفوظ (push-send بيقرأ الخادم). */
export async function setNotificationSound(
  file: string,
  userId?: string,
): Promise<boolean> {
  const valid = notificationSoundByFile(file).file;
  const prev = await getNotificationSound();
  try {
    await AsyncStorage.setItem(NOTIF_SOUND_KEY, valid);
  } catch {
    return false;
  }
  if (userId) {
    try {
      const { data, error } = await supabase
        .from('profiles')
        .update({ notif_sound: valid })
        .eq('id', userId)
        .select('id');
      if (error || !data?.length) throw error ?? new Error('no row updated');
    } catch {
      try {
        await AsyncStorage.setItem(NOTIF_SOUND_KEY, prev);
      } catch {
        // المحلي القديم يفضل على الأقل في الواجهة
      }
      return false;
    }
  }
  return true;
}

/** مفتاح الاهتزاز — AsyncStorage محلي للجهاز بس (مش على الخادم).
 *  الغياب = شغال (الافتراضي). */
const NOTIF_VIBRATE_KEY = 'darklink:notif-vibrate';
/** مفتاح تفضيلات أنواع الإشعارات (الأنواع المعطّلة محليًا) —
 *  المصدر الوحيد، settings.tsx بيستورده من هنا. */
export const NOTIF_PREFS_KEY = 'darklink:notif-prefs';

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
): Promise<boolean> {
  try {
    await AsyncStorage.setItem(NOTIF_VIBRATE_KEY, v ? '1' : '0');
    return true;
  } catch {
    return false;
  }
}

// التنقل من الإشعارات لا يعمل قبل اكتمال تحميل التطبيق — نؤجله حتى الجاهزية
let navReady = false;
let pendingNav: { conversation_id?: string | null } | null = null;
// منع معالجة نفس الضغطة مرتين (المستمع + آخر استجابة عند الفتح البارد)
const handledResponses = new Set<string>();

export function setNavReady() {
  navReady = true;
  if (pendingNav) {
    const p = pendingNav;
    pendingNav = null;
    // مهلة قصيرة لتركيب شجرة التنقل/بوابة الدخول قبل الدفع للشات
    setTimeout(() => goToNotification(p), 350);
  }
}

async function handleNotificationTap(
  response: Notifications.NotificationResponse,
) {
  const key = `${response.notification.request.identifier}:${response.actionIdentifier}`;
  if (handledResponses.has(key)) return;
  handledResponses.add(key);
  if (handledResponses.size > 200) {
    const oldest = handledResponses.values().next().value;
    if (oldest) handledResponses.delete(oldest);
  }
  const replied = await handleNotificationReply(response);
  if (replied) return;
  const data = response.notification.request.content.data as {
    conversation_id?: string | null;
  };
  if (navReady) goToNotification(data);
  else pendingNav = data;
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
export async function registerMessageReplyCategory(): Promise<void> {
  // العناوين لازم تكون نصوص حقيقية: التسجيل كان بيحصل قبل اكتمال
  // initI18n فـ i18n.t بترجع المفتاح نفسه («misc.reply») أو فاضي،
  // والفئة تتخزن بعناوين بايظة. أي عنوان مش مترجم يقع على العربي.
  const title = (key: string, fallback: string) => {
    const v = i18n.t(key);
    return v && v !== key ? v : fallback;
  };
  try {
    await Notifications.setNotificationCategoryAsync(MESSAGE_CATEGORY_ID, [
      {
        identifier: REPLY_ACTION_ID,
        buttonTitle: title('misc.reply', 'رد'),
        textInput: {
          submitButtonTitle: title('common.send', 'إرسال'),
          placeholder: title('misc.writeReply', 'اكتب ردك...'),
        },
        options: { opensAppToForeground: false },
      },
    ]);
    // تحقق إن الفئة اتخزنت فعلًا على الجهاز — الفشل الصامت هنا
    // كان بيخلي زر الرد ما يظهرش من غير أي أثر في السجلات.
    const cats = await Notifications.getNotificationCategoriesAsync();
    if (!cats.some((c) => c.identifier === MESSAGE_CATEGORY_ID)) {
      throw new Error('reply category not stored on device');
    }
  } catch (e) {
    void logError(e, 'push/reply-category');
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
  const data = response.notification.request.content
    .data as NotificationReplyData;
  if (data?.conversation_id) {
    try {
      if (
        await sendNotificationReply(
          data,
          replyText,
          response.notification.request.identifier,
        )
      ) {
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
const SUMMARY_NOTIFICATION_ID = 'darklink-message-summary';

/** إشعار واحد لكل محادثة في الستارة: أي إشعار قديم لنفس المحادثة
 *  يتمسح لما يوصل جديد (الخادم بيبعت tag/collapseId بنفس المعنى،
 *  وده بيغطي الإشعارات القديمة اللي وصلت قبل التعديل). */
export async function dismissOlderForConversation(
  conversationId: string,
  keepIdentifier?: string,
): Promise<void> {
  try {
    const presented = await Notifications.getPresentedNotificationsAsync();
    for (const n of presented) {
      const d = n.request.content.data as {
        conversation_id?: string | null;
      };
      if (
        d?.conversation_id === conversationId &&
        n.request.identifier !== keepIdentifier
      ) {
        await Notifications.dismissNotificationAsync(
          n.request.identifier,
        ).catch(() => {});
      }
    }
  } catch {
    // تجميلي — فشله ما يكسرش الإشعار الجديد
  }
}

/** ملخص الستارة زي واتساب: «DARKLINK • X رسالة من Y محادثات»
 *  فوق، وكل محادثة إشعارها لوحده بزر الرد بتاعها تحت الملخص.
 *  بيتحسب من الإشعارات المعروضة فعلًا وبيتحدث مع كل رسالة/رد/فتح
 *  شات، وبيختفي لو فضل إشعار واحد أو أقل. */
export async function updateGroupSummary(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    const presented = await Notifications.getPresentedNotificationsAsync();
    const msgs = presented.filter((n) => {
      const d = n.request.content.data as {
        conversation_id?: string | null;
        type?: string;
      };
      return !!d?.conversation_id && d.type !== 'summary';
    });
    const convs = new Set(
      msgs.map(
        (n) =>
          (n.request.content.data as { conversation_id?: string })
            .conversation_id,
      ),
    );
    // الملخص يظهر بس لما يكون فيه أكتر من محادثة — محادثة واحدة
    // إشعارها لوحده كفاية، والملخص فوقه كان بيبان كإشعار مكرر.
    if (convs.size < 2) {
      await Notifications.dismissNotificationAsync(
        SUMMARY_NOTIFICATION_ID,
      ).catch(() => {});
      return;
    }
    const ar = !i18n.language?.startsWith('en');
    await Notifications.scheduleNotificationAsync({
      identifier: SUMMARY_NOTIFICATION_ID,
      content: {
        title: 'DARKLINK',
        body: ar
          ? `${msgs.length} رسالة من ${convs.size} محادثات`
          : `${msgs.length} messages from ${convs.size} chats`,
        data: { type: 'summary' },
        sound: false,
      },
      trigger: null,
    });
  } catch {
    // الملخص تجميلي — فشله ما يكسرش الإشعارات نفسها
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
  void updateGroupSummary();
}

/** قنوات إشعارات أندرويد (اهتزاز خفيف + صوت الملف المخصص).
 *  بتتنده عند بدء التطبيق من setupNotificationHandler — لازم
 *  القنوات تكون موجودة على الجهاز قبل ما توصل رسالة بـ channelId،
 *  وإلا أندرويد بيحط الرسالة في قناة افتراضية. القناة الأساسية
 *  بصوت #1 + قناة لكل صوت من السبعة — push-send بيختار القناة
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
      const recvData = notification.request.content.data as {
        type?: string;
        conversation_id?: string | null;
      };
      if (recvData?.conversation_id) {
        // الجهاز استلم والنت مفتوح: علّم الوصول (علامتين عند
        // المرسل) وامسح القديم من نفس المحادثة — الجديد بس يفضل.
        void markMessagesDelivered(recvData.conversation_id);
        void dismissOlderForConversation(
          recvData.conversation_id,
          notification.request.identifier,
        ).then(() => updateGroupSummary());
      } else if (recvData?.type !== 'summary') {
        void updateGroupSummary();
      }
      // تجهيز الشات قبل ما يفتحه: الرسالة الجديدة تتجاب وتتحفظ في
      // كاش المحادثة لحظة وصول الإشعار، فأول ما يدخل من الإشعار
      // يلاقيها موجودة فورًا من غير انتظار الشبكة.
      void (async () => {
        try {
          const data = notification.request.content.data as {
            conversation_id?: string | null;
          };
          if (!data?.conversation_id) return;
          const {
            data: { session },
          } = await supabase.auth.getSession();
          const me = session?.user?.id;
          if (!me) return;
          const [msgs, cached] = await Promise.all([
            fetchMessages(data.conversation_id, me),
            readChatCache(me, data.conversation_id),
          ]);
          if (!msgs.length) return;
          const hidden = new Set(cached?.hiddenIds ?? []);
          await writeChatCache(me, data.conversation_id, {
            messages: msgs.filter((m) => !hidden.has(m.id)),
            other: cached?.other ?? null,
            otherId: cached?.otherId ?? null,
            reactions: cached?.reactions ?? {},
            hiddenIds: cached?.hiddenIds ?? [],
          });
        } catch {
          // التجهيز اختياري — الفتح العادي بيجلب زي ما هو
        }
      })();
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
      void handleNotificationTap(response);
    });
    // الفتح البارد: ضغطة الإشعار اللي فتحت التطبيق من الصفر قد
    // لا توصل للمستمع — آخر استجابة محفوظة هي الطريق المضمون.
    void Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (response) void handleNotificationTap(response);
      })
      .catch(() => {});
  } catch {
    // الإشعارات اختيارية — لا نعطّل التطبيق لو فشلت
  }
}

/** نتيجة تسجيل التوكن: registered اتسجّل، unavailable مفيش إذن/
 *  جهاز/مشروع (مش فشل)، failed فشل حقيقي لازم يبان ويتسجّل. */
export type PushRegisterResult = 'registered' | 'unavailable' | 'failed';

async function currentToken(): Promise<{ token: string | null; failed: boolean }> {
  try {
    if (!Device.isDevice) return { token: null, failed: false };
    // لا نطلب الإذن تلقائيًا أبدًا هنا — فقط نتحقق من الحالة الحالية.
    // طلب الإذن يتم من شاشة الإشعارات عند ضغط المستخدم، أو مرة واحدة
    // عند أول فتح للرئيسية بعد الدخول (askNotificationPermissionOnce).
    const perm = await Notifications.getPermissionsAsync();
    if (perm.status !== 'granted') return { token: null, failed: false };
    const projectId = Constants.expoConfig?.extra?.eas?.projectId as
      | string
      | undefined;
    if (!projectId) {
      void logError(new Error('push: missing eas projectId'), 'push/token');
      return { token: null, failed: true };
    }
    const res = await Notifications.getExpoPushTokenAsync({ projectId });
    return { token: res.data, failed: false };
  } catch (e) {
    void logError(e, 'push/token');
    return { token: null, failed: true };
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

/** مفتاح "اتسأل مرة واحدة" — بيتمنع إعادة السؤال التلقائي للأبد.
 *  v2: المفتاح القديم كان بيتسجّل قبل الطلب نفسه، فتثبيتات موجودة
 *  اتعلمت «اتسألت» من غير ما نافذة النظام تظهر فعليًا (أو التطبيق
 *  اتقفل وسطها) وفضلت من غير إذن ومفيش سؤال تاني. المفتاح الجديد
 *  بيدي كل تثبيت سؤالًا تلقائيًا واحدًا حقيقيًا عند أول فتح للرئيسية
 *  بعد الدخول — بشرط الحالة لسه 'undetermined'؛ المرفوض صراحةً
 *  ما بيتسألش تاني أبدًا. */
const NOTIFICATION_PROMPT_KEY = 'darklink:notification-prompt-asked-v2';

/** إذن الإشعارات ممنوح حاليًا؟ (لإخفاء زر التفعيل اليدوي لما
 *  الإذن موجود أصلًا — التفعيل التلقائي عند أول فتح هو الأصل). */
export async function isNotificationPermissionGranted(): Promise<boolean> {
  try {
    if (Platform.OS === 'web') return true;
    const perm = await Notifications.getPermissionsAsync();
    return perm.status === 'granted';
  } catch {
    return false;
  }
}

// حارس تزامن: الرئيسية ممكن تنده مرتين (إعادة تركيب/تبديل حساب)
// والنافذة ما تطلعش مرتين فوق بعض.
let notificationPromptInFlight = false;

/** طلب إذن الإشعارات مرة واحدة عند أول فتح للرئيسية بعد الدخول:
 *  لو الحالة 'undetermined' بيطلع نافذة النظام مرة واحدة بس؛ ولو
 *  ممنوحة بيسجّل توكن الجهاز وفئة الرد؛ ولو مرفوضة مبيعملش حاجة
 *  (التفعيل اليدوي من شاشة الإشعارات لسه متاح). مفيش شاشة مخصصة
 *  ولا أي واجهة إضافية — نافذة النظام بس. العلامة بتتسجّل بعد ما
 *  الطلب يخلص فعلًا، ففشل/قفل وسط النافذة ما بيحرقش الفرصة. */
export async function askNotificationPermissionOnce(
  userId: string,
): Promise<void> {
  if (Platform.OS === 'web' || notificationPromptInFlight) return;
  notificationPromptInFlight = true;
  try {
    const asked = await AsyncStorage.getItem(NOTIFICATION_PROMPT_KEY);
    if (asked) return;
    const perm = await Notifications.getPermissionsAsync();
    if (perm.status === 'granted') {
      await AsyncStorage.setItem(NOTIFICATION_PROMPT_KEY, '1');
      await registerMessageReplyCategory();
      await registerPushToken(userId);
      return;
    }
    if (perm.status !== 'undetermined' || !perm.canAskAgain) {
      // مرفوض صراحةً (أو النظام مانع السؤال) — احترام كامل،
      // مفيش إلحاح كل فتح؛ اليدوي من شاشة الإشعارات بس.
      await AsyncStorage.setItem(NOTIFICATION_PROMPT_KEY, '1');
      return;
    }
    // أندرويد 13+: نافذة الإذن ما بتظهرش قبل إنشاء قناة إشعارات
    // واحدة على الأقل — نضمن القنوات قبل الطلب مش بعده.
    await setupNotificationChannel();
    const res = await Notifications.requestPermissionsAsync();
    await AsyncStorage.setItem(NOTIFICATION_PROMPT_KEY, '1');
    if (res.status === 'granted') {
      await registerMessageReplyCategory();
      await registerPushToken(userId);
    }
    // رفض دلوقتي → العلامة اتسجلت، مفيش سؤال تلقائي تاني.
  } catch {
    // الإشعارات اختيارية — لا نعطّل الرئيسية لو فشلت، والعلامة
    // ما اتسجلتش فالفرصة تفضل لفتح جاي.
  } finally {
    notificationPromptInFlight = false;
  }
}

/** تسجيل توكن الجهاز الحالي لحساب المستخدم (بعد تسجيل الدخول).
 *  الفشل مش صامت: بيتسجّل في error_logs (باين في الأدمن) والنتيجة
 *  بترجع للمستدعي عشان الواجهة تنبّه لو المستخدم طلب التفعيل بنفسه.
 *  ملحوظة: upsert بيرجع error مش بيرمي — كان بيتجاهل قبل كده. */
export async function registerPushToken(
  userId: string,
): Promise<PushRegisterResult> {
  try {
    // فئة الرد والقنوات لازم تتسجل على الجهاز قبل التوكن نفسه،
    // وإلا أول إشعار ممكن يوصل قبل ما زر الرد يبقى معروف للنظام.
    await registerMessageReplyCategory();
    await setupNotificationChannel();
    const cur = await currentToken();
    if (!cur.token) return cur.failed ? 'failed' : 'unavailable';
    const { error } = await supabase.from('push_tokens').upsert(
      {
        user_id: userId,
        token: cur.token,
        platform: Platform.OS,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,token' },
    );
    if (error) throw error;
    return 'registered';
  } catch (e) {
    void logError(e, 'push/register');
    return 'failed';
  }
}

/** حذف توكن هذا الجهاز عند تسجيل الخروج */
export async function unregisterPushToken(userId: string): Promise<void> {
  try {
    const cur = await currentToken();
    if (!cur.token) return;
    const { error } = await supabase
      .from('push_tokens')
      .delete()
      .eq('user_id', userId)
      .eq('token', cur.token);
    if (error) throw error;
  } catch (e) {
    // الخروج ما يتعطّلش، بس الفشل يتسجّل — توكن قديم ممكن يفضل
    // يستقبل إشعارات الحساب الخارج على الجهاز ده.
    void logError(e, 'push/unregister');
  }
}
