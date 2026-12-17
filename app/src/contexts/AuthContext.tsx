import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Session } from '@supabase/supabase-js';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import type { Profile } from '../lib/types';
import {
  clearDecryptedMediaCache,
  ensureMyDevice,
  ensureMyKeypair,
  purgeE2EEMemory,
} from '../lib/e2ee';
import { fetchMyProfileResult } from '../services/profile';
import { registerPushToken, unregisterPushToken } from '../services/push';
import { logError } from '../services/errorLog';
import { withTimeout } from '../lib/withTimeout';

/** مسح طابور الرسايل المعلّقة لحساب خرج/اتبدّل — استيراد ديناميكي
 *  عشان ما ندخّلش خدمة الشات في مسار بدء المصادقة ولا نعمل دورة. */
async function clearOutbox(userId: string): Promise<void> {
  try {
    const { clearOutboxForUser } = await import('../lib/outbox');
    await clearOutboxForUser(userId);
  } catch (e) {
    void logError(e, 'auth/clear-outbox');
  }
}

/** مهلة تحميل الجلسة/الملف عند الفتح — بعدها حالة خطأ + إعادة
 *  محاولة بدل هيكل أبدي لو الشبكة واقفة. */
const SESSION_TIMEOUT_MS = 12_000;

/** آخر ملف معروف للمستخدم، محفوظ محليًا — احتياطي لبوابة إكمال
 *  البيانات: لو جلب الملف فشل/اتأخر، البوابة بتستخدم تاريخ الميلاد
 *  المحفوظ هنا بدل ما تحوّل المستخدم لصفحة إكمال البيانات كل مرة. */
export const CACHED_PROFILE_KEY = 'darklink:cached-profile';

