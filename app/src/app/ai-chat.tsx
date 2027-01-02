// ============================================================
// Nova AI — شاشة المساعد الذكي (محادثة + سجل)
// قاعدة صارمة: لا يظهر اسم أي مزود للمستخدم أبدًا —
// الواجهة والرسائل والأخطاء تقول "Nova AI" فقط.
// فقاعات المستخدم: تدرج بنفسجي غامق→فوشيا + نص أبيض (لا فقاعات
// فاتحة/شفافة — اترفضت مرتين). رسائل المساعد: زجاجية.
// لا BlurView هنا أصلًا (بيحجب اللمس والنص) — زجاج عادي فقط.
// شات عادي من غير مجسم أو صورة — الاسم والحالة نص بس.
// رسايل المساعد بتعدّي على isolateLtrRuns قبل الماركداون — الروابط
// والمعرّفات (@...) بتتغلّف بعلامات LRI/PDI عشان خوارزمية الاتجاه
// ماتعكسهاش جوه العربي (كانت «@darklink.app» بتظهر «darklink.app@»
// واللينك بيظهر بسلاش في الأول ومقطوع على الموبايل).
// ============================================================
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  FlatList,
  Image,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  Pressable,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { isAppRTL } from '../lib/direction';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Reanimated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { useComposerBottomMargin } from '../lib/composer/composerKeyboardMargin';
import { router, useFocusEffect } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as Speech from 'expo-speech';
import * as Sharing from 'expo-sharing';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import { fetchDiscover } from '../services/social';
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

type NovaMode = 'general' | 'writing' | 'simple' | 'postIdeas';
type NovaStatus = 'idle' | 'thinking' | 'typing' | 'speaking' | 'happy' | 'surprised' | 'error' | 'listening';
const NOVA_MODES: NovaMode[] = ['general', 'writing', 'simple', 'postIdeas'];

interface NovaAction {
  kind: 'profile' | 'post';
  id: string;
  title: string;
  subtitle?: string;
}

interface AiMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  created_at: string;
  imageUri?: string;
  actions?: NovaAction[];
}

interface AiConversation {
  id: string;
  title: string | null;
  updated_at: string;
}

interface StreamingReply {
  id: string;
  content: string;
  created_at: string;
  conversationId: string;
}

const MAX_INPUT = 2000;
const DEFAULT_DAILY_LIMIT = 30;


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

// أثناء الإظهار التدريجي بنعرض نصًا نظيفًا من علامات Markdown
// (** و# وروابط...) بدل الرموز الخام، والتنسيق الكامل يظهر عند
// الاكتمال — أرخص من إعادة تحليل Markdown مع كل كلمة.
function stripMarkdownMarkers(text: string): string {
  return text
    .replace(/```[a-zA-Z0-9_-]*\n?/g, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/(\*\*|__|~~|`)/g, '')
    .replace(/(^|\s)[*_]([^*_\n]+)[*_]/g, '$1$2');
}

