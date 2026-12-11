// بند 8 — خصوصية الستوري: مين يقدر يشوف قصصي.
// الخيارات: الكل / أصدقائي (متابعة متبادلة) / أصدقائي باستثناء…
// / المشاركة فقط مع… — مع عدّاد + منتقي ناس من قائمة المتابَعين.
// الحفظ في profiles.story_audience + story_audience_except /
// story_audience_only. القراءة نفسها بتمرّ من RLS (can_view_story
// عند الوكيل A) — مفيش فلترة من العميل. الافتراضي 'all' = سلوك النهاردة.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import { Screen, BackButton } from '../components/ui';
import { Avatar } from '../components/Avatar';
import { Skeleton } from '../components/Skeleton';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { appAlert } from '../lib/dialog';
import type { FollowUser } from '../lib/types';
import { fetchFollowers, fetchFollowing } from '../services/timeline';
import {
  getStoryAudience,
  setStoryAudience,
  type StoryAudience,
} from '../services/stories';
import { fonts, radius, spacing, type ThemeColors } from '../theme';

export default function StoryPrivacy() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { profile: me } = useAuth();
  const [audience, setAudience] = useState<StoryAudience>('all');
  const [except, setExcept] = useState<string[]>([]);
  const [only, setOnly] = useState<string[]>([]);
  const [friends, setFriends] = useState<FollowUser[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pickerFor, setPickerFor] = useState<'except' | 'only' | null>(null);
  /** البند 99: لقطة القيم المحفوظة — الرجوع بيتأكد لو فيه تغييرات
   *  غير محفوظة بدل ما تختفي بصمت */
  const savedRef = useRef<{
    audience: StoryAudience;
    except: string[];
    only: string[];
  } | null>(null);

  const load = useCallback(async () => {
    if (!me) return;
    const [settings, following, followers] = await Promise.all([
      getStoryAudience(me.id),
      fetchFollowing(me.id),
      fetchFollowers(me.id),
    ]);
    setAudience(settings.audience);
    setExcept(settings.except);
    setOnly(settings.only);
    savedRef.current = {
      audience: settings.audience,
      except: settings.except,
      only: settings.only,
    };
    // أصدقائي = متابعة متبادلة
    const followerIds = new Set(followers.map((f) => f.user_id));
    setFriends(following.filter((f) => followerIds.has(f.user_id)));
    setLoaded(true);
  }, [me]);

  useEffect(() => {
    // الجلب في استمرار غير متزامن (مش setState متزامن جوه الـ effect):
    // load بتحدّث الحالة بس بعد await الجلب.
    void (async () => {
      await load();
    })();
  }, [load]);

  const togglePick = (id: string) => {
    if (pickerFor === 'except') {
      setExcept((prev) =>
        prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
      );
    } else if (pickerFor === 'only') {
      setOnly((prev) =>
        prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
      );
    }
  };

  const save = async () => {
    if (!me) return;
    setBusy(true);
    const ok = await setStoryAudience(me.id, { audience, except, only });
    setBusy(false);
    if (ok) {
      savedRef.current = { audience, except, only };
      appAlert('✓', t('storyPrivacy.saved'));
      router.back();
    } else {
      appAlert(t('common.error'), t('common.error'));
    }
  };

  const isDirty = () => {
    const s = savedRef.current;
    if (!s) return false;
    return (
      audience !== s.audience ||
      except.join(',') !== s.except.join(',') ||
      only.join(',') !== s.only.join(',')
    );
  };

  /** الرجوع من الشاشة: المنتقي بيتقفل الأول؛ ولو فيه تغييرات غير
   *  محفوظة بيتأكد قبل ما تختفي (البند 99). */
  const onBack = () => {
    if (pickerFor) {
      setPickerFor(null);
      return;
    }
    if (isDirty()) {
      appAlert(t('storyPrivacy.unsavedTitle'), t('storyPrivacy.unsavedBody'), [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('storyPrivacy.discardChanges'),
          style: 'destructive',
          onPress: () => router.back(),
        },
      ]);
      return;
    }
    router.back();
  };

  const options: {
    key: StoryAudience;
    title: string;
    desc: string;
    count?: number;
    picker?: 'except' | 'only';
  }[] = [
    { key: 'all', title: t('storyPrivacy.all'), desc: t('storyPrivacy.allDesc') },
    {
      key: 'friends',
      title: t('storyPrivacy.friends'),
      desc: t('storyPrivacy.friendsDesc'),
      count: friends.length,
    },
    {
      key: 'except',
      title: t('storyPrivacy.except'),
      desc: t('storyPrivacy.exceptDesc'),
      count: except.length,
      picker: 'except',
    },
    {
      key: 'only',
      title: t('storyPrivacy.only'),
      desc: t('storyPrivacy.onlyDesc'),
      count: only.length,
      picker: 'only',
    },
  ];

  if (!me) return <Screen>{null}</Screen>;

  return (
    <Screen title={t('storyPrivacy.title')} onBack={onBack}>
      {!loaded ? (
        // ع4: هياكل تحميل بدل «…» العارية أثناء الجلب
        <View style={{ gap: spacing.md, marginTop: spacing.md }}>
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} width="100%" height={48} borderRadius={8} />
          ))}
        </View>
      ) : pickerFor ? (
        <View style={{ flex: 1 }}>
          <View style={styles.backRow}>
            <BackButton onPress={() => setPickerFor(null)} />
            <Text style={styles.backText}>
              {pickerFor === 'except'
                ? t('storyPrivacy.except')
                : t('storyPrivacy.only')}
            </Text>
          </View>
          <Text style={styles.countLine}>
            {t('storyPrivacy.selected', {
              count: pickerFor === 'except' ? except.length : only.length,
            })}
          </Text>
          <FlatList
            data={friends}
            keyExtractor={(f) => f.user_id}
            showsVerticalScrollIndicator={false}
            ListEmptyComponent={
              // البند 99: حالة الفراغ بتشرح إن المنتقي بيسرد الأصدقاء
              // المشتركين بس — مش رسالة «مفيش نتائج» بتاعة البحث
              <Text style={styles.emptyText}>{t('storyPrivacy.noFriendsYet')}</Text>
            }
            renderItem={({ item }) => {
              const picked = (
                pickerFor === 'except' ? except : only
              ).includes(item.user_id);
              return (
                <TouchableOpacity
                  style={styles.personRow}
                  onPress={() => togglePick(item.user_id)}>
                  <Avatar uri={item.avatar_url} name={item.shown_name} size={44} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.personName}>{item.shown_name}</Text>
                    {item.username ? (
                      <Text style={styles.personHandle}>@{item.username}</Text>
                    ) : null}
                  </View>
                  <Ionicons
                    name={picked ? 'checkmark-circle' : 'ellipse-outline'}
                    size={24}
                    color={picked ? colors.primary : colors.muted}
                  />
                </TouchableOpacity>
              );
            }}
          />
        </View>
      ) : (
        <View style={{ flex: 1 }}>
          {options.map((o) => {
            const active = audience === o.key;
            return (
              <View key={o.key}>
                <TouchableOpacity
                  style={styles.optionRow}
                  onPress={() => setAudience(o.key)}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.optionTitle}>
                      {o.title}
                      {o.count !== undefined ? ` (${o.count})` : ''}
                    </Text>
                    <Text style={styles.optionDesc}>{o.desc}</Text>
                  </View>
                  <Ionicons
                    name={active ? 'checkmark-circle' : 'ellipse-outline'}
                    size={24}
                    color={active ? colors.primary : colors.muted}
                  />
                </TouchableOpacity>
                {active && o.picker ? (
                  <TouchableOpacity
                    style={styles.pickBtn}
                    onPress={() => setPickerFor(o.picker ?? null)}>
                    <Text style={styles.pickBtnText}>
                      {t('storyPrivacy.pickPeople')}
                      {o.count ? ` (${o.count})` : ''}
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            );
          })}
          <View style={{ flex: 1 }} />
          <TouchableOpacity
            style={[styles.saveBtn, busy && { opacity: 0.5 }]}
            onPress={() => void save()}
            disabled={busy}>
            <Text style={styles.saveBtnText}>{t('common.save')}</Text>
          </TouchableOpacity>
          <View style={{ height: spacing.md }} />
        </View>
      )}
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    optionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      paddingVertical: spacing.md,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.stroke,
    },
    optionTitle: {
      color: colors.text,
      fontSize: fonts.sizes.md,
      fontWeight: fonts.weights.bold,
    },
    optionDesc: { color: colors.muted, fontSize: fonts.sizes.sm, marginTop: 2 },
    pickBtn: {
      alignSelf: 'flex-start',
      marginTop: spacing.sm,
      marginBottom: spacing.sm,
      backgroundColor: colors.surface,
      borderRadius: radius.full,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
    },
    pickBtnText: {
      color: colors.primaryBright,
      fontSize: fonts.sizes.sm,
      fontWeight: fonts.weights.bold,
    },
    saveBtn: {
      backgroundColor: colors.primaryCalm,
      borderRadius: radius.md,
      paddingVertical: 14,
      alignItems: 'center',
    },
    saveBtnText: {
      color: colors.onPrimary,
      fontSize: fonts.sizes.md,
      fontWeight: fonts.weights.bold,
    },
    backRow: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: spacing.sm },
    backText: { color: colors.text, fontSize: fonts.sizes.md, fontWeight: fonts.weights.bold },
    countLine: { color: colors.muted, fontSize: fonts.sizes.sm, marginBottom: spacing.sm },
    personRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      paddingVertical: spacing.sm,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.stroke,
    },
    personName: { color: colors.text, fontSize: fonts.sizes.md, fontWeight: fonts.weights.bold },
    personHandle: { color: colors.faint, fontSize: fonts.sizes.sm },
    emptyText: { color: colors.muted, textAlign: 'center', marginTop: spacing.xl },
  });
