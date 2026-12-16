import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Avatar } from './Avatar';
import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
import { fonts, radius, spacing } from '../theme';
import type { FollowUser, Post } from '../lib/types';
import { avatarSignedUrl } from '../services/profile';
import { fetchFollowers, fetchFollowing } from '../services/timeline';
import { getOrCreateConversation, sendTextMessage } from '../services/chat';
import { appAlert } from '../lib/dialog';

/**
 * ورقة «ابعتها لحد» زي إنستجرام (قرار Alex 2026-12-16): سهم الإرسال
 * بيفتح قائمة الناس (اللي بتابعهم + متابعينك)، تختار واحد أو أكتر،
 * رسالة اختيارية، والإرسال بيبعت رابط المنشور في الشات ويفتح أول
 * محادثة. الإغلاق بلمس بره — بلا صف إلغاء.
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
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const [people, setPeople] = useState<FollowUser[]>([]);
  const [avatars, setAvatars] = useState<Record<string, string | null>>({});
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!visible) return;
    let alive = true;
    Promise.all([fetchFollowing(currentUserId), fetchFollowers(currentUserId)])
      .then(async ([following, followers]) => {
        if (!alive) return;
        const seen = new Set<string>();
        const merged: FollowUser[] = [];
        for (const u of [...following, ...followers]) {
          if (u.user_id === currentUserId || seen.has(u.user_id)) continue;
          seen.add(u.user_id);
          merged.push(u);
        }
        setPeople(merged);
        const entries = await Promise.all(
          merged.map(async (u) => [u.user_id, await avatarSignedUrl(u.avatar_url)] as const),
        );
        if (alive) setAvatars(Object.fromEntries(entries));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [visible, currentUserId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return people;
    return people.filter(
      (u) =>
        u.shown_name.toLowerCase().includes(q) ||
        (u.username ?? '').toLowerCase().includes(q),
    );
  }, [people, query]);

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const doSend = async () => {
    if (selected.size === 0 || sending) return;
    setSending(true);
    const link = `https://darklinkeg.vercel.app/post/${post.id}`;
    const body = message.trim() ? `${message.trim()}\n${link}` : link;
    let firstConversation: string | null = null;
    let sent = 0;
    for (const userId of selected) {
      const cid = await getOrCreateConversation(userId);
      if (!cid) continue;
      const res = await sendTextMessage(cid, currentUserId, body);
      if (res) {
        sent += 1;
        if (!firstConversation) firstConversation = cid;
      }
    }
    setSending(false);
    if (sent === 0) {
      appAlert(t('common.error'), t('timeline.shareSendFailed'));
      return;
    }
    onClose();
    if (firstConversation) {
      router.push({ pathname: '/chat/[id]', params: { id: firstConversation } });
    }
  };

  const isVideo = post.media_type === 'video';

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <TouchableOpacity style={styles.backdropTap} activeOpacity={1} onPress={onClose} />
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <Text style={styles.title}>
            {isVideo ? t('timeline.shareSendReel') : t('timeline.shareSendPost')}
          </Text>
          <View style={styles.searchRow}>
            <Ionicons name="search" size={18} color={colors.muted} />
            <TextInput
              style={styles.searchInput}
              value={query}
              onChangeText={setQuery}
              placeholder={t('timeline.shareSearch')}
              placeholderTextColor={colors.faint}
            />
          </View>
          {loading ? (
            <ActivityIndicator color={colors.accent} style={styles.loading} />
          ) : (
            <FlatList
              data={filtered}
              keyExtractor={(u) => u.user_id}
              style={styles.list}
              ListEmptyComponent={<Text style={styles.empty}>{t('timeline.shareNoPeople')}</Text>}
              renderItem={({ item }) => {
                const on = selected.has(item.user_id);
                return (
                  <TouchableOpacity
                    style={styles.row}
                    activeOpacity={0.7}
                    onPress={() => toggle(item.user_id)}>
                    <Avatar uri={avatars[item.user_id] ?? null} name={item.shown_name} size={44} />
                    <View style={styles.rowText}>
                      <Text style={styles.name} numberOfLines={1}>
                        {item.shown_name}
                      </Text>
                      {item.username ? (
                        <Text style={styles.username} numberOfLines={1}>
                          @{item.username}
                        </Text>
                      ) : null}
                    </View>
                    <View style={[styles.check, on && styles.checkOn]}>
                      {on ? <Ionicons name="checkmark" size={16} color={colors.white} /> : null}
                    </View>
                  </TouchableOpacity>
                );
              }}
            />
          )}
          <TextInput
            style={styles.messageInput}
            value={message}
            onChangeText={setMessage}
            placeholder={t('timeline.shareMessagePlaceholder')}
            placeholderTextColor={colors.faint}
          />
          <TouchableOpacity
            style={[styles.sendBtn, selected.size === 0 && styles.sendBtnOff]}
            disabled={selected.size === 0 || sending}
            onPress={() => void doSend()}>
            {sending ? (
              <ActivityIndicator color={colors.white} />
            ) : (
              <Text style={styles.sendText}>
                {selected.size > 1
                  ? t('timeline.shareSendToCount', { count: selected.size })
                  : t('timeline.send')}
              </Text>
            )}
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' },
    backdropTap: { flex: 1 },
    sheet: {
      backgroundColor: colors.sheet,
      borderTopStartRadius: 28,
      borderTopEndRadius: 28,
      paddingHorizontal: spacing.md,
      paddingBottom: spacing.lg,
      paddingTop: spacing.sm,
      maxHeight: '82%',
    },
    handle: {
      alignSelf: 'center',
      width: 44,
      height: 5,
      borderRadius: 3,
      backgroundColor: colors.sheetHandle,
      marginBottom: spacing.md,
    },
    title: {
      color: colors.text,
      fontSize: fonts.sizes.lg,
      fontWeight: '800',
      textAlign: 'center',
      marginBottom: spacing.md,
    },
    searchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      backgroundColor: colors.surface,
      borderRadius: radius.full,
      paddingHorizontal: spacing.md,
      minHeight: 44,
    },
    // بلا صندوق/إطار حوالين الحقل — المؤشر بس (قاعدة الحقول الثابتة)
    searchInput: { flex: 1, color: colors.text, fontSize: fonts.sizes.md, paddingVertical: 8 },
    loading: { paddingVertical: spacing.xl },
    list: { marginTop: spacing.sm },
    empty: { color: colors.muted, textAlign: 'center', paddingVertical: spacing.xl },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      minHeight: 60,
      paddingVertical: spacing.xs,
    },
    rowText: { flex: 1, minWidth: 0 },
    name: { color: colors.text, fontWeight: '700', fontSize: fonts.sizes.md },
    username: { color: colors.muted, fontSize: fonts.sizes.sm, marginTop: 1 },
    check: {
      width: 26,
      height: 26,
      borderRadius: 13,
      borderWidth: 1.5,
      borderColor: colors.sheetHandle,
      alignItems: 'center',
      justifyContent: 'center',
    },
    checkOn: { backgroundColor: colors.accent, borderColor: colors.accent },
    messageInput: {
      color: colors.text,
      fontSize: fonts.sizes.md,
      minHeight: 44,
      marginTop: spacing.sm,
      paddingVertical: spacing.xs,
    },
    sendBtn: {
      backgroundColor: colors.accent,
      borderRadius: radius.full,
      minHeight: 50,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: spacing.sm,
    },
    sendBtnOff: { opacity: 0.45 },
    sendText: { color: colors.white, fontWeight: '800', fontSize: fonts.sizes.md },
  });
