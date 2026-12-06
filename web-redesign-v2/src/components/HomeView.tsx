import { memo, useState } from 'react';
import { motion } from 'motion/react';
import { Download, ExternalLink, Send, Sparkles } from 'lucide-react';
import {
  DARKLINK_LINKS,
  FEATURES,
  FeatureItem,
  PageRoute,
} from '../data/darklinkData';
import { FeatureGraphic } from './AnimatedGraphics';
import { HeroHologram } from './HeroHologram';
import { LaunchCountdown } from './LaunchCountdown';

interface HomeViewProps {
  onNavigate: (route: PageRoute) => void;
}

const BentoFeatureCard = memo(function BentoFeatureCard({
  feature,
  gridClass,
}: {
  feature: FeatureItem;
  gridClass: string;
}) {
  const [hovered, setHovered] = useState(false);

  const glowHoverClass =
    feature.accent === 'gold'
      ? 'hover:border-amber-400/55 hover:shadow-[0_0_28px_rgba(251,191,36,0.16)]'
      : feature.accent === 'fuchsia'
        ? 'hover:border-fuchsia-400/55 hover:shadow-[0_0_28px_rgba(232,121,249,0.18)]'
        : 'hover:border-purple-400/55 hover:shadow-[0_0_28px_rgba(168,85,247,0.18)]';

  return (
    <motion.article
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
      initial={{ opacity: 0, y: 14 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.15 }}
      transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
      className={`group relative flex flex-col justify-between gap-4 overflow-hidden rounded-2xl border border-purple-500/25 bg-[#0a021d]/92 p-5 transition-transform duration-200 hover:-translate-y-1 ${glowHoverClass} ${gridClass}`}
    >
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-xs font-semibold tabular-nums text-purple-300/80">
            {feature.index}. {feature.subtitle}
          </span>
        </div>

        <FeatureGraphic id={feature.id} isHovered={hovered} />

        <div className="space-y-1.5 pt-1">
          <h3 className="text-lg font-extrabold text-white">{feature.title}</h3>
          <p className="text-sm leading-relaxed text-purple-200/80">{feature.description}</p>
        </div>
      </div>

      <p className="border-t border-purple-500/15 pt-3 text-xs font-medium text-purple-300/70">
        {feature.meta}
      </p>
    </motion.article>
  );
});

