import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import * as Linking from 'expo-linking';
import { supabase } from '../lib/supabase';

// تأكيد البريد عندنا بلينك (مش كود): الخطة المجانية في Supabase لا تسمح
// بتعديل قوالب الإيميل مع المرسل الافتراضي، فاخترنا تدفق اللينك (قرار Alex 2026-11-24).
// اللينك يفتح auth-callback (عنوان ويب على المتصفح، وعنوان التطبيق على الموبايل)
// ونكمل الجلسة من هناك.
// الخطأ بيرجع بمفتاح ترجمة بس — نص الخادم الإنجليزي الخام
// ما يوصلش للواجهة أبدًا (كان بيظهر تحت الرسالة العربية).
export type AuthResult =
  | { ok: true; needsConfirm: boolean }
  | { ok: false; errorKey: string };

export type AuthLinkIntent = 'signup' | 'recovery';
export type LinkResult =
  | { ok: true; intent: AuthLinkIntent }
  | { ok: false; errorKey: string };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const isValidEmail = (e: string) => EMAIL_RE.test(e.trim());

const INTENT_KEY = 'darklink.authLinkIntent';

// على الويب لازم اللينك يبقى عنوان https عادي — عنوان التطبيق
// (darklink://...) المتصفح مش بيعرف يفتحه، فاللينك كان بيضيع.
export const authCallbackUrl = () => {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    return `${window.location.origin}/auth-callback`;
  }
  return Linking.createURL('auth-callback');
};

async function setIntent(intent: AuthLinkIntent): Promise<void> {
  try {
    await AsyncStorage.setItem(INTENT_KEY, intent);
  } catch {
    // التخزين اختياري هنا — أسوأ حالة نتعامل مع اللينك كتأكيد حساب
  }
}

async function getIntent(): Promise<AuthLinkIntent> {
  try {
    const v = await AsyncStorage.getItem(INTENT_KEY);
    return v === 'recovery' ? 'recovery' : 'signup';
  } catch {
    return 'signup';
  }
}

/**
 * تحويل خطأ الخادم لمفتاح ترجمة ودود بلغة التطبيق — أي خطأ
 * مش معروف بيقع على رسالة عامة، ونص الخادم نفسه ما بيظهرش.
 */
function mapError(error: { message?: string; code?: string } | string): string {
  const message = typeof error === 'string' ? error : (error.message ?? '');
  const code = typeof error === 'string' ? '' : (error.code ?? '');
  const m = `${code} ${message}`.toLowerCase();
  if (m.includes('invalid login credentials') || m.includes('invalid_credentials'))
    return 'auth.invalidCredentials';
  if (m.includes('email not confirmed') || m.includes('email_not_confirmed'))
    return 'auth.emailNotConfirmed';
  if (
    m.includes('already registered') ||
    m.includes('already been registered') ||
    m.includes('user_already_exists') ||
    m.includes('email_exists')
  )
    return 'auth.emailInUse';
  if (m.includes('weak_password') || m.includes('password should be') || m.includes('password is too weak'))
    return 'auth.weakPassword';
  if (m.includes('same_password') || m.includes('should be different from the old'))
    return 'auth.samePassword';
  if (m.includes('signup_disabled') || m.includes('signups not allowed'))
    return 'auth.signupsDisabled';
  if (m.includes('captcha')) return 'auth.captchaRequired';
  if (
    m.includes('rate limit') ||
    m.includes('rate_limit') ||
    m.includes('too many') ||
    m.includes('over_email_send') ||
    m.includes('over_request')
  )
    return 'auth.tooManyAttempts';
  if (
    m.includes('network') ||
    m.includes('fetch') ||
    m.includes('failed to fetch') ||
    m.includes('timeout') ||
    m.includes('timed out')
  )
    return 'auth.networkError';
  if (m.includes('invalid email') || m.includes('email_address_invalid'))
    return 'auth.invalidEmail';
  if (
    m.includes('token') ||
    m.includes('otp') ||
    m.includes('expired') ||
    m.includes('session') ||
    m.includes('invalid link') ||
    m.includes('code verifier')
  )
    return 'auth.invalidLink';
  return 'auth.genericError';
}

/** إنشاء حساب ببريد + كلمة مرور — يبعت لينك تفعيل للبريد لو التأكيد مفعّل */
export async function signUp(
  email: string,
  password: string,
  captchaToken?: string | null,
): Promise<AuthResult> {
  await setIntent('signup');
  const { data, error } = await supabase.auth.signUp({
    email: email.trim(),
    password,
    options: {
      emailRedirectTo: authCallbackUrl(),
      captchaToken: captchaToken ?? undefined,
    },
  });
  if (error) return { ok: false, errorKey: mapError(error) };
  // جلسة فورية = تأكيد البريد غير مفعّل في المشروع؛ غير كده نستنى اللينك
  return { ok: true, needsConfirm: !data.session };
}