export async function getCachedProfile(): Promise<Profile | null> {
  try {
    const raw = await AsyncStorage.getItem(CACHED_PROFILE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as Profile;
  } catch {
    return null;
  }
}

async function cacheProfile(p: Profile | null): Promise<void> {
  try {
    if (p) await AsyncStorage.setItem(CACHED_PROFILE_KEY, JSON.stringify(p));
    else await AsyncStorage.removeItem(CACHED_PROFILE_KEY);
  } catch {
    // التخزين المحلي فشل — مش حاجب؛ الجلب من السيرفر هو الأساس.
  }
}

interface AuthState {
  session: Session | null;
  profile: Profile | null;
  loading: boolean;
  /** تحميل الجلسة نفسه فشل/اتأخر عن المهلة — شاشة خطأ + إعادة محاولة */
  sessionError: boolean;
  /** إعادة تحميل الجلسة من الصفر (بعد sessionError) */
  retrySession: () => Promise<void>;
  /** آخر جلب للملف فشل (شبكة/قاعدة) — غير "مفيش ملف أصلًا" */
  profileError: boolean;
  /** حساب موقوف من الإدارة — يُعرض بدل الطرد الصامت (شاشة /suspended) */
  suspended: { reason: string | null; expiresAt: string | null } | null;
  /** معرّف المستخدم للإرسال/الكتابة — معرّف الملف */
  activeIdentityId: string;
  /** كل معرّفاتي — لفحص "دي رسالتي؟" */
  identityIds: string[];
  /** true لو المعرّف ده أنا */
  isMyIdentityId: (id: string | null | undefined) => boolean;
  /** بترجع true لو الجلب نجح — عشان المتصل مينتقلش غير بعد نجاح التحديث */
  refreshProfile: () => Promise<boolean>;
  signOut: () => Promise<void>;
}

const Ctx = createContext<AuthState>({
  session: null,
  profile: null,
  loading: true,
  sessionError: false,
  retrySession: async () => {},
  profileError: false,
  suspended: null,
  activeIdentityId: '',
  identityIds: [],
  isMyIdentityId: () => false,
  refreshProfile: async () => false,
  signOut: async () => {},
});

export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [sessionError, setSessionError] = useState(false);
  /** جيل الجلب الحالي — نتيجة جلب قديم (حساب اتبدّل/خروج أثناء
   *  الجلب) بتتجاهل بدل ما تغطي حالة أحدث (سباق جلب). */
  const loadGenRef = useRef(0);
  const [profileError, setProfileError] = useState(false);
  const [suspended, setSuspended] = useState<AuthState['suspended']>(null);
  const userIdRef = useRef<string | null>(null);
  /** معرّف المستخدم + كل معرّفاتي + فحص "دي بتاعتي؟" */
  const activeIdentityId = profile?.id ?? '';
  const identityIds = useMemo(
    () => (profile?.id ? [profile.id] : []),
    [profile],
  );
  const isMyIdentityId = useCallback(
    (id: string | null | undefined) =>
      !!id && identityIds.includes(id),
    [identityIds],
  );

  /** تطبيق ملف مجلوب: الموقوف يتحوّل لحالة suspended (من غير طرد —
   *  الجلسة بتفضل عشان يقدر يستأنف من شاشة الدعم)، والسليم بيتخزّن. */
  const applyProfile = useCallback((p: Profile | null) => {
    if (p?.is_suspended) {
      setSuspended({
        reason: p.suspension_reason ?? null,
        expiresAt: p.suspension_expires_at ?? null,
      });
      setProfile(null);
      void cacheProfile(null);
      return;
    }
    setSuspended(null);
    setProfile(p);
    // احفظ آخر نسخة ناجحة — احتياطي لبوابة إكمال البيانات.
    void cacheProfile(p);
  }, []);

  const loadProfile = useCallback(async (userId: string | null) => {
    const gen = ++loadGenRef.current;
    userIdRef.current = userId;
    if (!userId) {
      setProfile(null);
      setSuspended(null);
      setProfileError(false);
      void cacheProfile(null);
      return;
    }
    let p: Profile | null = null;
    let error = false;
    try {
      ({ profile: p, error } = await withTimeout(
        fetchMyProfileResult(userId),
        SESSION_TIMEOUT_MS,
        'profile',
      ));
    } catch {
      error = true;
    }
    if (gen !== loadGenRef.current) return; // جلب أحدث سبقنا
    setProfileError(error);
    if (error) {
      setProfile(null);
      return;
    }
    applyProfile(p);
    if (p && !p.is_suspended) {
      void registerPushToken(userId);
      // E2EE: تأكد من زوج مفاتيح المستخدم (بيتولّد ويترفع أول
      // مرة بعد التحديث) — في الخلفية، من غير ما يوقف الدخول.
      void ensureMyKeypair(p.id).catch(() => null);
      void ensureMyDevice(p.id).catch(() => null);
    }
  }, [applyProfile]);

  const bootstrap = useCallback(async () => {
    setSessionError(false);
    try {
      const { data, error } = await withTimeout(
        supabase.auth.getSession(),
        SESSION_TIMEOUT_MS,
        'session',
      );
      if (error) throw error;
      setSession(data.session);
      await loadProfile(data.session?.user.id ?? null);
    } catch {
      // الجلسة ماتحمّلتش (شبكة واقفة/مهلة) — حالة خطأ صريحة
      // بإعادة محاولة، مش هيكل أبدي ولا طرد صامت لتسجيل الدخول.
      setSessionError(true);
    } finally {
      setLoading(false);
    }
  }, [loadProfile]);

  const retrySession = useCallback(async () => {
    setLoading(true);
    await bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    // تحميل الجلسة عند الفتح (نمط جلب بيانات قياسي)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void bootstrap();
    const { data: sub } = supabase.auth.onAuthStateChange(async (_event, s) => {
      setSession(s);
      if (s) setSessionError(false);
      if (s?.user.id !== userIdRef.current) {
        // خروج من الخادم أو تبديل حساب من غير signOut صريح: طابور
        // الحساب اللي فات ما يعيشش على الجهاز لحساب تاني.
        const prev = userIdRef.current;
        if (prev) void clearOutbox(prev);
        await loadProfile(s?.user.id ?? null);
      }
      setLoading(false);
    });
    return () => {
      sub.subscription.unsubscribe();
    };
  }, [bootstrap, loadProfile]);

  const refreshProfile = useCallback(async (): Promise<boolean> => {
    if (!userIdRef.current) return false;
    const gen = ++loadGenRef.current;
    let p: Profile | null = null;
    let error = false;
    try {
      ({ profile: p, error } = await withTimeout(
        fetchMyProfileResult(userIdRef.current),
        SESSION_TIMEOUT_MS,
        'profile',
      ));
    } catch {
      error = true;
    }
    if (gen !== loadGenRef.current) return false;
    setProfileError(error);
    if (error) return false;
    applyProfile(p);
    return true;
  }, [applyProfile]);

  // نبض الحضور: تحديث آخر ظهور دوريًا أثناء استخدام التطبيق.
  useEffect(() => {
    if (!profile?.id) return;
    const uid = profile.id;
    const beat = () => {
      supabase
        .from('profiles')
        .update({ last_seen_at: new Date().toISOString() })
        .eq('id', uid)
        .then(() => {});
    };
    beat();
    const iv = setInterval(beat, 45000);
    return () => clearInterval(iv);
  }, [profile?.id]);

  const signOut = useCallback(async () => {
    loadGenRef.current += 1; // أي جلب شغال نتيجته تتجاهل
    if (userIdRef.current) await unregisterPushToken(userIdRef.current);
    await supabase.auth.signOut();
    // E2EE: كاش أسرار الذاكرة + ملفات الوسائط المفكوكة بتتمسح —
    // مفاتيح SecureStore بتفضل (لصاحبها بس، وبتتقري بهويته).
    purgeE2EEMemory();
    void clearDecryptedMediaCache();
    // طابور الرسايل المعلّقة ومفتاح تشفيره بيتمسحوا مع الخروج —
    // ما يعيشوش على الجهاز لحساب تاني (المعلّق بيضيع قصدًا).
    if (userIdRef.current) await clearOutbox(userIdRef.current);
    setProfile(null);
    setSuspended(null);
    setSession(null);
    void cacheProfile(null);
  }, []);

  return (
    <Ctx.Provider
      value={{
        session,
        profile,
        loading,
        sessionError,
        retrySession,
        profileError,
        suspended,
        activeIdentityId,
        identityIds,
        isMyIdentityId,
        refreshProfile,
        signOut,
      }}>
      {children}
    </Ctx.Provider>
  );
}