// تجهيز الرد للنطق الطبيعي المتصل: نشيل تنسيق Markdown والروابط
// والكود اللي بيخلوا محرك الصوت يقف عند كل رمز/كلمة، ونسيب علامات
// الترقيم الحقيقية عشان النَّفَس والوقفات تبقى طبيعية. الرد كله
// بيتبعت للمحرك مرة واحدة؛ التقسيم على حدود الجمل بيحصل بس لو
// النص أطول من حد المنصة، وكل الأجزاء بتتحط في الطابور فورًا.
function spokenText(content: string): string {
  const arabic = isArabic(content);
  const lines = content
    .replace(/```[\s\S]*?```/g, arabic ? ' كود مكتوب في الرد. ' : ' Code is included in the reply. ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/[^\s)>\]]+/g, arabic ? 'رابط' : 'a link')
    .replace(/`([^`]*)`/g, '$1')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => !/^\|?[\s:|-]+\|?$/.test(line))
    .map((line) =>
      line
        .replace(/^#{1,6}\s+/, '')
        .replace(/^>\s?/, '')
        .replace(/^[-*+•]\s+/, '')
        .replace(/^\d+[.)]\s+/, '')
        .replace(/\|/g, arabic ? '، ' : ', ')
        .replace(/(\*\*|__|~~)/g, '')
        .replace(/(^|\s)[*_]([^*_\n]+)[*_]/g, '$1$2')
        .trim(),
    )
    .filter(Boolean);

  let text = '';
  for (const line of lines) {
    if (!text) {
      text = line;
    } else if (/[.!؟?؛;:]$/.test(text)) {
      text += ` ${line}`;
    } else {
      // سطر جديد من غير علامة نهاية = وقفة قصيرة طبيعية، مش نقطة
      // تقطع الكلام ولا فراغ يخلي المحرك يتهجّى.
      text += `${arabic ? '،' : ','} ${line}`;
    }
  }
  return text
    .replace(/([.!؟?])\1+/g, '$1')
    .replace(/([،,؛;])\1+/g, '$1')
    .replace(/\s+([.!؟?،,؛;:])/g, '$1')
    .replace(/([.!؟?])(?=[^\s.!؟?])/g, '$1 ')
    .replace(/\s+/g, ' ')
    .trim();
}

function speechChunks(text: string): string[] {
  const platformMax = Speech.maxSpeechInputLength;
  const max = Number.isFinite(platformMax) && platformMax > 0 ? platformMax : text.length;
  if (text.length <= max) return [text];
  const sentences = text.match(/[^.!؟?]+[.!؟?]+["'»)]?\s*|[^.!؟?]+$/g) ?? [text];
  const chunks: string[] = [];
  let current = '';
  const pushLong = (part: string) => {
    let rest = part.trim();
    while (rest.length > max) {
      const window = rest.slice(0, max);
      const cut = Math.max(window.lastIndexOf('، '), window.lastIndexOf(', '), window.lastIndexOf(' '));
      const at = cut > max * 0.5 ? cut + 1 : max;
      chunks.push(rest.slice(0, at).trim());
      rest = rest.slice(at).trim();
    }
    if (rest) current = current ? `${current} ${rest}` : rest;
  };
  for (const sentence of sentences) {
    const part = sentence.trim();
    if (!part) continue;
    if (part.length > max) {
      if (current) { chunks.push(current); current = ''; }
      pushLong(part);
    } else if (!current || current.length + part.length + 1 <= max) {
      current = current ? `${current} ${part}` : part;
    } else {
      chunks.push(current);
      current = part;
    }
  }
  if (current) chunks.push(current);
  return chunks.filter(Boolean);
}

// اختيار أفضل صوت متاح على الجهاز للغة الرد (المحسّن أولًا، ثم
// نفس اللهجة، ثم نفس اللغة) بدل ترك المحرك لصوت افتراضي ممكن
// يكون رديئًا ويقرأ كلمة كلمة. النتيجة بتتخزن فمفيش تأخير بعد أول مرة.
const voiceCache = new Map<string, Promise<string | undefined>>();
function bestVoice(language: string): Promise<string | undefined> {
  const cached = voiceCache.get(language);
  if (cached) return cached;
  const promise = Speech.getAvailableVoicesAsync()
    .then((voices) => {
      const base = language.split('-')[0].toLowerCase();
      const score = (voice: Speech.Voice) => {
        const lang = voice.language.toLowerCase().replace('_', '-');
        if (!lang.startsWith(base)) return -1;
        let value = lang === language.toLowerCase() ? 40 : 20;
        if (voice.quality === Speech.VoiceQuality.Enhanced) value += 30;
        const id = `${voice.identifier} ${voice.name}`.toLowerCase();
        if (/compact|low|embedded/.test(id)) value -= 15;
        if (/network/.test(id)) value -= 5;
        return value;
      };
      return voices
        .map((voice) => ({ voice, value: score(voice) }))
        .filter((entry) => entry.value >= 0)
        .sort((a, b) => b.value - a.value)[0]?.voice.identifier;
    })
    .catch(() => undefined)
    .then((voice) => {
      // محرك الصوت ممكن ما يكونش جاهز أول مرة — ما نخزنش الفشل.
      if (!voice) voiceCache.delete(language);
      return voice;
    });
  voiceCache.set(language, promise);
  return promise;
}

export default function AiChat() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t, i18n } = useTranslation();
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
  // فشل جلب السجل حالة لوحده — عمره ما يتعرض كأنه «مفيش محادثات».
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);
  // نص آخر رسالة فشل إرسالها — بيرجع لصندوق الكتابة (لو فاضي) وزر
  // «حاول تاني» بيبعته، فالنص عمره ما يضيع مع الفشل.
  const [failedText, setFailedText] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  // الرد الكامل وصل من الخادم ويُعرض كلمة كلمة محليًا (لا بث خادمي حاليًا).
  const [streamingReply, setStreamingReply] = useState<StreamingReply | null>(null);
  const [stopRevealNonce, setStopRevealNonce] = useState(0);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [mode, setMode] = useState<NovaMode>('general');
  const [memory, setMemory] = useState('');
  const [memoryDraft, setMemoryDraft] = useState('');
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [autoSpeak, setAutoSpeak] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [selectedImage, setSelectedImage] = useState<{ uri: string; base64: string; width: number; height: number } | null>(null);
  const [expressionOverride, setExpressionOverride] = useState<NovaStatus | null>(null);
  const expressionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flashExpression = useCallback((expression: NovaStatus, ms = 1800) => {
    setExpressionOverride(expression);
    if (expressionTimerRef.current) clearTimeout(expressionTimerRef.current);
    expressionTimerRef.current = setTimeout(() => setExpressionOverride(null), ms);
  }, []);
  const flatRef = useRef<FlatList<AiMessage>>(null);
  // مرآة فورية لنص الصندوق: send بيكمل بعد انتظار الشبكة، ولازم
  // يعرف لو المستخدم كتب مسودة جديدة أثناء الانتظار عشان ما يمسحهاش.
  const inputRef = useRef('');
  // هل النص الفاشل رجع للصندوق فعلًا؟ لو أيوه، إرسال الصندوق
  // (حتى بعد تعديله) بيقفل حالة الفشل بدل ما زر الإعادة يفضل.
  const failedRestoredRef = useRef(false);
  // حارس فوري ضد ضغطتين قبل ما حالة sending تتحدث
  const sendingRef = useRef(false);
  const revealGenerationRef = useRef(0);
  // جيل النطق: إيقاف/بدء جديد يلغي أي رد صوتي قديم أو اختيار صوت
  // لسه شغال، فزر الإيقاف يشتغل فورًا حتى قبل ما النطق يبدأ فعليًا.
  const speechGenerationRef = useRef(0);
  // جيل تحميل المحادثة/السجل: رد تحميل قديم ما يكتبش فوق محادثة أحدث.
  const loadGenerationRef = useRef(0);
  const historyGenerationRef = useRef(0);
  // إيقاف أثناء التفكير: الرد اللي يوصل بعدها يتزامن في مكانه
  // (المحادثة اتحفظت على الخادم) بدل ما تبقى يتيمة بره الشاشة.
  const stoppedGenerationRef = useRef<number | null>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const updateInput = useCallback((value: string) => {
    inputRef.current = value;
    setInput(value);
  }, []);

  const prefsKey = profile ? `darklink:nova:prefs:${profile.id}` : null;
  useEffect(() => {
    if (!prefsKey) return;
    let alive = true;
    AsyncStorage.getItem(prefsKey)
      .then((raw) => {
        if (!alive || !raw) return;
        const prefs = JSON.parse(raw) as { mode?: NovaMode; memory?: string; autoSpeak?: boolean };
        if (prefs.mode && NOVA_MODES.includes(prefs.mode)) setMode(prefs.mode);
        if (typeof prefs.memory === 'string') { setMemory(prefs.memory); setMemoryDraft(prefs.memory); }
        if (typeof prefs.autoSpeak === 'boolean') setAutoSpeak(prefs.autoSpeak);
      })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [prefsKey]);

  const savePrefs = useCallback((next: { mode?: NovaMode; memory?: string; autoSpeak?: boolean }) => {
    if (next.mode) setMode(next.mode);
    if (typeof next.memory === 'string') { setMemory(next.memory); setMemoryDraft(next.memory); }
    if (typeof next.autoSpeak === 'boolean') setAutoSpeak(next.autoSpeak);
    if (!prefsKey) return;
    void AsyncStorage.setItem(prefsKey, JSON.stringify({
      mode: next.mode ?? mode,
      memory: next.memory ?? memory,
      autoSpeak: next.autoSpeak ?? autoSpeak,
    })).catch(() => undefined);
  }, [prefsKey, mode, memory, autoSpeak]);

  useSpeechRecognitionEvent('result', (event) => {
    const transcript = event.results[0]?.transcript?.trim();
    if (transcript) updateInput(transcript.slice(0, MAX_INPUT));
    if (event.isFinal) setListening(false);
  });
  useSpeechRecognitionEvent('end', () => setListening(false));
  useSpeechRecognitionEvent('error', () => setListening(false));

  const toggleListening = useCallback(async () => {
    if (listening) {
      ExpoSpeechRecognitionModule.stop();
      setListening(false);
      return;
    }
    try {
      const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!perm.granted) { setInlineError(t('ai.voiceDenied')); return; }
      setListening(true);
      ExpoSpeechRecognitionModule.start({
        lang: i18n.language?.startsWith('en') ? 'en-US' : 'ar-EG',
        interimResults: true,
        continuous: false,
        addsPunctuation: true,
      });
    } catch {
      setListening(false);
      setInlineError(t('ai.voiceUnavailable'));
    }
  }, [i18n.language, listening, t]);

  const stopSpeaking = useCallback(() => {
    speechGenerationRef.current += 1;
    Speech.stop();
    setSpeakingId(null);
  }, []);

  const speakMessage = useCallback((m: AiMessage) => {
    if (speakingId === m.id) {
      stopSpeaking();
      return;
    }
    const clean = spokenText(m.content);
    if (!clean) return;
    // لغة النطق من أغلبية الرد، مش من أول كلمة عربي عابرة جوه رد إنجليزي.
    const arabicLetters = (clean.match(/[\u0600-\u06FF]/g) ?? []).length;
    const latinLetters = (clean.match(/[A-Za-z]/g) ?? []).length;
    const arabic = arabicLetters >= latinLetters;
    const language = arabic ? 'ar-EG' : 'en-US';
    const generation = speechGenerationRef.current + 1;
    speechGenerationRef.current = generation;
    Speech.stop();
    setSpeakingId(m.id);
    void bestVoice(language).then((voice) => {
      if (speechGenerationRef.current !== generation) return;
      const chunks = speechChunks(clean);
      const clearIfCurrent = () => {
        if (speechGenerationRef.current === generation) setSpeakingId(null);
      };
      chunks.forEach((chunk, index) => {
        const last = index === chunks.length - 1;
        Speech.speak(chunk, {
          language,
          voice,
          // إيقاع طبيعي على مهله: العربي أهدى سنة، من غير تهجئة كلمة كلمة.
          rate: arabic ? 0.95 : 0.98,
          pitch: 1,
          onDone: last ? clearIfCurrent : undefined,
          onStopped: clearIfCurrent,
          onError: clearIfCurrent,
        });
      });
    });
  }, [speakingId, stopSpeaking]);

  useEffect(() => () => {
    speechGenerationRef.current += 1;
    Speech.stop();
    ExpoSpeechRecognitionModule.abort();
  }, []);

  const pickImage = useCallback(async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) { setInlineError(t('ai.imageDenied')); return; }
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
    if (res.canceled || !res.assets[0]) return;
    try {
      const asset = res.assets[0];
      const ctx = ImageManipulator.manipulate(asset.uri);
      if (asset.width > 1024) ctx.resize({ width: 1024 });
      const rendered = await ctx.renderAsync();
      const saved = await rendered.saveAsync({ format: SaveFormat.JPEG, compress: 0.72, base64: true });
      if (saved.base64) setSelectedImage({ uri: saved.uri, base64: saved.base64, width: saved.width, height: saved.height });
    } catch {
      setInlineError(t('ai.imageFailed'));
    }
  }, [t]);

  const mdStyles = useMemo(() => {
    const make = (rtl: boolean) => ({
      body: {
        color: colors.text,
        fontSize: fonts.sizes.md,
        lineHeight: 24,
        width: '100%' as const,
        textAlign: rtl ? 'right' as const : 'left' as const,
        writingDirection: rtl ? 'rtl' as const : 'ltr' as const,
      },
      paragraph: {
        marginTop: 4,
        marginBottom: 8,
        flexWrap: 'wrap' as const,
        flexDirection: rtl ? 'row-reverse' as const : 'row' as const,
        alignItems: 'flex-start' as const,
        justifyContent: 'flex-start' as const,
        width: '100%' as const,
      },
      text: { flexShrink: 1 },
      textgroup: { flexShrink: 1 },
      heading1: { color: colors.text, fontSize: fonts.sizes.lg, fontWeight: '700' as const, flexDirection: rtl ? 'row-reverse' as const : 'row' as const, width: '100%' as const, marginTop: 10, marginBottom: 6 },
      heading2: { color: colors.text, fontSize: fonts.sizes.md, fontWeight: '700' as const, flexDirection: rtl ? 'row-reverse' as const : 'row' as const, width: '100%' as const, marginTop: 10, marginBottom: 6 },
      heading3: { color: colors.text, fontSize: fonts.sizes.md, fontWeight: '700' as const, flexDirection: rtl ? 'row-reverse' as const : 'row' as const, width: '100%' as const, marginTop: 8, marginBottom: 4 },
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
        width: '100%' as const,
      },
      code_block: {
        color: colors.text,
        backgroundColor: colors.glassStrong,
        borderRadius: radius.md,
        padding: spacing.sm,
        width: '100%' as const,
      },
      blockquote: {
        backgroundColor: colors.glass,
        borderStartColor: colors.primary,
        borderStartWidth: 3,
        paddingHorizontal: spacing.sm,
        width: '100%' as const,
      },
      bullet_list: { color: colors.text, width: '100%' as const, marginBottom: 8 },
      ordered_list: { color: colors.text, width: '100%' as const, marginBottom: 8 },
      list_item: {
        flexDirection: rtl ? 'row-reverse' as const : 'row' as const,
        justifyContent: 'flex-start' as const,
        alignItems: 'flex-start' as const,
        width: '100%' as const,
        marginBottom: 4,
      },
      bullet_list_icon: { marginStart: 4, marginEnd: 8, color: colors.primaryBright },
      bullet_list_content: { flex: 1, flexShrink: 1 },
      ordered_list_icon: { marginStart: 4, marginEnd: 8, color: colors.primaryBright },
      ordered_list_content: { flex: 1, flexShrink: 1 },
      table: { borderRadius: radius.sm, width: '100%' as const },
      thead: { backgroundColor: colors.glassStrong },
      th: { color: colors.text, fontWeight: '700' as const, padding: 6, flex: 1 },
      td: { color: colors.text, padding: 6, flex: 1 },
      tr: { flexDirection: rtl ? 'row-reverse' as const : 'row' as const, width: '100%' as const },
    });
    return { rtl: make(true), ltr: make(false) };
  }, [colors]);

  // العدّاد مخفي في العادي؛ الصفر بس هو اللي يظهر (رسالة هادية
  // وحظر قبل الكتابة). المجهول (null) ما يحظرش — الخادم هو الحكم.
  const limitReached = remaining === 0;

  const loadRemaining = useCallback(async () => {
    if (!profile) return;
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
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
    // فشل جلب الاستخدام = العدد مجهول، مش صفر استخدام: ما نخترعش
    // «باقي الكل» ولا نحظر حد على رقم ما وصلناش.
    if (usageRes.error) {
      setRemaining(null);
      return;
    }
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

  const loadMessages = useCallback(async (convId: string, generation?: number) => {
    const { data, error } = await supabase
      .from('ai_messages')
      .select('id, role, content, created_at')
      .eq('conversation_id', convId)
      .order('created_at', { ascending: false })
      .limit(200);
    // فشل الجلب ما يمسحش المعروض — خصوصًا بعد إرسال ناجح،
    // الرسالة المتفائلة تفضل ظاهرة بدل ما تختفي فجأة. وبنقول
    // الحقيقة بخطأ ظاهر بدل شاشة فاضية توحي إن مفيش رسايل.
    if (generation !== undefined && generation !== loadGenerationRef.current) return;
    if (error || !data) {
      setInlineError(t('common.loadFailed'));
      return;
    }
    setMessages((data as AiMessage[]).slice().reverse());
  }, [t]);

  const loadHistory = useCallback(async () => {
    const generation = ++historyGenerationRef.current;
    setHistoryLoading(true);
    const { data, error } = await supabase
      .from('ai_conversations')
      .select('id, title, updated_at')
      .order('updated_at', { ascending: false })
      .limit(50);
    if (generation !== historyGenerationRef.current) return;
    setHistoryLoading(false);
    if (error || !data) {
      // فشل الشبكة مش سجل فاضي: نقول الحقيقة ونسيب أي قائمة
      // معروضة زي ما هي، مع زر إعادة محاولة.
      const msg = error?.message ?? '';
      setHistoryError(/fetch|network|Failed to fetch/i.test(msg) ? t('ai.offline') : t('ai.historyLoadFailed'));
      return;
    }
    setHistoryError(null);
    setConversations(data as AiConversation[]);
  }, [t]);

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

  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (alive) setReduceMotion(enabled);
      })
      .catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);

  const cancelReveal = useCallback(() => {
    stoppedGenerationRef.current = null;
    revealGenerationRef.current += 1;
    stopSpeaking();
    setStreamingReply(null);
    sendingRef.current = false;
    setSending(false);
    setThinking(false);
  }, [stopSpeaking]);

  useFocusEffect(
    useCallback(() => {
      if (view === 'history') loadHistory();
    }, [view, loadHistory]),
  );

  const openConversation = useCallback(
    async (conv: AiConversation) => {
      cancelReveal();
      const generation = ++loadGenerationRef.current;
      setConversationId(conv.id);
      setInlineError(null);
      setFailedText(null);
      failedRestoredRef.current = false;
      setMessages([]);
      setView('chat');
      setLoading(true);
      await loadMessages(conv.id, generation);
      if (generation === loadGenerationRef.current) setLoading(false);
    },
    [cancelReveal, loadMessages],
  );

  const startNewChat = useCallback(() => {
    cancelReveal();
    loadGenerationRef.current += 1;
    setLoading(false);
    setConversationId(null);
    setMessages([]);
    setInlineError(null);
    // النص الفاشل يفضل في الصندوق لو كان رجع له — ما نمسحش كتابة
    // المستخدم، بس زر إعادة المحاولة بتاع المحادثة القديمة يروح.
    setFailedText(null);
    failedRestoredRef.current = false;
    setView('chat');
  }, [cancelReveal]);

  const deleteConversation = useCallback(
    (conv: AiConversation) => {
      appAlert(t('ai.deleteTitle'), t('ai.deleteBody'), [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('common.delete'),
          style: 'destructive',
          onPress: async () => {
            const { error } = await supabase.from('ai_conversations').delete().eq('id', conv.id);
            if (error) {
              appAlert(t('common.error'), t('common.loadFailed'));
              return;
            }
            if (conv.id === conversationId) startNewChat();
            loadHistory();
          },
        },
      ]);
    },
    [conversationId, loadHistory, startNewChat, t],
  );

  const send = useCallback(
    async (
      rawText?: string,
      opts?: { regenerate?: boolean; displayText?: string; backendText?: string },
    ) => {
      const regenerate = opts?.regenerate === true;
      const image = regenerate ? null : selectedImage;
      let text = (rawText ?? inputRef.current).trim();
      if (regenerate) text = t('ai.regenerate');
      if (!text && image) text = t('ai.explainImage');
      if (!text || sendingRef.current) return;
      if (text.length > MAX_INPUT && !opts?.backendText) return;
      // بحث داخل التطبيق: نتائج حقيقية قابلة للفتح، من غير استهلاك حد Nova.
      const searchMatch = !regenerate && !image
        ? text.match(/^(?:ابحث|دور|دوّر|search|find)(?:\s+عن|\s+على)?\s+(.+)$/i)
        : null;
      if (searchMatch) {
        const query = searchMatch[1].trim();
        if (inputRef.current.trim() === text) updateInput('');
        const userMsg: AiMessage = { id: `tmp-${makeRequestId()}`, role: 'user', content: text, created_at: new Date().toISOString() };
        setMessages((prev) => [...prev, userMsg].slice(-200));
        revealGenerationRef.current += 1;
        const searchGeneration = revealGenerationRef.current;
        sendingRef.current = true;
        setSending(true);
        setThinking(true);
        try {
          const [profiles, postsRes] = await Promise.all([
            fetchDiscover(0, query).catch(() => []),
            supabase.from('posts').select('id, body, created_at').eq('is_hidden', false)
              .ilike('body', `%${query.replace(/[%_]/g, '')}%`)
              .order('created_at', { ascending: false }).limit(5),
          ]);
          const actions: NovaAction[] = [
            ...profiles.slice(0, 5).map((pr) => ({
              kind: 'profile' as const, id: pr.id,
              title: pr.shown_name || pr.username || 'DARKLINK',
              subtitle: pr.username ? `@${pr.username}` : pr.public_code ?? undefined,
            })),
            ...((postsRes.data ?? []) as { id: string; body: string | null }[]).map((post) => ({
              kind: 'post' as const, id: post.id,
              title: (post.body ?? '').slice(0, 80) || t('ai.post'),
              subtitle: t('ai.openPost'),
            })),
          ];
          if (revealGenerationRef.current !== searchGeneration) return;
          if (!actions.length) flashExpression('surprised');
          setMessages((prev) => [...prev, {
            id: `search-${makeRequestId()}`, role: 'assistant' as const,
            content: actions.length ? t('ai.searchResults', { query }) : t('ai.noSearchResults', { query }),
            created_at: new Date().toISOString(), actions,
          }].slice(-200));
        } finally {
          if (revealGenerationRef.current === searchGeneration) {
            sendingRef.current = false;
            setSending(false);
            setThinking(false);
          }
        }
        return;
      }

      // تعديل صورة أساسي على الجهاز (قص/تدوير/قلب/تصغير) — التوليدي غير متاح.
      const editOp = image && /(قص|مربع|لف|دوّر|تدوير|اقلب|قلب|صغّر|صغر|crop|rotate|flip|resize)/i.test(text)
        ? text : null;
      if (image && editOp) {
        if (inputRef.current.trim() === text) updateInput('');
        setSelectedImage(null);
        const userMsg: AiMessage = { id: `tmp-${makeRequestId()}`, role: 'user', content: text, created_at: new Date().toISOString(), imageUri: image.uri };
        setMessages((prev) => [...prev, userMsg].slice(-200));
        revealGenerationRef.current += 1;
        const editGeneration = revealGenerationRef.current;
        sendingRef.current = true;
        setSending(true);
        setThinking(true);
        try {
          const ctx = ImageManipulator.manipulate(image.uri);
          if (/مربع|قص|square|crop/i.test(text)) {
            // مربع من المنتصف بأصغر بُعد — الصورة العرضية ارتفاعها
            // أقل من 1024 فقص 1024×1024 من الزاوية كان بيفشل/يقطع.
            const side = Math.min(image.width, image.height);
            ctx.crop({
              originX: Math.floor((image.width - side) / 2),
              originY: Math.floor((image.height - side) / 2),
              width: side,
              height: side,
            });
          }
          else if (/لف|دوّر|تدوير|rotate/i.test(text)) ctx.rotate(90);
          else if (/رأسي|vertical/i.test(text)) ctx.flip('vertical');
          else if (/اقلب|قلب|flip/i.test(text)) ctx.flip('horizontal');
          else if (image.width > 640) ctx.resize({ width: 640 });
          const rendered = await ctx.renderAsync();
          const saved = await rendered.saveAsync({ format: SaveFormat.JPEG, compress: 0.9 });
          if (revealGenerationRef.current !== editGeneration) return;
          setMessages((prev) => [...prev, {
            id: `edit-${makeRequestId()}`, role: 'assistant' as const, content: t('ai.editedImage'),
            created_at: new Date().toISOString(), imageUri: saved.uri,
          }].slice(-200));
        } catch {
          if (revealGenerationRef.current === editGeneration) setInlineError(t('ai.imageFailed'));
        } finally {
          if (revealGenerationRef.current === editGeneration) {
            sendingRef.current = false;
            setSending(false);
            setThinking(false);
          }
        }
        return;
      }

      // الحد اليومي بيحظر رسائل Nova بس — البحث والتعديل المحليين
      // فوق ما بيستهلكوش الحد وبيشتغلوا حتى لو خلص.
      if (limitReached) return;

      // ذاكرة صريحة: «افتكر إن...» تتخزن لحسابك على الجهاز.
      let effectiveMemory = memory;
      const rememberMatch = !regenerate ? text.match(/^(?:افتكر|تذكر|احفظ)(?:\s+إن|\s+ان)?\s+(.+)$/i) : null;
      if (rememberMatch) {
        effectiveMemory = [memory, rememberMatch[1].trim()].filter(Boolean).join('\n').slice(-500);
        savePrefs({ memory: effectiveMemory });
      }

      // تلخيص منشور من رابط/معرف: نجلب نصه الحقيقي ونبعته للتلخيص.
      let backendText = opts?.backendText ?? text;
      const postIdMatch = text.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
      if (!regenerate && postIdMatch && /(لخص|تلخيص|summar)/i.test(text)) {
        const { data: post } = await supabase.from('posts').select('body').eq('id', postIdMatch[0]).maybeSingle();
        if (post?.body) backendText = `${t('ai.summarizePostPrompt')}\n\n${String(post.body).slice(0, 1600)}`;
      }
      const displayText = opts?.displayText ?? text;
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
      revealGenerationRef.current += 1;
      const generation = revealGenerationRef.current;
      sendingRef.current = true;
      setSending(true);
      setThinking(true);
      // رسالة المستخدم تظهر فورًا (متفائلة) — الرد بييجي من الـ Function.
      const tempId = `tmp-${makeRequestId()}`;
      const userMsg: AiMessage = {
        id: tempId,
        role: 'user',
        content: displayText,
        created_at: new Date().toISOString(),
        imageUri: image?.uri,
      };
      if (!regenerate) setMessages((prev) => [...prev, userMsg].slice(-200));
      if (image) setSelectedImage(null);
      // فشل الإرسال: شيل الفقاعة المتفائلة ورجّع النص لصندوق
      // الكتابة لو فاضي، ولو فيه مسودة جديدة النص يفضل محفوظ
      // لزر «حاول تاني» — النص عمره ما يضيع.
      const failSend = (message: string) => {
        setInlineError(message);
        if (regenerate) return;
        if (image) setSelectedImage(image);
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
      let revealStarted = false;
      try {
        const { data, error } = await supabase.functions.invoke('darklink-ai-chat', {
          body: {
            message: backendText,
            conversation_id: conversationId,
            request_id: makeRequestId(),
            mode,
            memory_preferences: effectiveMemory,
            regenerate,
            image_base64: image?.base64,
            image_mime: image ? 'image/jpeg' : undefined,
          },
        });
        // إيقاف أثناء الانتظار: الرد اتحفظ على الخادم خلاص، فنزامن
        // المحادثة في مكانها بدل ما تبقى يتيمة والرسالة الجاية تبدأ
        // محادثة جديدة. محادثة جديدة/فتح سجل بعد الإيقاف يلغي المزامنة.
        if (revealGenerationRef.current !== generation) {
          const stoppedHere =
            stoppedGenerationRef.current === generation &&
            revealGenerationRef.current === generation + 1;
          stoppedGenerationRef.current = null;
          const orphan = (data as { conversation_id?: string; remaining_today?: number } | null) ?? {};
          if (!error && stoppedHere && orphan.conversation_id) {
            if (typeof orphan.remaining_today === 'number') setRemaining(orphan.remaining_today);
            setConversationId(orphan.conversation_id);
            await loadMessages(orphan.conversation_id, loadGenerationRef.current);
          }
          return;
        }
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
          // لو الرفض بسبب الحد اليومي، زامن العدد عشان الحظر
          // الهادي يظهر فورًا بدل ما المستخدم يكتب ويتفاجئ تاني.
          void loadRemaining();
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
        const fullReply = typeof reply.reply === 'string' ? reply.reply : '';
        if (!fullReply) {
          await loadMessages(reply.conversation_id);
          return;
        }
        // الخادم حفظ الرسالتين قبل الرد؛ نعرض النص كلمة كلمة محليًا،
        // وبعد الاكتمال/الإيقاف نزامن السجل المحفوظ من قاعدة البيانات.
        setThinking(false);
        revealStarted = true;
        const streamId = `stream-${tempId}`;
        setStreamingReply({
          id: streamId,
          content: fullReply,
          created_at: new Date().toISOString(),
          conversationId: reply.conversation_id,
        });
        // الصوت مستقل عن الإظهار كلمة كلمة: يبدأ بالرد الكامل فور
        // وصوله ويتكلم طبيعي على مهله، مش يستنى الإظهار يخلص.
        if (autoSpeak) {
          speakMessage({
            id: streamId,
            role: 'assistant',
            content: fullReply,
            created_at: new Date().toISOString(),
          });
        }
        // sending يفضل مقفولًا أثناء الإظهار؛ زر الإيقاف ينهيه فورًا.
        return;
      } catch {
        if (revealGenerationRef.current === generation) failSend(t('ai.offline'));
      } finally {
        if (!revealStarted && revealGenerationRef.current === generation) {
          sendingRef.current = false;
          setSending(false);
          setThinking(false);
        }
      }
    },
    [conversationId, loadMessages, t, failedText, updateInput, selectedImage, memory, mode, savePrefs, flashExpression, limitReached, loadRemaining, autoSpeak, speakMessage],
  );

  // إعادة محاولة النص الفاشل نفسه — ولو الصندوق فيه مسودة تانية
  // (أو النص اتعدّل بعد ما رجع) المسودة تفضل زي ما هي، وزر
  // الإرسال العادي يبعتها هي.
  const retryFailed = useCallback(() => {
    if (!failedText || sending) return;
    void send(failedText);
  }, [failedText, sending, send]);

  // إغلاق فقاعة الخطأ من غير ما النص الفاشل يضيع: لو كان رجع
  // للصندوق أصلًا يفضل فيه، ولو كان محفوظ على جنب عشان فيه
  // مسودة، بيتلزق تحت المسودة في الصندوق قبل ما نقفل.
  const dismissError = useCallback(() => {
    if (failedText && !failedRestoredRef.current) {
      const draft = inputRef.current.trim();
      updateInput(draft ? `${draft}\n${failedText}` : failedText);
    }
    setInlineError(null);
    setFailedText(null);
    failedRestoredRef.current = false;
  }, [failedText, updateInput]);

  const finishReveal = useCallback(
    (reply: StreamingReply) => {
      const generation = revealGenerationRef.current;
      setStreamingReply((cur) => (cur?.id === reply.id ? null : cur));
      // ثبّت الرد الكامل فورًا ثم زامن النسخة المحفوظة في الخلفية؛
      // فشل المزامنة لا يخفي الرد ولا يكسر السجل.
      setMessages((prev) =>
        prev.some((m) => m.id === reply.id)
          ? prev
          : [...prev, { id: reply.id, role: 'assistant', content: reply.content, created_at: reply.created_at }],
      );
      sendingRef.current = false;
      setSending(false);
      setThinking(false);
      flashExpression('happy');
      void (async () => {
        const { data, error } = await supabase
          .from('ai_messages')
          .select('id, role, content, created_at')
          .eq('conversation_id', reply.conversationId)
          .order('created_at', { ascending: false })
          .limit(200);
        if (error || !data) return;
        // إرسال/محادثة جديدة أثناء المزامنة يلغي النسخة القديمة حتى
        // لا تمسح رسالة متفائلة أو ردًا يجري إظهاره.
        if (revealGenerationRef.current !== generation || sendingRef.current) return;
        setMessages((data as AiMessage[]).slice().reverse());
      })();
    },
    [flashExpression],
  );

  // إيقاف أثناء التفكير/البحث/التعديل: نعلّم الجيل الحالي عشان
  // الرد اللي يوصل بعده يتزامن (محادثة الخادم) بدل ما يضيع.
  const stopThinking = useCallback(() => {
    stoppedGenerationRef.current = revealGenerationRef.current;
    revealGenerationRef.current += 1;
    sendingRef.current = false;
    setSending(false);
    setThinking(false);
  }, []);

  const stopReveal = useCallback(() => {
    if (!streamingReply) return;
    // زر الإيقاف أثناء الرد يوقف الإظهار والصوت معًا.
    if (speakingId === streamingReply.id) stopSpeaking();
    setStopRevealNonce((n) => n + 1);
  }, [speakingId, stopSpeaking, streamingReply]);

  const summarizeConversation = useCallback(() => {
    const transcript = messages.slice(-20)
      .map((m) => `${m.role === 'user' ? t('ai.you') : 'Nova AI'}: ${m.content}`)
      .join('\n').slice(-1700);
    if (!transcript) return;
    void send(t('ai.summarizeConversation'), {
      displayText: t('ai.summarizeConversation'),
      backendText: `${t('ai.summarizeConversationPrompt')}\n\n${transcript}`,
    });
  }, [messages, send, t]);

  const regenerateLast = useCallback(() => {
    if (!conversationId || sending) return;
    void send(undefined, { regenerate: true });
  }, [conversationId, sending, send]);

  const copyText = useCallback(async (id: string, text: string) => {
    await Clipboard.setStringAsync(text);
    void Haptics.selectionAsync().catch(() => undefined);
    setCopiedId(id);
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = setTimeout(
      () => setCopiedId((cur) => (cur === id ? null : cur)),
      1800,
    );
  }, []);

  const copyMessage = useCallback(
    (m: AiMessage) => copyText(m.id, m.content),
    [copyText],
  );

  // قائمة ضغطة مطوّلة واحدة للطرفين: نسخ دايمًا، واستماع/إعادة
  // توليد لرسائل Nova — و«اتنسخ» بتظهر جوه الفقاعة نفسها.
  const openMessageMenu = useCallback(
    (m: AiMessage, canRegenerate: boolean) => {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
      appAlert(m.role === 'assistant' ? 'Nova AI' : t('ai.you'), undefined, [
        { text: t('common.copy'), onPress: () => void copyMessage(m) },
        ...(m.role === 'assistant'
          ? [{
              text: speakingId === m.id ? t('ai.stopListening') : t('ai.listen'),
              onPress: () => speakMessage(m),
            }]
          : []),
        ...(canRegenerate && conversationId && !sending && !limitReached
          ? [{ text: t('ai.regenerate'), onPress: regenerateLast }]
          : []),
        { text: t('common.cancel'), style: 'cancel' as const },
      ]);
    },
    [copyMessage, speakMessage, speakingId, conversationId, sending, limitReached, regenerateLast, t],
  );

  // أثناء الإظهار: النسخ بيفرّق بوضوح بين الجزء الظاهر والرد كاملًا.
  const openStreamingMenu = useCallback(
    (reply: StreamingReply, visibleText: string) => {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
      const partial = visibleText.trim().length > 0 && visibleText.length < reply.content.length;
      appAlert('Nova AI', undefined, [
        ...(partial
          ? [{ text: t('ai.copyVisible'), onPress: () => void copyText(reply.id, visibleText) }]
          : []),
        { text: partial ? t('ai.copyFull') : t('common.copy'), onPress: () => void copyText(reply.id, reply.content) },
        {
          text: speakingId === reply.id ? t('ai.stopListening') : t('ai.listen'),
          onPress: () => speakMessage({
            id: reply.id,
            role: 'assistant',
            content: partial ? visibleText : reply.content,
            created_at: reply.created_at,
          }),
        },
        { text: t('common.cancel'), style: 'cancel' as const },
      ]);
    },
    [copyText, speakMessage, speakingId, t],
  );

  const listData = useMemo(() => [...messages].reverse(), [messages]);

  const novaExpression: NovaStatus = listening
    ? 'listening'
    : inlineError
      ? 'error'
      : thinking
        ? 'thinking'
        : streamingReply
          ? speakingId ? 'speaking' : 'typing'
          : speakingId
            ? 'speaking'
            : expressionOverride ?? 'idle';
  const lastAssistantId = [...messages].reverse().find((m) => m.role === 'assistant')?.id;
  const renderMessage = useCallback(
    ({ item }: { item: AiMessage }) => (
      <MessageBubble
        item={item}
        styles={styles}
        mdStyles={mdStyles}
        colors={colors}
        copied={copiedId === item.id}
        speaking={speakingId === item.id}
        copiedLabel={t('ai.copied')}
        speakingLabel={t('ai.status_speaking')}
        optionsHint={t('ai.messageOptions')}
        shareLabel={t('ai.shareImage')}
        onLongPress={() => openMessageMenu(item, item.id === lastAssistantId)}
      />
    ),
    [styles, mdStyles, t, colors, copiedId, speakingId, lastAssistantId, openMessageMenu],
  );

  if (!profile) return <Screen>{null}</Screen>;

  return (
    <Screen style={Platform.OS === 'web' ? { height: winH } : undefined}>
      <KeyboardAvoidingView automaticOffset
        style={{ flex: 1 }}
        behavior="padding">
        {/* الهيدر — زر رجوع دايمًا موجود */}
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()} style={styles.headerBtn} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('misc.a11yBack')}>
            <Ionicons name={isAppRTL() ? 'chevron-forward' : 'chevron-back'} size={24} color={colors.text} />
          </TouchableOpacity>
          <View style={styles.headerCenter}>
            <View>
              <Text style={styles.headerTitle}>Nova AI</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: novaExpression === 'error' ? colors.danger : colors.success }} />
                <Text style={[styles.headerStatus, novaExpression === 'error' && { color: colors.danger }]}>{t(`ai.status_${novaExpression}`)}</Text>
              </View>
            </View>
          </View>
          <View style={styles.headerActions}>
            <TouchableOpacity
              onPress={() => (view === 'history' ? setView('chat') : (setView('history'), loadHistory()))}
              style={styles.headerBtn}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={view === 'history' ? t('common.back') : t('ai.history')}>
              <Ionicons
                name={view === 'history' ? 'chatbubbles-outline' : 'time-outline'}
                size={22}
                color={colors.text}
              />
            </TouchableOpacity>
            <TouchableOpacity onPress={startNewChat} style={styles.headerBtn} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('ai.newChat')}>
              <Ionicons name="create-outline" size={22} color={colors.text} />
            </TouchableOpacity>
          </View>
        </View>

        {view === 'history' ? (
          <View style={{ flex: 1, marginHorizontal: spacing.md - spacing.lg }}>
            <Text style={styles.sectionTitle}>{t('ai.history')}</Text>
            {historyLoading && conversations.length === 0 ? (
              <SkeletonList />
            ) : historyError && conversations.length === 0 ? (
              <View style={styles.emptyWrap}>
                <Text style={styles.emptyText}>{historyError}</Text>
                <TouchableOpacity
                  onPress={() => loadHistory()}
                  accessibilityRole="button"
                  style={styles.historyRetryBtn}>
                  <Ionicons name="refresh" size={16} color={colors.primaryBright} />
                  <Text style={styles.historyRetryText}>{t('common.retry')}</Text>
                </TouchableOpacity>
              </View>
            ) : conversations.length === 0 ? (
              <View style={styles.emptyWrap}>
                <Text style={styles.emptyText}>{t('ai.noHistory')}</Text>
              </View>
            ) : (
              <>
              {historyError ? (
                <View style={styles.historyErrorBar}>
                  <Text style={[styles.historyErrorText, { flex: 1 }]}>{historyError}</Text>
                  <TouchableOpacity
                    onPress={() => loadHistory()}
                    accessibilityRole="button"
                    hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}>
                    <Text style={styles.historyRetryText}>{t('common.retry')}</Text>
                  </TouchableOpacity>
                </View>
              ) : null}
              <FlatList
                data={conversations}
                keyExtractor={(c) => c.id}
                showsVerticalScrollIndicator={false}
                renderItem={({ item }) => (
                  <View style={styles.convCard}>
                    <TouchableOpacity
                      style={{ flex: 1, flexShrink: 1, minHeight: 44, justifyContent: 'center' }}
                      onPress={() => openConversation(item)}
                      accessibilityRole="button"
                      accessibilityLabel={item.title || 'Nova AI'}>
                      <Text style={styles.convTitle} numberOfLines={1}>
                        {item.title || 'Nova AI'}
                      </Text>
                      <Text style={styles.convDate}>{fmtDate(item.updated_at)}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => deleteConversation(item)}
                      hitSlop={12}
                      style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
                      accessibilityRole="button"
                      accessibilityLabel={`${t('common.delete')} ${item.title || 'Nova AI'}`}>
                      <Ionicons name="trash-outline" size={20} color={colors.danger} />
                    </TouchableOpacity>
                  </View>
                )}
              />
              </>
            )}
          </View>
        ) : loading ? (
          <View style={{ flex: 1, marginHorizontal: spacing.md - spacing.lg, paddingTop: spacing.md }}>
            <SkeletonChatRow />
            <SkeletonChatRow />
            <SkeletonChatRow />
          </View>
        ) : messages.length === 0 ? (
          <View style={{ flex: 1 }} />
        ) : (
          <FlatList
            style={{ flex: 1, marginHorizontal: spacing.md - spacing.lg }}
            ref={flatRef}
            data={listData}
            keyExtractor={(m) => m.id}
            inverted
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ paddingVertical: spacing.sm }}
            initialNumToRender={12}
            maxToRenderPerBatch={8}
            windowSize={11}
            updateCellsBatchingPeriod={50}
            renderItem={renderMessage}
            ListHeaderComponent={
              streamingReply ? (
                <StreamingAssistantBubble
                  key={streamingReply.id}
                  reply={streamingReply}
                  reduceMotion={reduceMotion}
                  stopNonce={stopRevealNonce}
                  onDone={finishReveal}
                  styles={styles}
                  copied={copiedId === streamingReply.id}
                  copiedLabel={t('ai.copied')}
                  optionsHint={t('ai.messageOptions')}
                  onLongPress={(visibleText) => openStreamingMenu(streamingReply, visibleText)}
                />
              ) : thinking ? (
                <NovaWaitingBubble
                  styles={styles}
                  dotColor={colors.primaryBright}
                  reduceMotion={reduceMotion}
                  accessibilityLabel={t('ai.status_thinking')}
                />
              ) : undefined
            }
          />
        )}

        {view === 'chat' && (
          <Reanimated.View style={[styles.composerWrap, composerMarginStyle]}>
            {inlineError ? (
              <View style={styles.errorBubble}>
                <Text style={styles.errorText}>{inlineError}</Text>
                <View style={styles.errorActions}>
                  {failedText && !limitReached ? (
                    <TouchableOpacity
                      onPress={retryFailed}
                      disabled={sending}
                      hitSlop={4}
                      accessibilityRole="button"
                      accessibilityState={{ disabled: sending }}
                      style={[styles.retryBtn, { opacity: sending ? 0.45 : 1 }]}>
                      <Ionicons name="refresh" size={16} color={colors.white} />
                      <Text style={styles.retryText}>{t('common.retry')}</Text>
                    </TouchableOpacity>
                  ) : null}
                  <TouchableOpacity
                    onPress={dismissError}
                    hitSlop={4}
                    accessibilityRole="button"
                    accessibilityLabel={t('ai.dismissError')}
                    style={styles.retryBtn}>
                    <Ionicons name="close" size={16} color={colors.white} />
                    <Text style={styles.retryText}>{t('common.close')}</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : null}
            <View style={styles.optionsRow}>
              <TouchableOpacity
                style={styles.optionsBtn}
                accessibilityRole="button"
                accessibilityState={{ expanded: optionsOpen }}
                accessibilityLabel={t('common.more')}
                onPress={() => setOptionsOpen((v) => !v)}>
                <Ionicons name="options-outline" size={18} color={colors.muted} />
                <Text style={styles.optionsText}>{t('common.more')}</Text>
                <Ionicons name={optionsOpen ? 'chevron-down' : 'chevron-up'} size={15} color={colors.muted} />
              </TouchableOpacity>
            </View>
            {optionsOpen ? (
            <>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.toolbar}>
              {([
                ['general', t('ai.modeGeneral')], ['writing', t('ai.modeWriting')],
                ['simple', t('ai.modeSimple')], ['postIdeas', t('ai.modePostIdeas')],
              ] as [NovaMode, string][]).map(([value, label]) => (
                <TouchableOpacity
                  key={value}
                  style={[styles.modeChip, mode === value && styles.modeChipActive]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: mode === value }}
                  onPress={() => savePrefs({ mode: value })}>
                  <Text style={[styles.modeChipText, mode === value && styles.modeChipTextActive]}>{label}</Text>
                </TouchableOpacity>
              ))}
              <TouchableOpacity style={styles.modeChip} accessibilityRole="button" accessibilityState={{ expanded: memoryOpen }} onPress={() => setMemoryOpen((v) => !v)}>
                <Text style={styles.modeChipText}>{t('ai.memory')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modeChip, autoSpeak && styles.modeChipActive]}
                accessibilityRole="button"
                accessibilityState={{ selected: autoSpeak }}
                onPress={() => savePrefs({ autoSpeak: !autoSpeak })}>
                <Text style={[styles.modeChipText, autoSpeak && styles.modeChipTextActive]}>{t('ai.autoSpeak')}</Text>
              </TouchableOpacity>
              {messages.length > 1 ? (
                <TouchableOpacity style={[styles.modeChip, limitReached && { opacity: 0.45 }]} onPress={summarizeConversation} disabled={sending || limitReached} accessibilityState={{ disabled: sending || limitReached }}>
                  <Text style={styles.modeChipText}>{t('ai.summarizeConversation')}</Text>
                </TouchableOpacity>
              ) : null}
            </ScrollView>
            {memoryOpen ? (
              <View style={styles.memoryPanel}>
                <TextInput
                  value={memoryDraft}
                  onChangeText={setMemoryDraft}
                  placeholder={t('ai.memoryPlaceholder')}
                  placeholderTextColor={colors.muted}
                  multiline
                  maxLength={500}
                  style={styles.memoryInput}
                />
                <View style={styles.memoryActions}>
                  <TouchableOpacity style={styles.actionBtn} onPress={() => { savePrefs({ memory: memoryDraft.trim() }); setMemoryOpen(false); }}>
                    <Text style={styles.copyBtn}>{t('common.save')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.actionBtn} onPress={() => { savePrefs({ memory: '' }); setMemoryOpen(false); }}>
                    <Text style={styles.copyBtn}>{t('common.delete')}</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : null}
            {messages.length > 0 && !sending && !streamingReply ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.toolbar}>
                {[t('ai.followSimple'), t('ai.followExample'), t('ai.followPostIdeas'), t('ai.followSearch')].map((suggestion) => (
                  <TouchableOpacity key={suggestion} style={[styles.modeChip, limitReached && { opacity: 0.45 }]} disabled={limitReached} accessibilityState={{ disabled: limitReached }} onPress={() => { setOptionsOpen(false); if (suggestion === t('ai.followSearch')) updateInput(`${t('ai.searchPrefix')} `); else send(suggestion); }}>
                    <Text style={styles.modeChipText}>{suggestion}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            ) : null}
            </>
            ) : null}
            {selectedImage ? (
              <View style={styles.selectedImageWrap}>
                <Image source={{ uri: selectedImage.uri }} style={styles.selectedImage} />
                <Text style={[styles.actionSub, { flex: 1 }]}>{t('ai.imageReady')}</Text>
                <TouchableOpacity onPress={() => setSelectedImage(null)} hitSlop={8} accessibilityLabel={t('common.delete')}>
                  <Ionicons name="close-circle" size={24} color={colors.muted} />
                </TouchableOpacity>
              </View>
            ) : null}
            {limitReached ? (
              <View style={styles.limitBubble} accessibilityLiveRegion="polite">
                <Text style={styles.limitText}>{t('ai.limitReached')}</Text>
              </View>
            ) : null}
            <View style={styles.composer}>
              <TouchableOpacity onPress={pickImage} disabled={sending} hitSlop={4} accessibilityRole="button" accessibilityState={{ disabled: sending }} accessibilityLabel={t('ai.attachImage')} style={styles.composerIconBtn}>
                <Ionicons name="image-outline" size={23} color={colors.muted} />
              </TouchableOpacity>
              <TouchableOpacity onPress={toggleListening} disabled={sending} hitSlop={4} accessibilityRole="button" accessibilityState={{ disabled: sending }} accessibilityLabel={listening ? t('ai.stopListening') : t('ai.voiceInput')} style={styles.composerIconBtn}>
                <Ionicons name={listening ? 'stop-circle' : 'mic-outline'} size={23} color={listening ? colors.danger : colors.muted} />
              </TouchableOpacity>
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
              {streamingReply || thinking ? (
                <TouchableOpacity
                  onPress={streamingReply ? stopReveal : stopThinking}
                  hitSlop={4}
                  accessibilityRole="button"
                  accessibilityLabel={t('ai.stop')}>
                  <View style={[styles.sendBtn, { backgroundColor: colors.primary }]}>
                    <Ionicons name="stop" size={18} color={colors.onPrimary} />
                  </View>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  onPress={() => send()}
                  disabled={(!input.trim() && !selectedImage) || sending}
                  hitSlop={4}
                  accessibilityRole="button"
                  accessibilityLabel={t('misc.a11ySend')}
                  accessibilityState={{ disabled: (!input.trim() && !selectedImage) || sending }}
                  style={{ opacity: (!input.trim() && !selectedImage) || sending ? 0.45 : 1 }}>
                  <View style={[styles.sendBtn, { backgroundColor: colors.primary }]}>
                    <Ionicons name="send" size={18} color={colors.onPrimary} style={{ transform: [{ scaleX: isAppRTL() ? -1 : 1 }] }} />
                  </View>
                </TouchableOpacity>
              )}
            </View>
          </Reanimated.View>
        )}
      </KeyboardAvoidingView>
    </Screen>
  );
}

/**
 * فقاعة رسالة واحدة (مذكّرة): تغيّر «اتنسخ»/الاستماع في رسالة
 * ما يعيدش رسم كل الفقاعات ولا إعادة تحليل Markdown بتاعها —
 * مهم مع الردود الطويلة. الضغطة المطوّلة للطرفين بنفس القائمة.
 */
const MessageBubble = React.memo(function MessageBubble({
  item,
  styles,
  mdStyles,
  colors,
  copied,
  speaking,
  copiedLabel,
  speakingLabel,
  optionsHint,
  shareLabel,
  onLongPress,
}: {
  item: AiMessage;
  styles: ReturnType<typeof makeStyles>;
  mdStyles: { rtl: object; ltr: object };
  colors: ThemeColors;
  copied: boolean;
  speaking: boolean;
  copiedLabel: string;
  speakingLabel: string;
  optionsHint: string;
  shareLabel: string;
  onLongPress: () => void;
}) {
  const rtl = isArabic(item.content);
  const a11y = {
    accessibilityHint: optionsHint,
    accessibilityActions: [{ name: 'longpress' as const, label: optionsHint }],
    onAccessibilityAction: (event: { nativeEvent: { actionName: string } }) => {
      if (event.nativeEvent.actionName === 'longpress') onLongPress();
    },
  };
  if (item.role === 'user') {
    return (
      <View style={[styles.msgRow, styles.msgRowUser]}>
        <View style={[styles.userBubble, { backgroundColor: colors.primaryCalm }]}>
          <Pressable onLongPress={onLongPress} delayLongPress={350} {...a11y}>
            {item.imageUri ? <Image source={{ uri: item.imageUri }} style={styles.msgImage} /> : null}
            <Text style={[styles.userText, rtl ? { textAlign: 'right', writingDirection: 'rtl' } : null]}>
              {item.content}
            </Text>
          </Pressable>
          <View style={styles.bubbleMeta}>
            {copied ? (
              <Text style={styles.copiedTextUser} accessibilityLiveRegion="polite">{copiedLabel}</Text>
            ) : null}
            <Text style={styles.userTime}>{fmtTime(item.created_at)}</Text>
          </View>
        </View>
      </View>
    );
  }
  return (
    <View style={[styles.msgRow, styles.msgRowAi]}>
      <View style={styles.aiBubble}>
        <Pressable onLongPress={onLongPress} delayLongPress={350} {...a11y}>
          <Markdown
            style={rtl ? mdStyles.rtl : mdStyles.ltr}
            onLinkPress={(url) => {
              Linking.openURL(url);
              return false;
            }}
          >
            {isolateLtrRuns(item.content)}
          </Markdown>
        </Pressable>
        {item.imageUri ? (
          <>
            <Image source={{ uri: item.imageUri }} style={styles.msgImage} />
            <TouchableOpacity
              style={styles.actionBtn}
              accessibilityRole="button"
              onPress={() => Sharing.shareAsync(item.imageUri!).catch(() => undefined)}>
              <Text style={styles.copyBtn}>{shareLabel}</Text>
            </TouchableOpacity>
          </>
        ) : null}
        {item.actions?.map((action) => (
          <TouchableOpacity
            key={`${action.kind}-${action.id}`}
            style={styles.actionCard}
            accessibilityRole="button"
            onPress={() => router.push(action.kind === 'post'
              ? { pathname: '/post/[id]', params: { id: action.id } }
              : { pathname: '/user/[id]', params: { id: action.id } })}>
            <Ionicons name={action.kind === 'post' ? 'document-text-outline' : 'person-outline'} size={20} color={colors.primaryBright} />
            <View style={{ flex: 1, flexShrink: 1 }}>
              <Text style={styles.actionTitle} numberOfLines={2}>{action.title}</Text>
              {action.subtitle ? <Text style={styles.actionSub} numberOfLines={1}>{action.subtitle}</Text> : null}
            </View>
            <Ionicons name={isAppRTL() ? 'chevron-back' : 'chevron-forward'} size={18} color={colors.muted} />
          </TouchableOpacity>
        ))}
        {copied || speaking ? (
          <View style={styles.bubbleMeta}>
            {copied ? (
              <Text style={styles.copiedText} accessibilityLiveRegion="polite">{copiedLabel}</Text>
            ) : null}
            {speaking ? <Text style={styles.copiedText}>{speakingLabel}</Text> : null}
          </View>
        ) : null}
      </View>
    </View>
  );
});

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
      marginHorizontal: spacing.md - spacing.lg,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: spacing.sm,
      marginBottom: spacing.sm,
      paddingVertical: spacing.sm,
    },
    headerBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
    headerCenter: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flex: 1 },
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
    msgRow: { flexDirection: 'row', width: '100%', marginBottom: spacing.md, alignItems: 'flex-end' },
    msgRowUser: { justifyContent: 'flex-end' },
    msgRowAi: { justifyContent: 'flex-start' },
    userBubble: {
      maxWidth: '82%',
      borderRadius: radius.lg,
      borderBottomEndRadius: radius.sm,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
    },
    userText: { color: colors.onPrimary, fontSize: fonts.sizes.md, lineHeight: 22 },
    userTime: { color: colors.onPrimary, opacity: 0.75, fontSize: fonts.sizes.xs, marginTop: 4, textAlign: isAppRTL() ? 'left' : 'right' },
    // فقاعة الانتظار: نفس مكان وحجم فقاعة الرد، ٣ نقط بتنط لحد أول كلمة
    waitingBubble: {
      backgroundColor: colors.glass,
      borderRadius: radius.lg,
      borderBottomStartRadius: radius.sm,
      paddingHorizontal: spacing.md,
      paddingVertical: 14,
      minHeight: 44,
      justifyContent: 'center',
    },
    waitingDots: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 12 },
    waitingDot: { width: 8, height: 8, borderRadius: 4 },
    /** رد نوفا: فقاعة في الجهة المقابلة لفقاعة المستخدم */
    aiBubble: {
      maxWidth: '82%',
      backgroundColor: colors.glass,
      borderRadius: radius.lg,
      borderBottomStartRadius: radius.sm,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
    },
    streamingText: { color: colors.text, fontSize: fonts.sizes.md, lineHeight: 24, width: '100%' },
    streamingCursor: { color: colors.primaryBright },
    copyBtn: { color: colors.primaryBright, fontSize: fonts.sizes.xs, fontWeight: fonts.weights.bold },
    bubbleMeta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: spacing.sm },
    copiedText: { color: colors.primaryBright, fontSize: fonts.sizes.xs, fontWeight: fonts.weights.bold, marginTop: 4 },
    copiedTextUser: { color: colors.onPrimary, fontSize: fonts.sizes.xs, fontWeight: fonts.weights.bold, marginTop: 4 },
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
    errorActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
    // رسالة الحد اليومي هادية (مش خطأ أحمر) — بتظهر عند الصفر بس
    limitBubble: {
      backgroundColor: colors.glass,
      borderRadius: radius.md,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      marginBottom: spacing.sm,
    },
    limitText: { color: colors.muted, fontSize: fonts.sizes.sm, textAlign: 'center', lineHeight: 20 },
    historyRetryBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.xs,
      minHeight: 44,
      minWidth: 44,
      paddingHorizontal: spacing.md,
      marginTop: spacing.sm,
    },
    historyRetryText: { color: colors.primaryBright, fontSize: fonts.sizes.sm, fontWeight: fonts.weights.bold },
    historyErrorBar: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      backgroundColor: colors.glass,
      borderRadius: radius.md,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      marginBottom: spacing.sm,
    },
    historyErrorText: { color: colors.muted, fontSize: fonts.sizes.sm, lineHeight: 20 },
    /** كبسولة كتابة بنفس أبعاد كبسولة المحادثات مع الأشخاص بالظبط
     *  (chat/[id].tsx): سطح هادي، نصف قطر ٢٦، حشو ٥. */
    composer: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: 2,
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
      minHeight: 44,
      maxHeight: 110,
      paddingHorizontal: 6,
      paddingVertical: 10,
      textAlign: isAppRTL() ? 'right' : 'left',
      // إزالة مستطيل التركيز على الويب: outlineWidth لوحده لا يكفي
      outlineWidth: 0,
      outlineStyle: 'none' as 'solid',
    },
    sendBtn: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: 'center',
      justifyContent: 'center',
    },
    optionsRow: { flexDirection: 'row', justifyContent: 'flex-start' },
    optionsBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 44, paddingHorizontal: spacing.sm },
    optionsText: { color: colors.muted, fontSize: fonts.sizes.sm, fontWeight: fonts.weights.bold },
    toolbar: { flexDirection: 'row', gap: spacing.xs, paddingVertical: 2, paddingHorizontal: 2, paddingEnd: spacing.md },
    modeChip: { backgroundColor: colors.glass, borderRadius: radius.full, paddingHorizontal: spacing.sm, minHeight: 40, justifyContent: 'center', flexShrink: 0 },
    modeChipActive: { backgroundColor: colors.primary },
    modeChipText: { color: colors.text, fontSize: fonts.sizes.xs, fontWeight: fonts.weights.bold },
    modeChipTextActive: { color: colors.onPrimary },
    memoryPanel: { backgroundColor: colors.glass, borderRadius: radius.lg, padding: spacing.sm, marginBottom: spacing.sm },
    memoryInput: { color: colors.text, fontSize: fonts.sizes.md, minHeight: 64, textAlignVertical: 'top' },
    memoryActions: { flexDirection: 'row', gap: spacing.md, justifyContent: 'flex-end' },
    selectedImageWrap: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, backgroundColor: colors.glass, borderRadius: radius.lg, padding: spacing.sm, marginBottom: spacing.sm },
    selectedImage: { width: 52, height: 52, borderRadius: radius.md },
    composerIconBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
    msgImage: { width: 220, height: 220, borderRadius: radius.lg, marginBottom: spacing.sm },
    actionCard: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, backgroundColor: colors.glass, borderRadius: radius.lg, padding: spacing.md, marginTop: spacing.sm },
    actionTitle: { color: colors.text, fontSize: fonts.sizes.md, fontWeight: fonts.weights.bold },
    actionSub: { color: colors.muted, fontSize: fonts.sizes.sm, marginTop: 2 },
    actionBtn: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.sm },
  });


/**
 * فقاعة انتظار Nova: ٣ نقط بتنط بموجة هادية (Reanimated على خيط
 * الواجهة) من لحظة الإرسال لحد أول كلمة، في نفس مكان فقاعة الرد
 * وبنفس الأفاتار بحالة التفكير — فالانتقال للكلمة الأولى بيحصل
 * في مكانه من غير قفزة ولا صمت. تقليل الحركة: نقط ثابتة.
 */
function NovaWaitingBubble({
  styles,
  dotColor,
  reduceMotion,
  accessibilityLabel,
}: {
  styles: ReturnType<typeof makeStyles>;
  dotColor: string;
  reduceMotion: boolean;
  accessibilityLabel: string;
}) {
  const enter = useSharedValue(reduceMotion ? 1 : 0);
  useEffect(() => {
    if (!reduceMotion) enter.value = withTiming(1, { duration: 220 });
  }, [enter, reduceMotion]);
  const enterStyle = useAnimatedStyle(() => ({
    opacity: enter.value,
    transform: [{ translateY: (1 - enter.value) * 6 }],
  }));
  return (
    <Reanimated.View
      style={[styles.msgRow, styles.msgRowAi, enterStyle]}
      accessible
      accessibilityRole="progressbar"
      accessibilityLiveRegion="polite"
      accessibilityLabel={accessibilityLabel}>
      <View style={styles.waitingBubble}>
        <View
          style={styles.waitingDots}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants">
          {[0, 1, 2].map((i) => (
            <NovaWaitingDot
              key={i}
              index={i}
              color={dotColor}
              reduceMotion={reduceMotion}
              styles={styles}
            />
          ))}
        </View>
      </View>
    </Reanimated.View>
  );
}

function NovaWaitingDot({
  index,
  color,
  reduceMotion,
  styles,
}: {
  index: number;
  color: string;
  reduceMotion: boolean;
  styles: ReturnType<typeof makeStyles>;
}) {
  const v = useSharedValue(0);
  useEffect(() => {
    if (reduceMotion) {
      v.value = 0.5;
      return undefined;
    }
    v.value = withDelay(
      index * 150,
      withRepeat(
        withSequence(
          withTiming(1, { duration: 360 }),
          withTiming(0, { duration: 360 }),
          // دورة ثابتة 1200ms لكل نقطة — الإزاحة من التأخير الأول بس،
          // فالموجة ما تنحرفش مع الوقت.
          withDelay(480, withTiming(0, { duration: 0 })),
        ),
        -1,
      ),
    );
    return () => cancelAnimation(v);
  }, [index, reduceMotion, v]);
  const style = useAnimatedStyle(() => ({
    opacity: 0.4 + v.value * 0.6,
    transform: [{ translateY: -4 * v.value }, { scale: 0.85 + v.value * 0.25 }],
  }));
  return <Reanimated.View style={[styles.waitingDot, { backgroundColor: color }, style]} />;
}

/**
 * إظهار الرد كلمة كلمة محليًا. المكوّن معزول بحالته حتى لا يعيد
 * رسم قائمة الرسائل كلها مع كل كلمة، والنص العادي أثناء الإظهار
 * يتجنب إعادة تحليل Markdown مئات المرات؛ التنسيق الكامل يظهر
 * فور الاكتمال من النسخة المحفوظة.
 */
function StreamingAssistantBubble({
  reply,
  reduceMotion,
  stopNonce,
  onDone,
  styles,
  copied,
  copiedLabel,
  optionsHint,
  onLongPress,
}: {
  reply: StreamingReply;
  reduceMotion: boolean;
  stopNonce: number;
  onDone: (reply: StreamingReply) => void;
  styles: ReturnType<typeof makeStyles>;
  copied: boolean;
  copiedLabel: string;
  optionsHint: string;
  onLongPress: (visibleText: string) => void;
}) {
  const tokens = useMemo(() => reply.content.split(/(\s+)/).filter(Boolean), [reply.content]);
  const wordCount = useMemo(() => tokens.filter((token) => token.trim()).length, [tokens]);
  // إزاحات تراكمية: النص الظاهر substring واحد بدل slice/join كل
  // نبضة (كان O(n²) مع الردود الطويلة).
  const offsets = useMemo(() => {
    const out = [0];
    for (const token of tokens) out.push(out[out.length - 1] + token.length);
    return out;
  }, [tokens]);
  const [visibleTokens, setVisibleTokens] = useState(0);
  const doneRef = useRef(false);
  const onDoneRef = useRef(onDone);
  useEffect(() => { onDoneRef.current = onDone; }, [onDone]);
  const initialStopNonceRef = useRef(stopNonce);

  const finish = useCallback(() => {
    if (doneRef.current) return;
    doneRef.current = true;
    setVisibleTokens(tokens.length);
    onDoneRef.current(reply);
  }, [reply, tokens.length]);

  useEffect(() => {
    if (reduceMotion) finish();
  }, [finish, reduceMotion]);

  useEffect(() => {
    if (stopNonce !== initialStopNonceRef.current) finish();
  }, [finish, stopNonce]);

  useEffect(() => {
    if (reduceMotion || doneRef.current) return undefined;
    let index = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // إيقاع طبيعي للردود القصيرة، ودفعات أكبر للطويلة حتى لا
    // يتحول الإظهار لانتظار مزعج (سقف تقريبي خمس ثوانٍ).
    const wordsPerTick = Math.max(1, Math.ceil(wordCount / 170));
    const tick = () => {
      if (doneRef.current) return;
      let words = 0;
      while (index < tokens.length && words < wordsPerTick) {
        if (tokens[index].trim()) words += 1;
        index += 1;
      }
      // ضم المسافات التالية للكلمة حتى لا يقف المؤشر بعد فراغ.
      while (index < tokens.length && !tokens[index].trim()) index += 1;
      setVisibleTokens(index);
      if (index >= tokens.length) {
        finish();
        return;
      }
      const lastWord = tokens[index - 1]?.trim() ? tokens[index - 1] : tokens[index - 2] ?? '';
      const pause = /[.!؟?،,؛:]$/.test(lastWord) ? 90 : 34;
      timer = setTimeout(tick, pause);
    };
    timer = setTimeout(tick, 34);
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [finish, reduceMotion, tokens, wordCount]);

  const visibleText = reply.content.slice(0, offsets[visibleTokens] ?? reply.content.length);
  const rtl = isArabic(reply.content);
  // دخول ناعم في نفس مكان فقاعة النقط — انتقال بلا قفزة لأول كلمة.
  const enter = useSharedValue(reduceMotion ? 1 : 0);
  useEffect(() => {
    if (!reduceMotion) enter.value = withTiming(1, { duration: 220 });
  }, [enter, reduceMotion]);
  const enterStyle = useAnimatedStyle(() => ({
    opacity: enter.value,
    transform: [{ translateY: (1 - enter.value) * 4 }],
  }));
  return (
    <Reanimated.View style={[styles.msgRow, styles.msgRowAi, enterStyle]}>
      <View style={styles.aiBubble}>
        <Pressable
          onLongPress={() => onLongPress(visibleText)}
          delayLongPress={350}
          accessibilityHint={optionsHint}
          accessibilityActions={[{ name: 'longpress', label: optionsHint }]}
          onAccessibilityAction={(event) => {
            if (event.nativeEvent.actionName === 'longpress') onLongPress(visibleText);
          }}>
          <Text
            style={[
              styles.streamingText,
              rtl ? { textAlign: 'right', writingDirection: 'rtl' } : { textAlign: 'left', writingDirection: 'ltr' },
            ]}>
            {stripMarkdownMarkers(visibleText)}
            <Text style={styles.streamingCursor} accessibilityElementsHidden importantForAccessibility="no">▍</Text>
          </Text>
        </Pressable>
        {copied ? (
          <View style={styles.bubbleMeta}>
            <Text style={styles.copiedText} accessibilityLiveRegion="polite">{copiedLabel}</Text>
          </View>
        ) : null}
      </View>
    </Reanimated.View>
  );
}
