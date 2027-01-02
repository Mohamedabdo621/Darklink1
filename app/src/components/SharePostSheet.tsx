import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Keyboard,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  ScrollView,
  useWindowDimensions,
} from 'react-native';
import { isAppRTL } from '../lib/direction';
import { SmoothSheet } from './SmoothSheet';
import { Image as ExpoImage } from 'expo-image';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Avatar } from './Avatar';
import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
import { fonts, radius, spacing } from '../theme';
import type { FollowUser, Post } from '../lib/types';
import { avatarSignedUrl } from '../services/profile';
import { fetchFollowers, fetchFollowing, postMediaUrl } from '../services/timeline';
import {
  fetchConversationRequestState,
  getLastChatSendError,
  getOrCreateConversation,
  isSignalUpdateRequiredError,
  sendSharedPostMessage,
} from '../services/chat';
import { appAlert } from '../lib/dialog';
import { postLink as buildPostLink } from '../lib/links';
import { useQuery } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { LinearGradient } from 'expo-linear-gradient';
import {
  STORY_SHARE_BACKGROUNDS,
  createPostStoryCard,
  createTextStory,
  DEFAULT_STORY_BACKGROUND_ID,
  loadStoryBackground,
  saveStoryBackground,
  storyShareBackground,
  stripUrls,
} from '../services/stories';

/**
 * ورقة «ابعتها لحد» زي إنستجرام (قرار Alex 2026-12-16): سهم الإرسال
 * بيفتح قائمة الناس (اللي بتابعهم + متابعينك)، تختار واحد أو أكتر،
 * رسالة اختيارية، والإرسال بيبعت المنشور ككارت معاينة جوه الشات
 * (type='post' — بلا رابط موقع أبدًا) ويفتح أول محادثة وصلها.
 * طلبات الرسائل المعلقة نص بس: الكارت مبيتبعتش ليها وبيتقال للمستخدم
 * صراحة بدل رفض خادمي صامت. الإغلاق بلمس بره — بلا صف إلغاء.
 */
