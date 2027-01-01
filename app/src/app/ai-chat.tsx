// ============================================================
// Nova AI — شاشة المساعد الذكي (محادثة + سجل)
// قاعدة صارمة: لا يظهر اسم أي مزود للمستخدم أبدًا —
// الواجهة والرسائل والأخطاء تقول "Nova AI" فقط.
// فقاعات المستخدم: تدرج بنفسجي غامق→فوشيا + نص أبيض (لا فقاعات
// فاتحة/شفافة — اترفضت مرتين). رسائل المساعد: زجاجية.
// لا BlurView هنا أصلًا (بيحجب اللمس والنص) — زجاج عادي فقط.
// الأفاتار هو Nova المتحرك (GIF شفاف، 100 فريم) — السبعة في
// assets/nova-*.gif: greeting للترحيب، idle للهيدر وجنب رسايل
// المساعد، thinking بدل مؤشر النقاط، error لحالة الفشل،
// وanswering/celebrate/dontknow محجوزين لمحفزات جاية (مش
// متوصلين لسلوك ظاهر لسه). الصور الثابتة القديمة اتشالت —
// كل الأفاتار من الـ GIFs دي بس.
// thinking وerror بيتحملوا مسبقًا من أول ما الشاشة تتفتح (صورتين
// مخفيتين 1×1) — لأنهم بيتركبوا بس لما يُحتاجوا، والملف ~1.9MB
// مكانش بيلحق يتحمل قبل ما فقاعة الانتظار تختفي.
// رسايل المساعد بتعدّي على isolateLtrRuns قبل الماركداون — الروابط
// والمعرّفات (@...) بتتغلّف بعلامات LRI/PDI عشان خوارزمية الاتجاه
// ماتعكسهاش جوه العربي (كانت «@darklink.app» بتظهر «darklink.app@»
// واللينك بيظهر بسلاش في الأول ومقطوع على الموبايل).
// ============================================================
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Image,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { isAppRTL } from '../lib/direction';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Reanimated from 'react-native-reanimated';
import { useComposerBottomMargin } from '../lib/composerKeyboardMargin';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import Markdown from 'react-native-markdown-display';
import { useTranslation } from 'react-i18next';
import { Screen } from '../components/ui';
import { Skeleton, SkeletonChatRow } from '../components/Skeleton';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
import { fonts, radius, spacing } from '../theme';
import { supabase } from '../lib/supabase';
import { appAlert } from '../lib/dialog';
import { formatTimeAr } from '../lib/format';

interface AiMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  created_at: string;
}

interface AiConversation {
  id: string;
  title: string | null;
  updated_at: string;
}

const MAX_INPUT = 2000;
const DEFAULT_DAILY_LIMIT = 30;

/** Nova GIFs المتحركة (شفافة، 100 فريم، 20ms للفريم) — كل الأفاتار من هنا.
 *  greeting = شاشة الترحيب، idle = الهيدر وجنب رسايل المساعد،
 *  thinking = بدل مؤشر النقاط أثناء انتظار الرد، error = حالة الفشل.
 *  answering/celebrate/dontknow محجوزين لمحفزات جاية — متوصلين
 *  هنا بس، ومش مربوطين بأي سلوك ظاهر لسه. */
const NOVA_GIFS = {
  idle: require('../../assets/nova-idle.gif'),
  thinking: require('../../assets/nova-thinking.gif'),
  answering: require('../../assets/nova-answering.gif'),
  celebrate: require('../../assets/nova-celebrate.gif'),
  dontknow: require('../../assets/nova-dontknow.gif'),
  error: require('../../assets/nova-error.gif'),
  greeting: require('../../assets/nova-greeting.gif'),
} as const;