export function HomeView({ onNavigate }: HomeViewProps) {
  const bentoGridClasses: Record<FeatureItem['id'], string> = {
    chat: 'lg:col-span-3',
    posts: 'lg:col-span-3',
    foryou: 'lg:col-span-2',
    levels: 'lg:col-span-2',
    ai: 'lg:col-span-2',
  };

  return (
    <div className="space-y-24 pb-10">
      {/* Futuristic Hero Section */}
      <section className="mx-auto max-w-6xl px-4 pt-10 sm:px-6 lg:pt-14">
        <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-12">
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
            className="space-y-6 text-center lg:col-span-7 lg:text-right"
          >
            <div className="space-y-2">
              <p className="text-xs font-bold text-amber-300">
                نسخة أندرويد مجانية · الإصدار 1.0.0 · متاح دلوقتي للتحميل
              </p>
              <h1 className="text-balance text-[clamp(2.3rem,4.6vw,3.9rem)] font-black leading-[1.16] tracking-tight text-white">
                DARKLINK —{' '}
                <span className="glow-text-purple bg-gradient-to-l from-amber-300 via-fuchsia-400 to-purple-400 bg-clip-text text-transparent">
                  اتعرّف على ناس جديدة
                </span>
              </h1>
            </div>

            <p className="mx-auto max-w-2xl text-base leading-relaxed text-purple-100/85 sm:text-lg lg:mx-0">
              شات مشفّر، بوستات وتفاعل، وذكاء اصطناعي مفتوح — كل ده في مكان واحد. حمّل النسخة الرسمية للأندرويد وادخل عالم DARKLINK.
            </p>

            {/* Isolated Countdown Component */}
            <LaunchCountdown onNavigate={onNavigate} />

            {/* Glowing Futuristic Download CTA */}
            <div className="flex flex-wrap items-center justify-center gap-3.5 pt-1 lg:justify-start">
              <a
                href={DARKLINK_LINKS.apkRelease}
                target="_blank"
                rel="noopener noreferrer"
                className="group relative inline-flex items-center justify-center gap-2.5 overflow-hidden rounded-xl bg-gradient-to-l from-purple-600 via-fuchsia-600 to-purple-500 px-7 py-3.5 text-sm font-black text-white shadow-[0_0_32px_rgba(168,85,247,0.5)] transition-transform duration-150 hover:scale-[1.02] hover:brightness-110 active:scale-[0.98] whitespace-nowrap shrink-0"
              >
                <span
                  className="animate-shimmer pointer-events-none absolute inset-y-0 w-1/2 bg-gradient-to-r from-transparent via-white/30 to-transparent"
                  aria-hidden="true"
                />
                <Download className="relative z-10 h-4 w-4" />
                <span className="relative z-10">حمّل التطبيق (APK)</span>
              </a>

              <button
                type="button"
                onClick={() => onNavigate('download')}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-purple-400/35 bg-purple-950/60 px-5 py-3.5 text-sm font-bold text-purple-100 transition-colors hover:border-fuchsia-400/60 hover:bg-purple-900/60 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>تفاصيل التحميل و SHA-256</span>
              </button>
            </div>

            <p className="text-xs text-purple-300/70">
              نسخة أندرويد · مجانية · الحجم التقريبي ~141MB · الإصدار 1.0.0
            </p>

            {/* Official Social Links */}
            <div className="flex flex-wrap items-center justify-center gap-5 pt-1 text-xs font-semibold text-purple-200/80 lg:justify-start">
              <a
                href={DARKLINK_LINKS.telegram}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 transition-colors hover:text-fuchsia-300 whitespace-nowrap"
              >
                <Send className="h-3.5 w-3.5 text-fuchsia-300" />
                <span>قناة التليجرام</span>
                <ExternalLink className="h-3 w-3 opacity-60" />
              </a>
              <span className="text-purple-500/40" aria-hidden="true">·</span>
              <a
                href={DARKLINK_LINKS.instagram}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 transition-colors hover:text-fuchsia-300 whitespace-nowrap"
              >
                <span>إنستجرام الرسمي</span>
                <ExternalLink className="h-3 w-3 opacity-60" />
              </a>
            </div>
          </motion.div>

          <div className="lg:col-span-5">
            <HeroHologram />
          </div>
        </div>
      </section>

      {/* Bento Features Section */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="mb-8 flex flex-col items-start justify-between gap-3 border-b border-purple-500/25 pb-5 sm:flex-row sm:items-end">
          <div className="space-y-1.5">
            <p className="text-xs font-bold text-fuchsia-300">مميزات تطبيق DARKLINK</p>
            <h2 className="text-balance text-2xl font-black text-white sm:text-3xl">
              إيه اللي مستنيك جوه التطبيق؟
            </h2>
          </div>
          <p className="max-w-md text-sm text-purple-200/75">
            نظرة سريعة على كل حاجة هتلاقيها بمجرد تثبيت التطبيق على جهازك.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-6">
          {FEATURES.map((feature) => (
            <BentoFeatureCard
              key={feature.id}
              feature={feature}
              gridClass={bentoGridClasses[feature.id]}
            />
          ))}
        </div>
      </section>

      {/* Download CTA Section */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="relative overflow-hidden rounded-3xl border border-purple-400/35 bg-[#0c0322]/95 p-6 shadow-[0_0_40px_rgba(168,85,247,0.16)] sm:p-10">
          <div
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                'radial-gradient(45% 65% at 15% 15%, rgba(168,85,247,0.14), transparent 70%), radial-gradient(45% 65% at 88% 85%, rgba(232,121,249,0.12), transparent 70%)',
            }}
            aria-hidden="true"
          />

          <div className="relative z-10 flex flex-col items-center gap-4 text-center">
            <div className="inline-flex items-center gap-2 text-xs font-bold text-fuchsia-300">
              <Sparkles className="h-4 w-4" />
              <span>متاح دلوقتي — مجانًا للأندرويد</span>
            </div>
            <h2 className="text-balance text-2xl font-black text-white sm:text-3xl">
              جاهز تدخل عالم DARKLINK؟
            </h2>
            <p className="max-w-xl text-sm leading-relaxed text-purple-200/80">
              حمّل التطبيق وابدأ: شات مشفّر، بوستات وتفاعل، وتبويب «لك» اللي بيرتب
              البوستات على ذوقك. وتابع قناة التليجرام عشان يوصلك كل جديد.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <a
                href={DARKLINK_LINKS.apkRelease}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-l from-purple-600 via-fuchsia-600 to-purple-500 px-7 py-3.5 text-sm font-black text-white shadow-[0_0_32px_rgba(168,85,247,0.5)] transition-transform duration-150 hover:scale-[1.02] hover:brightness-110 active:scale-[0.98] whitespace-nowrap"
              >
                <Download className="h-4 w-4" />
                <span>حمّل التطبيق (APK)</span>
              </a>
              <a
                href={DARKLINK_LINKS.telegram}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-xl border border-purple-400/35 bg-purple-950/60 px-5 py-3.5 text-sm font-bold text-purple-100 transition-colors hover:border-fuchsia-400/60 hover:bg-purple-900/60 whitespace-nowrap"
              >
                <Send className="h-4 w-4 text-fuchsia-300" />
                <span>قناة التليجرام</span>
              </a>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
