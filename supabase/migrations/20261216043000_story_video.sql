-- ستوري فيديو (١٠–٦٠ ثانية): نوع video + مدة الفيديو.
-- طُبقت على القاعدة الحية 2026-12-16 بالتوكن الجديد واتحقق منها.
-- الريلز منشورات فيديو عادية (posts.media_type='video' موجود أصلاً)
-- فلا تحتاج هجرة.

alter table public.stories
  drop constraint if exists stories_type_check;

alter table public.stories
  add constraint stories_type_check
  check (type in ('text', 'image', 'video'));

alter table public.stories
  add column if not exists duration_sec integer
  check (duration_sec is null or (duration_sec >= 1 and duration_sec <= 60));