function makeRequestId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}-${Math.random().toString(36).slice(2, 10)}`;
}

function isArabic(text: string): boolean {
  return /[\u0600-\u06FF]/.test(text);
}

// وقت Nova زي فقاعة الشات: ساعة بأرقام لاتينية وبلا ثوانٍ،
// وسجل المحادثات بنظام قائمة الشات (النهاردة ساعة/أمس/تاريخ)
function fmtTime(iso: string): string {
  return formatTimeAr(iso);
}

function fmtDate(iso: string): string {
  return formatTimeAr(iso, 'chatList');
}

// تجهيز نص رسايل المساعد قبل الماركداون — حاجتين:
// 1) عزل المقاطع اللاتينية (روابط + معرّفات @) داخل النص العربي
//    بعلامات LRI/PDI (U+2066…U+2069) — من غيرها خوارزمية الاتجاه
//    بتعكس ترتيبها على الشاشة (كانت «@darklink.app» بتظهر
//    «darklink.app@» واللينك بيظهر بسلاش في الأول ومقطوع).
// 2) الروابط الـ bare بتتحوّل للينك ماركداون حقيقي [رابط](رابط) —
//    النص الظاهر هو الرابط نفسه، عشان الضغطة عليه تفتحه (الماركداون
//    من غير linkify مبيحوّلش الروابط العادية للينكات، فكانت بتظهر
//    كنص بس مبيتضغطش). الـ href بيفضل نضيف من غير علامات عزل،
//    والعزل بيتحط على النص الظاهر بس. الكود (``` و `...`) بيتساب
//    زي ما هو. النسخ بياخد النص الأصلي من غير علامات.
const LRI = '\u2066';
const PDI = '\u2069';