export function SharePostSheet({
  post,
  currentUserId,
  visible,
  onClose,
}: {
  post: Post;
  currentUserId: string;
  visible: boolean;
  onClose: () => void;
}) {
  const { colors, resolved } = useTheme();
  const styles = useMemo(() => makeStyles(colors, resolved === 'dark'), [colors, resolved]);
  const { t } = useTranslation();
  // ناس المشاركة عبر TanStack Query: فتح الورقة تاني خلال دقيقة
  // بييجي من الكاش فورًا من غير طلب للسيرفر، وفشل التحديث بيخلي
  // القائمة المعروضة زي ما هي
  const peopleQuery = useQuery({
    queryKey: ['share-people', currentUserId],
    enabled: visible,
    queryFn: async () => {
      const [following, followers] = await Promise.all([
        fetchFollowing(currentUserId),
        fetchFollowers(currentUserId),
      ]);
      const seen = new Set<string>();
      const merged: FollowUser[] = [];
      for (const u of [...following, ...followers]) {
        if (u.user_id === currentUserId || seen.has(u.user_id)) continue;
        seen.add(u.user_id);
        merged.push(u);
      }
      const entries = await Promise.all(
        merged.map(async (u) => [u.user_id, await avatarSignedUrl(u.avatar_url)] as const),
      );
      return { people: merged, avatars: Object.fromEntries(entries) as Record<string, string | null> };
    },
  });
  const people = useMemo(() => peopleQuery.data?.people ?? [], [peopleQuery.data]);
  const avatars = useMemo(() => peopleQuery.data?.avatars ?? {}, [peopleQuery.data]);
  const loading = peopleQuery.isPending && !peopleQuery.data;
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [storyPicker, setStoryPicker] = useState(false);
  const [storyBgId, setStoryBgId] = useState(DEFAULT_STORY_BACKGROUND_ID);
  const [storyPhoto, setStoryPhoto] = useState<string | null>(null);
  const [addingStory, setAddingStory] = useState(false);
  const [storyPct, setStoryPct] = useState<number | null>(null);
  const [storyDone, setStoryDone] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const { height: winH, width: winW } = useWindowDimensions();
  const storyPreviewWidth = Math.max(180, Math.min(224, winW - spacing.md * 4));
  // لمسة اختيار خلفية قبل ما آخر اختيار محفوظ يحمّل ما تتغطاش بيه
  const storyBgTouchedRef = useRef(false);
  const storyPhotoTokenRef = useRef(0);
  const visibleRef = useRef(visible);
  useEffect(() => {
    visibleRef.current = visible;
  }, [visible]);
  // كل فتح يبدأ من قائمة الناس — منتقي/«اتضاف» من فتح سابق
  // ما يفضلش معلّق ويقفل النشر في الفتح اللي بعده.
  const [prevVisible, setPrevVisible] = useState(visible);
  if (visible !== prevVisible) {
    setPrevVisible(visible);
    if (visible) {
      setStoryPicker(false);
      setStoryDone(false);
      setStoryPhoto(null);
    }
  }
  // محتوى إعادة النشر الحقيقي في repost_* والغلاف ممكن يكون فاضي
  const effectiveBody = post.repost_body ?? post.body ?? '';
  const effectiveMediaType = post.repost_media_type ?? post.media_type;
  const effectiveMediaPath = post.repost_media_path ?? post.media_path;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/^@+/, '');
    if (!q) return people;
    const qCode = q.replace(/[\s-]/g, '').toUpperCase();
    const rank = (u: FollowUser): number => {
      const username = (u.username ?? '').toLowerCase();
      const name = u.shown_name.toLowerCase();
      const code = (u.public_code ?? '').replace(/-/g, '').toUpperCase();
      if (username === q || name === q || (code !== '' && code === qCode)) return 0;
      if (username.startsWith(q) || name.startsWith(q) || (code !== '' && code.startsWith(qCode)))
        return 1;
      if (username.includes(q) || name.includes(q) || (code !== '' && code.includes(qCode)))
        return 2;
      return -1;
    };
    return people
      .map((u, i) => ({ u, i, rank: rank(u) }))
      .filter((x) => x.rank >= 0)
      .sort((a, b) => a.rank - b.rank || a.i - b.i)
      .map((x) => x.u);
  }, [people, query]);

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const shareBusyRef = useRef(false);
  const doSend = async () => {
    if (selected.size === 0 || sending || shareBusyRef.current) return;
    shareBusyRef.current = true;
    try {
      await doSendOnce();
    } finally {
      shareBusyRef.current = false;
    }
  };
  const doSendOnce = async () => {
    // إرسال المنشور بنفس نبضة إرسال الشات
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setSending(true);
    let firstConversation: string | null = null;
    let sent = 0;
    let pendingBlocked = 0;
    let updateBlocked = 0;
    for (const userId of selected) {
      const cid = await getOrCreateConversation(userId);
      if (!cid) continue;
      // طلب معلّق/مرفوض: نص بس — الكارت مبيتبعتش ولا بيتحول لرابط.
      // فشل قراءة الحالة مش «معلّق» — بيتخطى الشخص كفشل إرسال.
      let state: Awaited<ReturnType<typeof fetchConversationRequestState>>;
      try {
        state = await fetchConversationRequestState(cid);
      } catch {
        continue;
      }
      if (state === 'declined') {
        pendingBlocked += 1;
        continue;
      }
      // المعلّق: كارت المنشور بيتبعت ضمن حد 3 رسائل طلب على
      // السيرفر — المنع المقدم كان بيخلي الإرسال شكله بايظ.
      const res = await sendSharedPostMessage(
        cid,
        currentUserId,
        post.id,
        message.trim() || null,
      );
      if (res) {
        sent += 1;
        if (!firstConversation) firstConversation = cid;
      } else if (isSignalUpdateRequiredError(getLastChatSendError())) {
        updateBlocked += 1;
      }
    }
    setSending(false);
    if (sent === 0) {
      appAlert(
        t('common.error'),
        updateBlocked > 0
          ? t('chat.peerUpdateRequired')
          : pendingBlocked > 0
            ? t('timeline.sharePendingTextOnly')
            : t('timeline.shareSendFailed'),
      );
      return;
    }
    onClose();
    if (updateBlocked > 0) {
      appAlert(t('timeline.share'), t('chat.peerUpdateRequired'));
    } else if (pendingBlocked > 0) {
      appAlert(t('timeline.share'), t('timeline.sharePendingPartial'));
    }
    if (firstConversation) {
      const cid = firstConversation;
      // فتح الشات بعد ما الورقة تنزل بنعومة
      setTimeout(() => {
        router.push({ pathname: '/chat/[id]', params: { id: cid } });
      }, 300);
    }
  };

  // مشاركة خارج البرنامج (قرار Alex 2027-01-01): ورقة نظام التشغيل
  // لأي تطبيق — نص المنشور + رابط صفحته على الموقع، والصورة كملف
  // لو المنشور فيه صورة. الرابط بيفتح صفحة المنشور/التحميل على
  // الموقع، وداخل التطبيق بيودي للمنشور نفسه.
  const postLink = buildPostLink(post.id);
  const [sharingOutside, setSharingOutside] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);

  const shareOutside = async () => {
    if (sharingOutside || shareBusyRef.current) return;
    shareBusyRef.current = true;
    setSharingOutside(true);
    try {
      // دايمًا رسالة واحدة: النص + الكاتب + رابط المنشور، ومنشور
      // الصورة بيزيد رابط الصورة نفسه عشان التطبيق المستقبل يعرض
      // معاينة — ملف الصورة لوحده كان بيضيّع النص والرابط.
      const body = (post.body ?? '').trim();
      const imageUrl =
        post.media_type === 'image' && post.media_path
          ? await postMediaUrl(post.media_path).catch(() => null)
          : null;
      const text = [
        body,
        imageUrl,
        t('timeline.shareOutsideText', {
          body: '',
          author: post.shown_name,
          link: postLink,
        }).trim(),
      ]
        .filter(Boolean)
        .join('\n\n');
      await Share.share({ message: text, url: postLink, title: 'DARKLINK' });
    } catch {
      // إلغاء المستخدم أو فشل صامت — الورقة تفضل مفتوحة
    } finally {
      shareBusyRef.current = false;
      setSharingOutside(false);
    }
  };

  const copyLink = async () => {
    await Clipboard.setStringAsync(postLink);
    setLinkCopied(true);
    setTimeout(() => setLinkCopied(false), 1600);
  };

  const addToStory = async () => {
    if (addingStory || storyDone || shareBusyRef.current) return;
    shareBusyRef.current = true;
    try {
      await addToStoryOnce();
    } finally {
      shareBusyRef.current = false;
    }
  };
  const addToStoryOnce = async () => {
    setAddingStory(true);
    setStoryPct(0);
    // مفيش رابط ظاهر في الستوري أبدًا — النص بس، والوصول للمنشور
    // من زرار «عرض المنشور» الداخلي في العارض.
    const text = (stripUrls(effectiveBody) || stripUrls(post.shown_name) || 'DARKLINK').slice(0, 500);
    // الكارت المرسوم الأول، وأي فشل فيه بيقع بصمت على ستوري نصية
    // شايلة علامة المنشور، فزرار «عرض المنشور» يفضل شغال.
    const ok =
      (await createPostStoryCard(currentUserId, post, 'all', setStoryPct, storyBgId).catch(() => false)) ||
      (await createTextStory(currentUserId, text, 'all', storyBgId, post.id).catch(() => false));
    setAddingStory(false);
    setStoryPct(null);
    if (!ok) { appAlert(t('common.error'), t('timeline.shareSendFailed')); return; }
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    setStoryDone(true);
    // قفل تلقائي بس لو الورقة لسه مفتوحة — قفل/فتح يدوي في
    // النص ثانية ما يقفلش فتح جديد بالغلط.
    setTimeout(() => {
      if (visibleRef.current) onClose();
    }, 650);
  };
  const allFilteredSelected = filtered.length > 0 && filtered.every((u) => selected.has(u.user_id));
  const toggleSelectAll = () => setSelected((prev) => {
    const next = new Set(prev);
    if (allFilteredSelected) filtered.forEach((u) => next.delete(u.user_id));
    else filtered.forEach((u) => next.add(u.user_id));
    return next;
  });

  return (
    <SmoothSheet visible={visible} onClose={() => { setStoryPicker(false); onClose(); }} dragHandleOnly keyboardAvoiding sheetStyle={styles.sheet}
      snapHeights={{ initial: Math.round(winH * 0.35), expanded: Math.round(winH * 0.88) }}
      forceExpanded={storyPicker || selected.size > 0}
      onExpandedChange={setExpanded}>
      {storyPicker ? (
        <ScrollView
          style={styles.pickerScroll}
          contentContainerStyle={styles.pickerWrap}
          showsVerticalScrollIndicator={false}>
          <View style={styles.pickerHeader}>
            <TouchableOpacity style={styles.pickerBack} disabled={addingStory}
              onPress={() => setStoryPicker(false)}
              accessibilityLabel={t('common.back')}>
              <Ionicons name={isAppRTL() ? 'chevron-forward' : 'chevron-back'} size={24} color={colors.text} />
            </TouchableOpacity>
            <Text style={styles.pickerTitle}>{t('timeline.shareStoryBackground')}</Text>
            <View style={styles.pickerBack} />
          </View>
          {(() => {
            const bg = storyShareBackground(storyBgId);
            const previewBody = stripUrls(effectiveBody);
            const previewW = Math.min(storyPreviewWidth, Math.round(Math.min(398, winH * 0.5) * 0.5625));
            const previewH = Math.round(previewW / 0.5625);
            const align = isAppRTL() ? 'right' : 'left';
            return (
              <LinearGradient
                colors={[bg.from, bg.to]}
                style={[styles.storyPreview, { height: previewH, width: previewW }]}>
                <View style={[styles.storyCard, { backgroundColor: bg.card, borderColor: bg.cardStroke }]}>
                  <Text style={[styles.storyAuthor, { color: bg.text, textAlign: align }]} numberOfLines={1}>{stripUrls(post.shown_name) || 'DARKLINK'}</Text>
                  {post.username ? (
                    <Text style={[styles.storyUsername, { color: bg.muted, textAlign: align }]} numberOfLines={1}>@{post.username}</Text>
                  ) : null}
                  {storyPhoto ? (
                    <ExpoImage source={{ uri: storyPhoto }} style={[styles.storyPhoto, { height: Math.round(previewH * 0.44) }]} contentFit="contain" cachePolicy="memory-disk" allowDownscaling recyclingKey={storyPhoto} />
                  ) : null}
                  {previewBody ? (
                    <Text style={[styles.storyBody, { color: bg.text, textAlign: align }]} numberOfLines={6}>{previewBody}</Text>
                  ) : null}
                  <Text style={[styles.storyMark, { color: bg.accent }]}>DARKLINK</Text>
                </View>
              </LinearGradient>
            );
          })()}
          <View style={styles.swatchRow}>
            {STORY_SHARE_BACKGROUNDS.map((bg) => (
              <TouchableOpacity key={bg.id} activeOpacity={0.8} disabled={addingStory}
                onPress={() => { storyBgTouchedRef.current = true; setStoryBgId(bg.id); saveStoryBackground(currentUserId, bg.id); }}
                accessibilityLabel={t(`timeline.storyBg${bg.id[0].toUpperCase()}${bg.id.slice(1)}`)}
                accessibilityState={{ selected: storyBgId === bg.id }}
                style={[styles.swatch, storyBgId === bg.id && styles.swatchOn]}>
                <LinearGradient colors={[bg.from, bg.to]} style={styles.swatchFill} />
              </TouchableOpacity>
            ))}
          </View>
          <TouchableOpacity
            style={[styles.publishBtn, (addingStory || storyDone) && styles.publishBtnOff]}
            disabled={addingStory || storyDone}
            onPress={() => void addToStory()}>
            {addingStory ? (
              <Text style={styles.publishText}>{storyPct ?? 0}%</Text>
            ) : (
              <Text style={styles.publishText}>
                {storyDone ? t('timeline.shareStoryDone') : t('timeline.shareStoryPublish')}
              </Text>
            )}
          </TouchableOpacity>
        </ScrollView>
      ) : (
        <>
      <View style={styles.searchWrap}>
        <View style={styles.searchRow}>
          <Ionicons name="search-outline" size={18} color={colors.muted} />
          <TextInput style={styles.searchInput} value={query} onChangeText={setQuery}
            placeholder={t('timeline.shareSearch')} placeholderTextColor={colors.faint} returnKeyType="search"
            autoCapitalize="none" autoCorrect={false} spellCheck={false} autoComplete="off"
            onSubmitEditing={() => Keyboard.dismiss()} />
          {query ? (
            <TouchableOpacity style={styles.clearBtn} onPress={() => setQuery('')} accessibilityLabel={t('common.cancel')}>
              <Ionicons name="close-circle" size={18} color={colors.muted} />
            </TouchableOpacity>
          ) : null}
        </View>
        <TouchableOpacity style={[styles.groupBtn, allFilteredSelected && styles.groupBtnOn]} activeOpacity={0.7}
          onPress={toggleSelectAll} accessibilityLabel={t('timeline.shareSelectAll')}>
          <Ionicons name="people-outline" size={21} color={allFilteredSelected ? colors.white : colors.text} />
          <Ionicons name="add" size={13} color={allFilteredSelected ? colors.white : colors.text} style={styles.groupPlus} />
        </TouchableOpacity>
      </View>

      {loading ? (
        <ActivityIndicator color={colors.accent} style={styles.loading} />
      ) : (
        <FlatList
          key={expanded ? 'grid' : 'row'}
          data={filtered}
          keyExtractor={(u) => u.user_id}
          horizontal={!expanded}
          numColumns={expanded ? 3 : 1}
          style={styles.grid}
          columnWrapperStyle={expanded ? styles.gridRow : undefined}
          contentContainerStyle={expanded ? styles.gridContent : styles.rowContent}
          showsVerticalScrollIndicator={false}
          ListEmptyComponent={<Text style={styles.empty}>{t('timeline.shareNoPeople')}</Text>}
          renderItem={({ item }) => {
            const on = selected.has(item.user_id);
            return (
              <TouchableOpacity style={[styles.cell, !expanded && styles.cellCompact]} activeOpacity={0.75} onPress={() => toggle(item.user_id)}
                accessibilityLabel={item.shown_name} accessibilityState={{ selected: on }}>
                <View style={[styles.avatarRing, !expanded && styles.avatarRingCompact, on && styles.avatarRingOn]}>
                  <Avatar uri={avatars[item.user_id] ?? null} name={item.shown_name} size={expanded ? 68 : 46} />
                  {on ? (
                    <View style={styles.checkBadge}>
                      <Ionicons name="checkmark" size={14} color={colors.white} />
                    </View>
                  ) : null}
                </View>
                <Text style={[styles.name, !expanded && styles.nameCompact, on && styles.nameOn]} numberOfLines={expanded ? 2 : 1}>{item.shown_name}</Text>
              </TouchableOpacity>
            );
          }}
        />
      )}

      {selected.size > 0 ? (
        <View style={styles.sendWrap}>
          <TextInput style={styles.messageInput} value={message} onChangeText={setMessage}
            placeholder={t('timeline.shareMessagePlaceholder')} placeholderTextColor={colors.faint} />
          <TouchableOpacity style={styles.sendBtn} disabled={sending} onPress={() => void doSend()}>
            {sending ? <ActivityIndicator color={colors.white} /> : (
              <Text style={styles.sendText}>
                {selected.size > 1 ? t('timeline.shareSendToCount', { count: selected.size }) : t('timeline.send')}
              </Text>
            )}
          </TouchableOpacity>
        </View>
      ) : null}

      <View style={styles.actionRow}>
        <TouchableOpacity style={styles.action} activeOpacity={0.7} disabled={sharingOutside} onPress={() => void shareOutside()}>
          <View style={styles.actionCircle}>
            {sharingOutside ? <ActivityIndicator color={colors.white} /> :
              <Ionicons name="chatbubble-ellipses-outline" size={24} color={colors.text} />}
          </View>
          <Text style={styles.actionLabel} numberOfLines={1}>WhatsApp</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.action} activeOpacity={0.7} disabled={addingStory} onPress={() => {
              setStoryDone(false);
              storyBgTouchedRef.current = false;
              void loadStoryBackground(currentUserId).then((id) => {
                if (!storyBgTouchedRef.current) setStoryBgId(id);
              });
              setStoryPicker(true);
              // صورة منشور سابق ما تظهرش في معاينة منشور جديد
              const token = ++storyPhotoTokenRef.current;
              setStoryPhoto(null);
              if (effectiveMediaType === 'image' && effectiveMediaPath) {
                postMediaUrl(effectiveMediaPath)
                  .then((u) => { if (storyPhotoTokenRef.current === token) setStoryPhoto(u); })
                  .catch(() => { if (storyPhotoTokenRef.current === token) setStoryPhoto(null); });
              }
            }}>
          <View style={styles.actionCircle}>
            {addingStory ? <Text style={{ color: colors.accent, fontWeight: '800', fontSize: 13 }}>{storyPct ?? 0}%</Text> :
              <Ionicons name={storyDone ? 'checkmark' : 'add-circle-outline'} size={26} color={colors.text} />}
          </View>
          <Text style={styles.actionLabel} numberOfLines={1}>{storyDone ? t('timeline.shareStoryDone') : t('timeline.shareAddStory')}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.action} activeOpacity={0.7} onPress={() => void copyLink()}>
          <View style={styles.actionCircle}>
            <Ionicons name={linkCopied ? 'checkmark' : 'link-outline'} size={24} color={colors.text} />
          </View>
          <Text style={styles.actionLabel} numberOfLines={1}>{t('timeline.shareCopyLink')}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.action} activeOpacity={0.7} disabled={sharingOutside} onPress={() => void shareOutside()}>
          <View style={styles.actionCircle}>
            <Ionicons name="share-outline" size={24} color={colors.text} />
          </View>
          <Text style={styles.actionLabel} numberOfLines={1}>{t('timeline.shareMore')}</Text>
        </TouchableOpacity>
      </View>
        </>
      )}
    </SmoothSheet>
  );
}

