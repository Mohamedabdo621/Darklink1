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
  ensureMyKeypair,
  purgeE2EEMemory,
} from '../lib/e2ee';
import {
  fetchMyProfileResult,
  getMyGhostIdentity,
  type GhostIdentity,
} from '../services/profile';
import { registerPushToken, unregisterPushToken } from '../services/push';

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
  /** آخر جلب للملف فشل (شبكة/قاعدة) — غير "مفيش ملف أصلًا" */
  profileError: boolean;
  /** حساب موقوف من الإدارة — يُعرض بدل الطرد الصامت (شاشة /suspended) */
  suspended: { reason: string | null; expiresAt: string | null } | null;
  /** هوية الشبح للمستخدم — null لو الـ RPC لسه مش منشور */
  ghostId: string | null;
  ghostAlias: string | null;
  /** معرّف الهوية الفعّالة للإرسال/الكتابة: الـ ghost_id لو الوضع
   *  شبح، وإلا معرّف الملف — بيرجع لمعرّف الملف لو الشبح لسه متجابش */
  activeIdentityId: string;
  /** كل معرّفاتي (الملف + الشبح لو موجود) — لفحص "دي رسالتي؟" */
  identityIds: string[];
  /** true لو المعرّف ده أنا بأي هوية (ملف أو ظل) */
  isMyIdentityId: (id: string | null | undefined) => boolean;
  /** إعادة جلب هوية الشبح (بعد تبديل الهوية مثلًا) */
  refreshIdentity: () => Promise<void>;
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
  ghostId: null,
  ghostAlias: null,
  activeIdentityId: '',
  identityIds: [],
  isMyIdentityId: () => false,
  refreshIdentity: async () => {},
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
  /** هوية الشبح — بتتجاب مرة لكل جلسة بعد تحميل الملف */
  const [ghost, setGhost] = useState<GhostIdentity | null>(null);
  const identityLoadedForRef = useRef<string | null>(null);

  /** جلب هوية الشبح — لو الـ RPC لسه مش منشور بيرجع null بصمت
   *  والتطبيق بيكمل بمعرّف الملف (تدهور آمن) بدل ما يفشل تسجيل الدخول. */
  const loadIdentity = useCallback(async (userId: string | null) => {
    if (!userId) {
      setGhost(null);
      identityLoadedForRef.current = null;
      return;
    }
    if (identityLoadedForRef.current === userId) return;
    identityLoadedForRef.current = userId;
    const ident = await getMyGhostIdentity();
    // الجلب فشل أو الـ RPC مش موجود — خلّي العلامة عشان المحاولة
    // الجاية (refreshIdentity) تحاول تاني بدل ما تفتكر إنها اتجابت.
    if (!ident) identityLoadedForRef.current = null;
    setGhost(ident);
    // E2EE: زوج مفاتيح الهوية الشبح (بيتولّد أول مرة بعد التحديث
    // أو بعد اختيار اسم الشبح) — في الخلفية.
    if (ident?.id) void ensureMyKeypair(ident.id);
  }, []);

  const refreshIdentity = useCallback(async () => {
    identityLoadedForRef.current = null;
    await loadIdentity(userIdRef.current);
  }, [loadIdentity]);

  /** معرّف الهوية الفعّالة + كل معرّفاتي + فحص "دي بتاعتي؟" */
  const activeIdentityId = useMemo(
    () =>
      profile?.identity_mode === 'ghost' && ghost?.id
        ? ghost.id
        : (profile?.id ?? ''),
    [profile, ghost],
  );
  const identityIds = useMemo(
    () =>
      ghost?.id && ghost.id !== profile?.id
        ? [profile?.id, ghost.id].filter(Boolean) as string[]
        : profile?.id
          ? [profile.id]
          : [],
    [profile, ghost],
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
      setProfile(null);
      setSuspended(null);
      setProfileError(false);
      void cacheProfile(null);
      void loadIdentity(null);
      return;
    }
    const { profile: p, error } = await fetchMyProfileResult(userId);
    setProfileError(error);
    if (error) {
      setProfile(null);
      return;
    }
    applyProfile(p);
    if (p && !p.is_suspended) {
      registerPushToken(userId);
      // هوية الشبح بتتجاب مرة لكل جلسة بعد نجاح تحميل الملف
      void loadIdentity(userId);
      // E2EE: تأكد من زوج مفاتيح الهوية العامة (بيتولّد ويترفع أول
      // مرة بعد التحديث) — في الخلفية، من غير ما يوقف الدخول.
      void ensureMyKeypair(p.id);
    }
  }, [applyProfile, loadIdentity]);

  useEffect(() => {
    let mounted = true;
    supabase.auth.getSession().then(async ({ data }) => {
      if (!mounted) return;
      setSession(data.session);
      await loadProfile(data.session?.user.id ?? null);
      if (mounted) setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange(async (_event, s) => {
      setSession(s);
      if (s?.user.id !== userIdRef.current) await loadProfile(s?.user.id ?? null);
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

  // نبض الحضور: تحديث آخر ظهور دوريًا أثناء استخدام التطبيق —
  // في وضع الشبح الحضور متجمّد: مفيش تحديث لـ last_seen_at خالص
  // (ولا أول ظهور) عشان ميتسربش إني أونلاين.
  useEffect(() => {
    if (!profile?.id) return;
    if (profile.identity_mode === 'ghost') return;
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
  }, [profile?.id, profile?.identity_mode]);

  const signOut = useCallback(async () => {
    if (userIdRef.current) await unregisterPushToken(userIdRef.current);
    await supabase.auth.signOut();
    // E2EE: كاش أسرار الذاكرة + ملفات الوسائط المفكوكة بتتمسح —
    // مفاتيح SecureStore بتفضل (لصاحبها بس، وبتتقري بهويته).
    purgeE2EEMemory();
    void clearDecryptedMediaCache();
    setProfile(null);
    setSuspended(null);
    setSession(null);
    setGhost(null);
    identityLoadedForRef.current = null;
    void cacheProfile(null);
  }, []);

  return (
    <Ctx.Provider
      value={{
        session,
        profile,
        loading,
        profileError,
        suspended,
        ghostId: ghost?.id ?? null,
        ghostAlias: ghost?.alias ?? null,
        activeIdentityId,
        identityIds,
        isMyIdentityId,
        refreshIdentity,
        refreshProfile,
        signOut,
      }}>
      {children}
    </Ctx.Provider>
  );
}