function isolateLtrRuns(text: string): string {
  return text.replace(
    /(```[\s\S]*?```)|(`[^`]*`)|(\[([^\]]*)\]\(([^)]+)\))|(https?:\/\/[^\s)>\]]+)|(@[A-Za-z0-9._-]+)/g,
    (
      match: string,
      fence: string | undefined,
      code: string | undefined,
      _mdLink: string | undefined,
      label: string | undefined,
      href: string | undefined,
      url: string | undefined,
      handle: string | undefined,
    ) => {
      if (fence !== undefined || code !== undefined) return match; // كود — سيبه زي ما هو
      if (href !== undefined) {
        // رابط ماركداون — اعزل المقاطع اللاتينية في النص الظاهر بس، والـ href نضيف
        const safeLabel = (label ?? '').replace(
          /(https?:\/\/[^\s)>\]]+)|(@[A-Za-z0-9._-]+)/g,
          (m: string) => `${LRI}${m}${PDI}`,
        );
        return `[${safeLabel}](${href})`;
      }
      if (url !== undefined) {
        // رابط bare — حوّله للينك حقيقي نصه الظاهر هو الرابط نفسه
        return `[${LRI}${url}${PDI}](${url})`;
      }
      return `${LRI}${handle ?? ''}${PDI}`;
    },
  );
}

export default function AiChat() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { profile } = useAuth();
  const insets = useSafeAreaInsets();
  // ارتفاع الشاشة على الويب: شات الذكاء الاصطناعي ليه سكرول داخلي ثابت
  // زي شاشة الشات — بيحتاج ارتفاع صريح = ارتفاع النافذة، من غيره
  // (بعد ما الصفحة بقت بتسكرول) الرسايل كانت هتكبّر مع المحتوى
  // والكمبوزر هيقع في آخر الصفحة.
  const { height: winH } = useWindowDimensions();
  // نفس قاعدة كمبوزر الشات: 6 ثابتة والكيبورد مفتوح،
  // وinsets.bottom + 8 والكيبورد مقفول.
  const composerMarginStyle = useComposerBottomMargin(insets.bottom + 8);
  const [view, setView] = useState<'chat' | 'history'>('chat');
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [conversations, setConversations] = useState<AiConversation[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [loading, setLoading] = useState(true);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);
  // نص آخر رسالة فشل إرسالها — بيرجع لصندوق الكتابة (لو فاضي) وزر
  // «حاول تاني» بيبعته، فالنص عمره ما يضيع مع الفشل.
  const [failedText, setFailedText] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const flatRef = useRef<FlatList<AiMessage>>(null);
  // مرآة فورية لنص الصندوق: send بيكمل بعد انتظار الشبكة، ولازم
  // يعرف لو المستخدم كتب مسودة جديدة أثناء الانتظار عشان ما يمسحهاش.
  const inputRef = useRef('');
  // هل النص الفاشل رجع للصندوق فعلًا؟ لو أيوه، إرسال الصندوق
  // (حتى بعد تعديله) بيقفل حالة الفشل بدل ما زر الإعادة يفضل.
  const failedRestoredRef = useRef(false);
  // حارس فوري ضد ضغطتين قبل ما حالة sending تتحدث
  const sendingRef = useRef(false);
  const updateInput = useCallback((value: string) => {
    inputRef.current = value;
    setInput(value);
  }, []);

  const mdStyle = useMemo(
    () => ({
      body: { color: colors.text, fontSize: fonts.sizes.md, lineHeight: 22 },
      heading1: { color: colors.text, fontSize: fonts.sizes.lg, fontWeight: '700' as const },
      heading2: { color: colors.text, fontSize: fonts.sizes.md, fontWeight: '700' as const },
      heading3: { color: colors.text, fontSize: fonts.sizes.md, fontWeight: '700' as const },
      strong: { color: colors.text, fontWeight: '700' as const },
      link: { color: colors.primaryBright },
      code_inline: {
        color: colors.primaryBright,
        backgroundColor: colors.glassStrong,
        borderRadius: 6,
        paddingHorizontal: 4,
      },
      fence: {
        color: colors.text,
        backgroundColor: colors.glassStrong,
        borderRadius: radius.md,
        padding: spacing.sm,
      },
      code_block: {
        color: colors.text,
        backgroundColor: colors.glassStrong,
        borderRadius: radius.md,
        padding: spacing.sm,
      },
      blockquote: {
        backgroundColor: colors.glass,
        // شريط الاقتباس في بداية السطر: شمال في الإنجليزي، يمين في العربي
        borderStartColor: colors.primary,
        borderStartWidth: 3,
      },
      bullet_list: { color: colors.text },
      ordered_list: { color: colors.text },
      table: { borderRadius: radius.sm },
      thead: { backgroundColor: colors.glassStrong },
      th: { color: colors.text, fontWeight: '700' as const, padding: 6 },
      td: { color: colors.text, padding: 6 },
      tr: {},
    }),
    [colors],
  );

  const loadRemaining = useCallback(async () => {
    if (!profile) return;
    const today = new Date().toISOString().slice(0, 10);
    // الحد الحقيقي من app_config عبر public_app_info (نفس نمط
    // updateCheck) — مش الرقم الثابت؛ لو الجلب فشل نقع على الافتراضي.
    const [usageRes, cfgRes] = await Promise.all([
      supabase
        .from('ai_usage_daily')
        .select('message_count')
        .eq('user_id', profile.id)
        .eq('usage_date', today)
        .maybeSingle(),
      supabase.rpc('public_app_info'),
    ]);
    const used =
      (usageRes.data as { message_count?: number } | null)?.message_count ?? 0;
    let limit = DEFAULT_DAILY_LIMIT;
    const raw = (
      cfgRes.data as { ai_daily_limit_per_user?: string } | null
    )?.ai_daily_limit_per_user;
    const parsed = parseInt(String(raw ?? ''), 10);
    if (Number.isFinite(parsed) && parsed > 0) limit = Math.min(parsed, 1000);
    setRemaining(Math.max(0, limit - used));
  }, [profile]);

  const loadMessages = useCallback(async (convId: string) => {
    const { data, error } = await supabase
      .from('ai_messages')
      .select('id, role, content, created_at')
      .eq('conversation_id', convId)
      .order('created_at', { ascending: true });
    // فشل الجلب ما يمسحش المعروض — خصوصًا بعد إرسال ناجح،
    // الرسالة المتفائلة تفضل ظاهرة بدل ما تختفي فجأة.
    if (error || !data) return;
    setMessages(data as AiMessage[]);
  }, []);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    const { data } = await supabase
      .from('ai_conversations')
      .select('id, title, updated_at')
      .order('updated_at', { ascending: false })
      .limit(50);
    setConversations((data ?? []) as AiConversation[]);
    setHistoryLoading(false);
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      await loadRemaining();
      if (alive) setLoading(false);
    })();
    return () => {
      alive = false;
    };
  }, [loadRemaining]);

  useFocusEffect(
    useCallback(() => {
      if (view === 'history') loadHistory();
    }, [view, loadHistory]),
  );

  const openConversation = useCallback(
    async (conv: AiConversation) => {
      setConversationId(conv.id);
      setInlineError(null);
      setFailedText(null);
      failedRestoredRef.current = false;
      setMessages([]);
      setView('chat');
      setLoading(true);
      await loadMessages(conv.id);
      setLoading(false);
    },
    [loadMessages],
  );

  const startNewChat = useCallback(() => {
    setConversationId(null);
    setMessages([]);
    setInlineError(null);
    // النص الفاشل يفضل في الصندوق لو كان رجع له — ما نمسحش كتابة
    // المستخدم، بس زر إعادة المحاولة بتاع المحادثة القديمة يروح.
    setFailedText(null);
    failedRestoredRef.current = false;
    setView('chat');
  }, []);

  const deleteConversation = useCallback(
    (conv: AiConversation) => {
      appAlert(t('ai.deleteTitle'), t('ai.deleteBody'), [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('common.delete'),
          style: 'destructive',
          onPress: async () => {
            await supabase.from('ai_conversations').delete().eq('id', conv.id);
            if (conv.id === conversationId) startNewChat();
            loadHistory();
          },
        },
      ]);
    },
    [conversationId, loadHistory, startNewChat, t],
  );

  const send = useCallback(
    async (rawText?: string) => {
      const text = (rawText ?? inputRef.current).trim();
      if (!text || sendingRef.current) return;
      if (text.length > MAX_INPUT) return;
      // امسح الصندوق بس لو اللي فيه هو نفس النص المتبعت — اقتراح
      // جاهز أو إعادة محاولة ما يمسحوش مسودة المستخدم كتبها.
      if (inputRef.current.trim() === text) updateInput('');
      // رسالة الخطأ بتاعة فشل سابق تفضل لو بنبعت نص تاني، عشان زر
      // إعادة المحاولة ما يختفيش والنص الفاشل ما يضيعش.
      if (failedText === text || (rawText === undefined && failedRestoredRef.current)) {
        setInlineError(null);
        setFailedText(null);
        failedRestoredRef.current = false;
      }
      sendingRef.current = true;
      setSending(true);
      setThinking(true);
      // رسالة المستخدم تظهر فورًا (متفائلة) — الرد بييجي من الـ Function.
      const tempId = `tmp-${makeRequestId()}`;
      const userMsg: AiMessage = {
        id: tempId,
        role: 'user',
        content: text,
        created_at: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, userMsg]);
      // فشل الإرسال: شيل الفقاعة المتفائلة ورجّع النص لصندوق
      // الكتابة لو فاضي، ولو فيه مسودة جديدة النص يفضل محفوظ
      // لزر «حاول تاني» — النص عمره ما يضيع.
      const failSend = (message: string) => {
        setInlineError(message);
        setMessages((prev) => prev.filter((m) => m.id !== tempId));
        // فشل سابق لسه ما رجعش للصندوق (كان فيه مسودة): ضمّه
        // للنص الجديد بدل ما يضيع، والمستخدم يعدّله قبل الإعادة.
        const prior =
          failedText && failedText !== text && !failedRestoredRef.current ? failedText : null;
        const kept = prior ? `${prior}\n${text}` : text;
        setFailedText(kept);
        failedRestoredRef.current = !inputRef.current.trim();
        if (failedRestoredRef.current) updateInput(kept);
      };
      try {
        const { data, error } = await supabase.functions.invoke('darklink-ai-chat', {
          body: { message: text, conversation_id: conversationId, request_id: makeRequestId() },
        });
        if (error) {
          // جرّب نقرأ جسم الخطأ (الحد اليومي بييجي برسالة عربية جاهزة)
          let serverAr: string | null = null;
          try {
            const ctx = (error as unknown as { context?: Response }).context;
            if (ctx) {
              const body = (await ctx.clone().json()) as { error_ar?: string };
              serverAr = body?.error_ar ?? null;
            }
          } catch {
            serverAr = null;
          }
          const name = (error as Error).name ?? '';
          const msg = (error as Error).message ?? '';
          if (name === 'FunctionsFetchError' || /fetch|network|Failed to fetch/i.test(msg)) {
            failSend(t('ai.offline'));
          } else {
            failSend(serverAr ?? t('ai.errorGeneric'));
          }
          return;
        }
        const reply = (data as { reply?: string; conversation_id?: string; remaining_today?: number }) ?? {};
        // نجاح حقيقي لازم يرجع بمعرّف محادثة — من غيره الرسالة
        // ما اتحفظتش، فنعاملها كفشل ونرجّع النص بدل فقاعة وهمية.
        if (!reply.conversation_id) {
          failSend(t('ai.errorGeneric'));
          return;
        }
        if (typeof reply.remaining_today === 'number') setRemaining(reply.remaining_today);
        setConversationId(reply.conversation_id);
        await loadMessages(reply.conversation_id);
      } catch {
        failSend(t('ai.offline'));
      } finally {
        sendingRef.current = false;
        setSending(false);
        setThinking(false);
      }
    },
    [conversationId, loadMessages, t, failedText, updateInput],
  );

  // إعادة محاولة النص الفاشل نفسه — ولو الصندوق فيه مسودة تانية
  // (أو النص اتعدّل بعد ما رجع) المسودة تفضل زي ما هي، وزر
  // الإرسال العادي يبعتها هي.
  const retryFailed = useCallback(() => {
    if (!failedText || sending) return;
    void send(failedText);
  }, [failedText, sending, send]);

  const copyMessage = useCallback(
    async (m: AiMessage) => {
      await Clipboard.setStringAsync(m.content);
      setCopiedId(m.id);
      setTimeout(() => setCopiedId((cur) => (cur === m.id ? null : cur)), 1500);
    },
    [],
  );

  const listData = useMemo(() => [...messages].reverse(), [messages]);

  const renderMessage = useCallback(
    ({ item }: { item: AiMessage }) => {
      const rtl = isArabic(item.content);
      if (item.role === 'user') {
        return (
          <View style={[styles.msgRow, styles.msgRowUser]}>
            <View style={[styles.userBubble, { backgroundColor: colors.primaryCalm }]}>
              <Text style={[styles.userText, rtl ? { textAlign: 'right', writingDirection: 'rtl' } : null]}>
                {item.content}
              </Text>
              <Text style={styles.userTime}>{fmtTime(item.created_at)}</Text>
            </View>
          </View>
        );
      }
      return (
        <View style={[styles.msgRow, styles.msgRowAi]}>
          <Image source={NOVA_GIFS.idle} style={styles.aiMiniAvatar} />
          <View style={[styles.aiBubble, { flexShrink: 1 }]}>
            <Markdown
              style={mdStyle}
              onLinkPress={(url) => {
                Linking.openURL(url);
                return false;
              }}
            >
              {isolateLtrRuns(item.content)}
            </Markdown>
            <View style={styles.aiMeta}>
              <Text style={styles.aiTime}>{fmtTime(item.created_at)}</Text>
              <TouchableOpacity
                onPress={() => copyMessage(item)}
                hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}>
                <Text style={styles.copyBtn}>
                  {copiedId === item.id ? t('ai.copied') : t('common.copy')}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      );
    },
    [styles, mdStyle, copyMessage, copiedId, t, colors.primaryCalm],
  );

  if (!profile) return <Screen>{null}</Screen>;

  return (
    <Screen style={Platform.OS === 'web' ? { height: winH } : undefined}>
      <KeyboardAvoidingView automaticOffset
        style={{ flex: 1 }}
        behavior="padding">
        {/* تحميل مسبق: thinking وerror بيتركبوا بس لما يُحتاجوا (أثناء
            انتظار الرد / عند الفشل)، والملف ~1.9MB مكانش بيلحق يتحمل
            قبل ما الفقاعة تختفي — فبنحملهم من أول ما الشاشة تتفتح في
            صورتين مخفيتين 1×1، عشان يبقوا في الكاش جاهزين للعرض فورًا.
            (Image.prefetch مخصص للروابط البعيدة، مش للأصول المضمّنة.) */}
        <Image source={NOVA_GIFS.thinking} style={styles.preloader} />
        <Image source={NOVA_GIFS.error} style={styles.preloader} />
        {/* الهيدر — زر رجوع دايمًا موجود */}
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()} style={styles.headerBtn} hitSlop={8}>
            <Ionicons name={isAppRTL() ? 'chevron-forward' : 'chevron-back'} size={24} color={colors.text} />
          </TouchableOpacity>
          <View style={styles.headerCenter}>
            <Image source={NOVA_GIFS.idle} style={styles.headerAvatar} />
            <View>
              <Text style={styles.headerTitle}>Nova AI</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: colors.success }} />
                <Text style={styles.headerStatus}>{t('ai.online')}</Text>
              </View>
            </View>
          </View>
          <View style={styles.headerActions}>
            <TouchableOpacity
              onPress={() => (view === 'history' ? setView('chat') : (setView('history'), loadHistory()))}
              style={styles.headerBtn}
              hitSlop={8}>
              <Ionicons
                name={view === 'history' ? 'chatbubbles-outline' : 'time-outline'}
                size={22}
                color={colors.text}
              />
            </TouchableOpacity>
            <TouchableOpacity onPress={startNewChat} style={styles.headerBtn} hitSlop={8}>
              <Ionicons name="create-outline" size={22} color={colors.text} />
            </TouchableOpacity>
          </View>
        </View>

        {view === 'history' ? (
          <View style={{ flex: 1, paddingHorizontal: spacing.md }}>
            <Text style={styles.sectionTitle}>{t('ai.history')}</Text>
            {historyLoading ? (
              <SkeletonList />
            ) : conversations.length === 0 ? (
              <View style={styles.emptyWrap}>
                <Text style={styles.emptyText}>{t('ai.noHistory')}</Text>
              </View>
            ) : (
              <FlatList
                data={conversations}
                keyExtractor={(c) => c.id}
                showsVerticalScrollIndicator={false}
                renderItem={({ item }) => (
                  <TouchableOpacity style={styles.convCard} onPress={() => openConversation(item)}>
                    <View style={{ flex: 1, flexShrink: 1 }}>
                      <Text style={styles.convTitle} numberOfLines={1}>
                        {item.title || 'Nova AI'}
                      </Text>
                      <Text style={styles.convDate}>{fmtDate(item.updated_at)}</Text>
                    </View>
                    <TouchableOpacity onPress={() => deleteConversation(item)} hitSlop={12}>
                      <Ionicons name="trash-outline" size={20} color={colors.danger} />
                    </TouchableOpacity>
                  </TouchableOpacity>
                )}
              />
            )}
          </View>
        ) : loading ? (
          <View style={{ flex: 1, paddingHorizontal: spacing.md, paddingTop: spacing.md }}>
            <SkeletonChatRow />
            <SkeletonChatRow />
            <SkeletonChatRow />
          </View>
        ) : messages.length === 0 ? (
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={styles.welcomeWrap}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled">
            <Image source={NOVA_GIFS.greeting} style={styles.welcomeAvatar} />
            <Text style={styles.welcomeTitle}>{t('ai.welcomeTitle')}</Text>
            <Text style={styles.welcomeBody}>{t('ai.welcomeBody')}</Text>
            <View style={styles.chips}>
              {[t('ai.s2'), t('ai.s3'), t('ai.s4')].map((s) => (
                <TouchableOpacity key={s} style={styles.chip} onPress={() => send(s)}>
                  <Text style={styles.chipText}>{s}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </ScrollView>
        ) : (
          <FlatList
            style={{ flex: 1 }}
            ref={flatRef}
            data={listData}
            keyExtractor={(m) => m.id}
            inverted
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: spacing.md, paddingVertical: spacing.sm }}
            renderItem={renderMessage}
            ListHeaderComponent={
              thinking ? (
                <View style={[styles.msgRow, styles.msgRowAi]}>
                  <Image source={NOVA_GIFS.idle} style={styles.aiMiniAvatar} />
                  <View style={styles.aiBubble}>
                    <Image source={NOVA_GIFS.thinking} style={styles.thinkingGif} />
                  </View>
                </View>
              ) : undefined
            }
          />
        )}

        {view === 'chat' && (
          <Reanimated.View style={[styles.composerWrap, composerMarginStyle]}>
            {inlineError ? (
              <View style={styles.errorBubble}>
                <Image source={NOVA_GIFS.error} style={styles.errorGif} />
                <Text style={styles.errorText}>{inlineError}</Text>
                {failedText ? (
                  <TouchableOpacity
                    onPress={retryFailed}
                    disabled={sending}
                    hitSlop={4}
                    style={[styles.retryBtn, { opacity: sending ? 0.45 : 1 }]}>
                    <Ionicons name="refresh" size={16} color={colors.white} />
                    <Text style={styles.retryText}>{t('common.retry')}</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : null}
            {remaining !== null ? (
              <Text style={styles.remaining}>{t('ai.remaining', { count: remaining })}</Text>
            ) : null}
            <View style={styles.composer}>
              <TextInput
                value={input}
                onChangeText={updateInput}
                placeholder={t('ai.placeholder')}
                placeholderTextColor={colors.muted}
                multiline
                maxLength={MAX_INPUT}
                style={styles.input}
                cursorColor={colors.primaryBright}
                selectionColor={colors.primaryBright}
                returnKeyType="send"
                onSubmitEditing={() => send()}
                blurOnSubmit={false}
              />
              <TouchableOpacity
                onPress={() => send()}
                disabled={!input.trim() || sending}
                hitSlop={4}
                style={{ opacity: !input.trim() || sending ? 0.45 : 1 }}>
                <View style={[styles.sendBtn, { backgroundColor: colors.primary }]}>
                  <Ionicons name="send" size={18} color={colors.onPrimary} style={{ transform: [{ scaleX: isAppRTL() ? -1 : 1 }] }} />
                </View>
              </TouchableOpacity>
            </View>
          </Reanimated.View>
        )}
      </KeyboardAvoidingView>
    </Screen>
  );
}

function SkeletonList() {
  return (
    <View>
      {[0, 1, 2, 3].map((i) => (
        <Skeleton key={i} width="100%" height={64} borderRadius={radius.lg} style={{ marginBottom: spacing.sm }} />
      ))}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: spacing.sm,
      marginBottom: spacing.sm,
      paddingVertical: spacing.sm,
    },
    headerBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
    // مخفي تمامًا (1×1 + شفاف) لكنه بيجبر تحميل وفك ترميز الـ GIF —
    // شوف التعليق فوق الهيدر.
    preloader: { position: 'absolute', width: 1, height: 1, opacity: 0 },
    headerCenter: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flex: 1 },
    headerAvatar: { width: 40, height: 40 },
    headerTitle: { color: colors.text, fontSize: fonts.sizes.lg, fontWeight: fonts.weights.bold },
    headerStatus: { color: colors.success, fontSize: fonts.sizes.xs, fontWeight: fonts.weights.bold },
    headerActions: { flexDirection: 'row', alignItems: 'center' },
    sectionTitle: {
      color: colors.text,
      fontSize: fonts.sizes.lg,
      fontWeight: fonts.weights.bold,
      marginVertical: spacing.md,
    },
    emptyWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: 80 },
    emptyText: { color: colors.muted, fontSize: fonts.sizes.md, textAlign: 'center' },
    convCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      backgroundColor: colors.glass,
      borderRadius: radius.lg,
      padding: spacing.md,
      marginBottom: spacing.sm,
    },
    convTitle: { color: colors.text, fontSize: fonts.sizes.md, fontWeight: fonts.weights.bold },
    convDate: { color: colors.faint, fontSize: fonts.sizes.xs, marginTop: 2 },
    welcomeWrap: {
      flexGrow: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: spacing.lg,
      paddingBottom: 40,
    },
    welcomeAvatar: { width: 140, height: 140, marginBottom: spacing.lg },
    welcomeTitle: {
      color: colors.text,
      fontSize: fonts.sizes.xl,
      fontWeight: fonts.weights.bold,
      textAlign: 'center',
    },
    welcomeBody: {
      color: colors.muted,
      fontSize: fonts.sizes.md,
      textAlign: 'center',
      marginTop: spacing.sm,
      lineHeight: 22,
    },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, justifyContent: 'center', marginTop: spacing.lg },
    chip: {
      backgroundColor: colors.glass,
      borderRadius: radius.full,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
    },
    chipText: { color: colors.text, fontSize: fonts.sizes.sm, fontWeight: fonts.weights.bold },
    msgRow: { flexDirection: 'row', marginBottom: spacing.md, alignItems: 'flex-end' },
    msgRowUser: { justifyContent: 'flex-end' },
    msgRowAi: { justifyContent: 'flex-start' },
    userBubble: {
      maxWidth: '78%',
      borderRadius: radius.lg,
      borderBottomEndRadius: radius.sm,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
    },
    userText: { color: colors.onPrimary, fontSize: fonts.sizes.md, lineHeight: 22 },
    userTime: { color: colors.onPrimary, opacity: 0.75, fontSize: fonts.sizes.xs, marginTop: 4, textAlign: isAppRTL() ? 'left' : 'right' },
    aiMiniAvatar: { width: 30, height: 30, marginEnd: spacing.sm },
    thinkingGif: { width: 56, height: 56 },
    /** رد الذكاء: نص عادي بلا فقاعة */
    aiBubble: {
      maxWidth: '88%',
      paddingVertical: spacing.xs,
    },
    aiLabel: { color: colors.primaryBright, fontSize: fonts.sizes.xs, fontWeight: fonts.weights.bold, marginBottom: 2 },
    aiMeta: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 6, gap: spacing.md },
    aiTime: { color: colors.faint, fontSize: fonts.sizes.xs },
    copyBtn: { color: colors.primaryBright, fontSize: fonts.sizes.xs, fontWeight: fonts.weights.bold },
    // المسافة السفلية مش هنا — الـ marginBottom المتحرك من
    // useComposerBottomMargin هو اللي بيحددها حسب الكيبورد.
    // هامش سالب ٤: حشو الشاشة ١٦ وكبسولة المحادثات على ١٢ من الحافة،
    // فالصندوق يبقى بنفس عرضها بالظبط.
    composerWrap: { paddingTop: spacing.sm, paddingBottom: spacing.sm, marginHorizontal: spacing.md - spacing.lg },
    errorBubble: {
      backgroundColor: colors.dangerSoft,
      borderRadius: radius.md,
      padding: spacing.sm,
      marginBottom: spacing.sm,
      alignItems: 'center',
    },
    errorGif: { width: 56, height: 56, marginBottom: spacing.xs },
    errorText: { color: colors.white, fontSize: fonts.sizes.sm, textAlign: 'center' },
    // زر إعادة المحاولة — هدف لمس ≥٤٤
    retryBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.xs,
      minHeight: 44,
      minWidth: 44,
      paddingHorizontal: spacing.md,
      marginTop: spacing.xs,
    },
    retryText: { color: colors.white, fontSize: fonts.sizes.sm, fontWeight: fonts.weights.bold },
    remaining: { color: colors.faint, fontSize: fonts.sizes.xs, textAlign: 'center', marginBottom: spacing.xs },
    /** كبسولة كتابة بنفس أبعاد كبسولة المحادثات مع الأشخاص بالظبط
     *  (chat/[id].tsx): سطح هادي، نصف قطر ٢٦، حشو ٥. */
    composer: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: colors.surfaceLight,
      borderRadius: 26,
      padding: 5,
      // ارتفاع كبسولة المحادثات في سطر واحد (زر الكاميرا ٤٢ + حشو ١٠)
      minHeight: 52,
    },
    input: {
      flex: 1,
      flexShrink: 1,
      color: colors.text,
      fontSize: fonts.sizes.md,
      maxHeight: 110,
      paddingHorizontal: 6,
      paddingVertical: 8,
      // إزالة مستطيل التركيز على الويب: outlineWidth لوحده لا يكفي
      outlineWidth: 0,
      outlineStyle: 'none' as 'solid',
    },
    sendBtn: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: 'center',
      justifyContent: 'center',
    },
  });
