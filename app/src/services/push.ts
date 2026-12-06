import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { supabase } from '../lib/supabase';
import { sendTextMessage } from './chat';

// فئة إشعارات الرسائل النصية: زر "رد" بحقل نص — الرد من ستارة
// الإشعارات دون فتح التطبيق (opensAppToForeground: false).
// تُسجَّل في setupNotificationHandler؛ والـ Edge Function push-send
// يرسل categoryId: 'darklinkmessage' مع إشعارات new_message فقط.
// ملحوظة: الاسم بدون شرطة — Expo تحذر أن '-' أو ':' في معرّف الفئة
// قد يمنع ظهور أزرارها على أندرويد.
const MESSAGE_CATEGORY_ID = 'darklinkmessage';
const REPLY_ACTION_ID = 'reply';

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
    Notifications.addNotificationResponseReceivedListener((response) => {
      void (async () => {
        const replied = await handleNotificationReply(response);
        if (replied) return;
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