export async function signIn(
  email: string,
  password: string,
  captchaToken?: string | null,
): Promise<AuthResult> {
  const { error } = await supabase.auth.signInWithPassword({
    email: email.trim(),
    password,
    options: { captchaToken: captchaToken ?? undefined },
  });
  if (error) return { ok: false, errorKey: mapError(error) };
  return { ok: true, needsConfirm: false };
}

/** إعادة إرسال لينك التفعيل — الفشل يرجع كنتيجة، مش بيتدفن */
export async function resendConfirmation(
  email: string,
  captchaToken?: string | null,
): Promise<AuthResult> {
  await setIntent('signup');
  const { error } = await supabase.auth.resend({
    type: 'signup',
    email: email.trim(),
    options: {
      emailRedirectTo: authCallbackUrl(),
      captchaToken: captchaToken ?? undefined,
    },
  });
  if (error) return { ok: false, errorKey: mapError(error) };
  return { ok: true, needsConfirm: true };
}

/** طلب لينك استعادة كلمة المرور */
export async function requestPasswordReset(
  email: string,
  captchaToken?: string | null,
): Promise<AuthResult> {
  await setIntent('recovery');
  const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
    redirectTo: authCallbackUrl(),
    captchaToken: captchaToken ?? undefined,
  });
  if (error) return { ok: false, errorKey: mapError(error) };
  return { ok: true, needsConfirm: true };
}

export async function setNewPassword(password: string): Promise<AuthResult> {
  const { error } = await supabase.auth.updateUser({ password });
  if (error) return { ok: false, errorKey: mapError(error) };
  return { ok: true, needsConfirm: false };
}

// الخروج من AuthContext.signOut بس — هو اللي بينضّف محلي الحساب
// ويلغي توكن الإشعارات؛ نسخة بلا تنظيف هنا كانت باب تسرب لو اتندهت.

function parseUrlParams(url: string): Record<string, string> {
  const out: Record<string, string> = {};
  const collect = (s: string) => {
    for (const pair of s.split('&')) {
      if (!pair) continue;
      const i = pair.indexOf('=');
      const k = i >= 0 ? pair.slice(0, i) : pair;
      const v = i >= 0 ? pair.slice(i + 1) : '';
      try {
        out[decodeURIComponent(k)] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  };
  const q = url.split('?')[1]?.split('#')[0];
  if (q) collect(q);
  const h = url.split('#')[1];
  if (h) collect(h);
  return out;
}

/**
 * معالجة لينك الإيميل (تفعيل أو استعادة) بأي صورة يرجع بيها من Supabase:
 * PKCE (?code=) أو token_hash أو جلسة مباشرة في الـ hash.
 */
export async function handleAuthLink(url: string): Promise<LinkResult> {
  const params = parseUrlParams(url);
  if (params.error || params.error_description) {
    return { ok: false, errorKey: 'auth.invalidLink' };
  }
  const intent: AuthLinkIntent =
    params.type === 'recovery' || params.type === 'signup'
      ? (params.type as AuthLinkIntent)
      : await getIntent();
  try {
    if (params.code) {
      const { error } = await supabase.auth.exchangeCodeForSession(params.code);
      if (error) throw error;
    } else if (params.token_hash && params.type) {
      const { error } = await supabase.auth.verifyOtp({
        token_hash: params.token_hash,
        type: params.type as 'signup' | 'recovery',
      });
      if (error) throw error;
    } else if (params.access_token && params.refresh_token) {
      const { error } = await supabase.auth.setSession({
        access_token: params.access_token,
        refresh_token: params.refresh_token,
      });
      if (error) throw error;
    } else {
      // رابط بلا بيانات مصادقة مش نجاح لمجرد إن فيه جلسة قائمة —
      // الجلسة دي ممكن تكون لحساب تاني خالص.
      return { ok: false, errorKey: 'auth.invalidLink' };
    }
  } catch (e) {
    // فشل التبادل = رابط غير صالح؛ جلسة قائمة لا تثبت إن الرابط
    // ده بتاع صاحبها، فممنوع قبولها كنجاح.
    return {
      ok: false,
      errorKey: mapError(e instanceof Error ? e : ''),
    };
  }
  return { ok: true, intent };
}