const makeStyles = (colors: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
    sheet: {
      backgroundColor: isDark ? '#12101c' : colors.sheet,
      borderTopStartRadius: 28,
      borderTopEndRadius: 28,
      paddingHorizontal: spacing.md,
      paddingBottom: spacing.sm,
      paddingTop: 2,
    },
    searchWrap: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: 6 },
    searchRow: {
      flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
      backgroundColor: colors.surface, borderRadius: radius.full,
      paddingHorizontal: spacing.md, minHeight: 40,
    },
    searchInput: { flex: 1, color: colors.text, fontSize: fonts.sizes.md, paddingVertical: 8 },
    clearBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
    groupBtn: {
      width: 40, height: 40, borderRadius: 20, backgroundColor: colors.surface,
      alignItems: 'center', justifyContent: 'center',
    },
    groupBtnOn: { backgroundColor: colors.accent },
    groupPlus: { position: 'absolute', top: 7, end: 7 },
    loading: { flex: 1, paddingVertical: spacing.xl },
    grid: { flex: 1 },
    gridContent: { paddingBottom: spacing.sm },
    rowContent: { gap: 4, paddingHorizontal: 2, alignItems: 'flex-start' },
    gridRow: { justifyContent: 'space-between' },
    empty: { color: colors.muted, textAlign: 'center', paddingVertical: spacing.md, alignSelf: 'stretch' },
    cell: { width: '31%', alignItems: 'center', paddingVertical: spacing.sm, minHeight: 112 },
    cellCompact: { width: 68, paddingVertical: 2, minHeight: 72 },
    avatarRing: {
      width: 76, height: 76, borderRadius: 38, alignItems: 'center', justifyContent: 'center',
      borderWidth: 2.5, borderColor: 'transparent',
    },
    avatarRingCompact: { width: 52, height: 52, borderRadius: 26 },
    avatarRingOn: { borderColor: colors.accent },
    checkBadge: {
      position: 'absolute', bottom: 0, end: 0, width: 24, height: 24, borderRadius: 12,
      backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center',
      borderWidth: 2, borderColor: isDark ? '#12101c' : colors.sheet,
    },
    name: { color: colors.text, fontSize: fonts.sizes.sm, textAlign: 'center', marginTop: 6, lineHeight: 17 },
    nameCompact: { fontSize: 11, marginTop: 3, lineHeight: 14, maxWidth: 66 },
    nameOn: { fontWeight: '800' },
    sendWrap: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.surfaceLight, paddingTop: spacing.xs },
    messageInput: { color: colors.text, fontSize: fonts.sizes.md, minHeight: 44, paddingVertical: spacing.xs },
    sendBtn: {
      backgroundColor: colors.accent, borderRadius: radius.full, minHeight: 50,
      alignItems: 'center', justifyContent: 'center', marginBottom: spacing.sm,
    },
    sendText: { color: colors.white, fontWeight: '800', fontSize: fonts.sizes.md },
    actionRow: {
      flexDirection: 'row', justifyContent: 'space-between',
      borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.surfaceLight,
      paddingTop: 6,
    },
    action: { flex: 1, alignItems: 'center', gap: 3, minHeight: 58, justifyContent: 'center' },
    actionCircle: {
      width: 42, height: 42, borderRadius: 21, backgroundColor: colors.surface,
      alignItems: 'center', justifyContent: 'center',
    },
    actionLabel: { color: colors.text, fontSize: 11, lineHeight: 14, textAlign: 'center', flexShrink: 1 },
    pickerScroll: { flex: 1 },
    pickerWrap: { alignItems: 'center', paddingBottom: spacing.sm },
    pickerHeader: {
      flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
      alignSelf: 'stretch', marginBottom: spacing.sm,
    },
    pickerBack: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
    pickerTitle: { color: colors.text, fontWeight: '800', fontSize: fonts.sizes.md },
    storyPreview: {
      width: '100%', maxWidth: 224, aspectRatio: 224 / 398, borderRadius: 28, alignItems: 'center',
      justifyContent: 'center', paddingHorizontal: 22,
    },
    storyCard: {
      alignSelf: 'stretch', borderRadius: 22, borderWidth: 1,
      paddingHorizontal: 18, paddingVertical: 18, gap: 6,
    },
    storyAuthor: { fontWeight: '800', fontSize: 17, textAlign: 'right' },
    storyUsername: { fontSize: 13, textAlign: 'right' },
    storyPhoto: { width: '100%', aspectRatio: 1, maxHeight: 190, borderRadius: 14, marginVertical: 8 },
    storyBody: { fontSize: 16, lineHeight: 26, textAlign: 'right' },
    storyMark: {
      fontWeight: '800', letterSpacing: 3, textAlign: 'center',
      marginTop: 14, fontSize: 13,
    },
    swatchRow: {
      flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center',
      gap: 10, marginTop: spacing.md, maxWidth: 340,
    },
    swatch: {
      width: 44, height: 44, borderRadius: 22, padding: 3,
      borderWidth: 2.5, borderColor: 'transparent',
    },
    swatchOn: { borderColor: colors.accent },
    swatchFill: { flex: 1, borderRadius: 19 },
    publishBtn: {
      alignSelf: 'stretch', backgroundColor: colors.accent, borderRadius: radius.full,
      minHeight: 52, alignItems: 'center', justifyContent: 'center', marginTop: spacing.md,
    },
    publishBtnOff: { opacity: 0.55 },
    publishText: { color: colors.white, fontWeight: '800', fontSize: fonts.sizes.md },
  });
