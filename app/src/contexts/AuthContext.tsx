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
import { AppState } from 'react-native';
import { supabase } from '../lib/supabase';
import { initSignal } from '../lib/signal';
import { startRecoveryAutoRefresh } from '../lib/signalRecovery';
import type { Profile } from '../lib/types';
import { fetchMyProfileResult } from '../services/profile';
import { registerPushToken, unregisterPushToken } from '../services/push';
import {
  CACHED_PROFILE_KEY,
  clearAccountLocalData,
} from '../lib/accountCleanup';

/** آخر ملف معروف للمستخدم، محفوظ محليًا — احتياطي لبوابة إكمال
 *  البيانات: لو جلب الملف فشل/اتأخر، البوابة بتستخدم تاريخ الميلاد
 *  المحفوظ هنا بدل ما تحوّل المستخدم لصفحة إكمال البيانات كل مرة.
 *  المفتاح نفسه معرّف في lib/accountCleanup (مصدر واحد مع مسح
 *  الخروج) وبيتعاد تصديره هنا للي بيستورده من السياق. */
export { CACHED_PROFILE_KEY };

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
    userIdRef.current = userId;
    if (!userId) {
      // مفيش جلسة (خروج/انتهاء بلا خروج صريح/أول فتحة بعد انتهاء):
      // محلي الحساب السابق يتمسح، مش بس ملفه المحفوظ — كاشات
      // ومسودات وطابور وملفات فويس/مرة-واحدة ما تفضلش على الجهاز.
      // (فشل شبكة مؤقت أثناء استعادة الجلسة بيحفظ الجلسة في
      // supabase-js ومبيوصلش هنا بجلسة فاضية، فالأوفلاين سليم.)
      const cached = await getCachedProfile();
      if (cached?.id) await clearAccountLocalData(cached.id);
      setProfile(null);
      setSuspended(null);
      setProfileError(false);
      void cacheProfile(null);
      return;
    }
    // فتح فوري بلا نت: آخر ملف محفوظ لنفس الحساب يتعرض فورًا،
    // والجلب من الخادم يحدّثه بالخلفية. حساب مختلف ما ياخدش ملف
    // غيره — ومحلي الحساب السابق بيتمسح قبل أي عرض للحساب الجديد
    // (تبديل مباشر أو دخول بعد انتهاء جلسة السابق).
    const cached = await getCachedProfile();
    if (cached && cached.id !== userId) {
      await clearAccountLocalData(cached.id);
    }
    const cachedMine = cached && cached.id === userId ? cached : null;
    if (cachedMine && !cachedMine.is_suspended) {
      setSuspended(null);
      setProfile(cachedMine);
      setProfileError(false);
    }
    const { profile: p, error } = await fetchMyProfileResult(userId);
    if (error) {
      // بلا نت ومعانا نسخة محفوظة: نكمّل بيها بدل شاشة فشل الدخول
      setProfileError(!cachedMine);
      if (!cachedMine) setProfile(null);
      return;
    }
    setProfileError(false);
    applyProfile(p);
    if (p && !p.is_suspended) {
      registerPushToken(userId);
    }
  }, [applyProfile]);

  useEffect(() => {
    let mounted = true;
    supabase.auth.getSession().then(async ({ data }) => {
      if (!mounted) return;
      setSession(data.session);
      await loadProfile(data.session?.user.id ?? null);
      if (mounted) setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange(async (event, s) => {
      const prev = userIdRef.current;
      const next = s?.user.id ?? null;
      setSession(s);
      // انتهاء جلسة بلا خروج صريح (refresh مرفوض/جلسة اتشالت
      // خادميًا) بييجي SIGNED_OUT من supabase-js — حتى لو التطبيق
      // كان مقفول وقت الانتهاء، الحدث بيتلحق عند أول فتحة — وتبديل
      // حساب مباشر بييجي بمعرّف مختلف. في الحالتين محلي الحساب
      // السابق يتمسح قبل تحميل الجديد/عرض شاشة الدخول. الخروج
      // الصريح بيعدّي هنا كمان، ومسحه التاني في signOut مكرر آمن.
      if (event === 'SIGNED_OUT' || (prev && prev !== next)) {
        const target =
          prev && prev !== next
            ? prev
            : ((await getCachedProfile())?.id ?? null);
        if (target && target !== next) {
          await clearAccountLocalData(target);
        }
      }
      if (next !== prev || event === 'SIGNED_OUT') {
        await loadProfile(next);
      }
      setLoading(false);
    });
    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, [loadProfile]);

  const refreshProfile = useCallback(async (): Promise<boolean> => {
    if (!userIdRef.current) return false;
    const { profile: p, error } = await fetchMyProfileResult(userIdRef.current);
    setProfileError(error);
    if (error) return false;
    applyProfile(p);
    return true;
  }, [applyProfile]);

  // تهيئة تشفير سيجنال أول ما الحساب يبقى معروف: مفاتيح الجهاز
  // تتنشر والظروف اللي وصلت أوفلاين تتفك في الخلفية بصمت.
  useEffect(() => {
    if (!profile?.id) return;
    void initSignal(profile.id);
    const off = startRecoveryAutoRefresh(profile.id);
    return off;
  }, [profile?.id]);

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
    // كل ٣ دقائق بدل ٤٥ ثانية: كتابة أقل بكتير على السيرفر مع
    // عدد كبير، وآخر ظهور بيبان فورًا عند رجوع التطبيق للمقدمة
    const iv = setInterval(beat, 180000);
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') beat();
    });
    return () => {
      clearInterval(iv);
      sub.remove();
    };
  }, [profile?.id]);

  const signOut = useCallback(async () => {
    const uid = userIdRef.current;
    if (uid) await unregisterPushToken(uid);
    await supabase.auth.signOut();
    setProfile(null);
    setSuspended(null);
    setSession(null);
    // عزل الحساب: المحفوظ المحلي بتاع الحساب الخارج يتمسح (كاش
    // تبويبات/شات/مسودات/طابور/ملف) فما يفضلش على الجهاز لغيره.
    await clearAccountLocalData(uid);
  }, []);

  return (
    <Ctx.Provider
      value={{
        session,
        profile,
        loading,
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
