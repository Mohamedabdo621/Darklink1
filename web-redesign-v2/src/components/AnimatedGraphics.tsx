import { motion } from 'motion/react';
import { Sparkles } from 'lucide-react';
import { FeatureItem } from '../data/darklinkData';

interface FeatureGraphicProps {
  id: FeatureItem['id'];
  isHovered: boolean;
}

export function FeatureGraphic({ id, isHovered }: FeatureGraphicProps) {
  switch (id) {
    case 'chat':
      return (
        <div className="relative flex h-32 w-full items-center justify-between gap-4 overflow-hidden rounded-xl border border-purple-400/25 bg-[#060116] px-4 py-3">
          <div
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                'radial-gradient(circle at 80% 50%, rgba(232,121,249,0.14), transparent 60%)',
            }}
            aria-hidden="true"
          />

          <div className="relative z-10 flex flex-1 flex-col gap-2.5">
            <motion.div
              animate={{ x: isHovered ? -5 : 0 }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              className="flex items-center gap-2 self-start rounded-xl rounded-tr-sm border border-purple-400/35 bg-purple-500/15 px-3 py-1.5"
            >
              <span className="h-2 w-2 rounded-full bg-fuchsia-300 shadow-[0_0_8px_#e879f9]" />
              <span className="text-xs font-semibold text-purple-100">اتصال مشفّر طرف لطرف</span>
            </motion.div>

            <motion.div
              animate={{ x: isHovered ? 5 : 0 }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              className="flex items-center gap-2.5 self-end rounded-xl rounded-tl-sm border border-fuchsia-400/35 bg-fuchsia-500/15 px-3.5 py-1.5"
            >
              <div className="flex h-4 items-center gap-0.5" aria-hidden="true">
                {[0.4, 0.9, 0.55, 1, 0.65, 0.95, 0.45, 0.85, 0.6, 0.9, 0.5].map((h, idx) => (
                  <span
                    key={idx}
                    className="animate-eq-bar w-0.5 rounded-full bg-gradient-to-t from-purple-400 to-fuchsia-300"
                    style={{
                      height: `${Math.round(h * 14)}px`,
                      animationDelay: `${idx * 0.09}s`,
                    }}
                  />
                ))}
              </div>
              <span className="font-mono text-[11px] font-bold tabular-nums text-fuchsia-200">
                0:12
              </span>
            </motion.div>
          </div>

          <svg viewBox="0 0 76 76" className="relative z-10 h-20 w-20 shrink-0" aria-hidden="true">
            <defs>
              <linearGradient id="chatNeonGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#a855f7" />
                <stop offset="100%" stopColor="#e879f9" />
              </linearGradient>
            </defs>
            <circle
              cx="38"
              cy="38"
              r="32"
              fill="none"
              stroke="url(#chatNeonGrad)"
              strokeWidth="1.4"
              strokeDasharray="10 6"
              className="animate-spin-medium"
              style={{ transformOrigin: '38px 38px' }}
            />
            <circle
              cx="38"
              cy="38"
              r="24"
              fill="none"
              stroke="rgba(232,121,249,0.35)"
              strokeWidth="1"
              strokeDasharray="3 5"
              className="animate-spin-reverse"
              style={{ transformOrigin: '38px 38px' }}
            />
            <path
              d="M25 30c0-3.2 2.6-5.5 5.8-5.5h14.4c3.2 0 5.8 2.3 5.8 5.5v10c0 3.2-2.6 5.5-5.8 5.5H34l-6.5 5.5v-5.8c-1.5-.9-2.5-2.6-2.5-4.4V30z"
              fill="rgba(168,85,247,0.22)"
              stroke="#e879f9"
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
            <circle cx="33" cy="35" r="1.8" fill="#fff" />
            <circle cx="38.5" cy="35" r="1.8" fill="#fff" />
            <circle cx="44" cy="35" r="1.8" fill="#fff" />
          </svg>
        </div>
      );

    case 'posts':
      return (
        <div className="relative flex h-28 w-full items-center justify-between gap-4 overflow-hidden rounded-xl border border-fuchsia-400/25 bg-[#060116] px-4">
          <div className="flex flex-1 flex-col gap-2.5">
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-purple-100">
                <span>بولات</span>
                <span className="font-mono font-bold tabular-nums text-fuchsia-300">68%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-purple-950/90">
                <motion.div
                  className="h-full w-full origin-right rounded-full bg-gradient-to-l from-fuchsia-400 to-purple-500"
                  animate={{ scaleX: isHovered ? 0.76 : 0.68 }}
                  transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
                />
              </div>
            </div>
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-purple-200/75">
                <span>تعليقات وتفاعل</span>
                <span className="font-mono font-bold tabular-nums text-purple-300">32%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-purple-950/90">
                <motion.div
                  className="h-full w-full origin-right rounded-full bg-purple-400/75"
                  animate={{ scaleX: isHovered ? 0.24 : 0.32 }}
                  transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
                />
              </div>
            </div>
          </div>

          <svg viewBox="0 0 72 72" className="h-16 w-16 shrink-0" aria-hidden="true">
            <line x1="20" y1="20" x2="52" y2="26" stroke="rgba(192,132,252,0.45)" strokeWidth="1.4" />
            <line x1="52" y1="26" x2="36" y2="54" stroke="rgba(232,121,249,0.45)" strokeWidth="1.4" />
            <line x1="36" y1="54" x2="20" y2="20" stroke="rgba(168,85,247,0.45)" strokeWidth="1.4" />
            <circle cx="20" cy="20" r="4.5" fill="#a855f7" />
            <circle cx="52" cy="26" r="5" fill="#e879f9" />
            <circle cx="36" cy="54" r="4.5" fill="#fbbf24" />
          </svg>
        </div>
      );

    case 'foryou':
      return (
        <div className="relative flex h-28 w-full flex-col justify-center gap-2.5 overflow-hidden rounded-xl border border-fuchsia-400/25 bg-[#060116] px-4">
          {[
            { label: 'من حد بتتابعه', w: '88%', hot: true },
            { label: 'تفاعل كبير', w: '70%', hot: false },
            { label: 'اكتشف حد جديد', w: '52%', hot: false },
          ].map((row) => (
            <div key={row.label} className="flex items-center gap-2.5">
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${row.hot ? 'bg-fuchsia-300 shadow-[0_0_8px_#e879f9]' : 'bg-purple-400/70'}`}
              />
              <div className="h-2.5 shrink-0 rounded-full bg-purple-500/25" style={{ width: row.w }} />
              <span className="shrink-0 text-[11px] font-semibold text-purple-200/80">{row.label}</span>
            </div>
          ))}
        </div>
      );

    case 'levels':
      return (
        <div className="relative flex h-28 w-full flex-col items-center justify-center gap-3 overflow-hidden rounded-xl border border-amber-400/30 bg-[#080218] px-5">
          <div className="flex items-center gap-2">
            <span className="text-lg font-black text-amber-300">★</span>
            <span className="font-mono text-sm font-bold text-white">مستوى 12</span>
            <span className="text-xs text-purple-200/70">· 1,250 نقطة خبرة</span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-purple-950/90">
            <motion.div
              className="h-full w-full origin-right rounded-full bg-gradient-to-l from-amber-300 to-amber-500"
              animate={{ scaleX: isHovered ? 0.82 : 0.68 }}
              transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
            />
          </div>
          <p className="text-[11px] text-purple-200/70">المستوى الجاي: 13</p>
        </div>
      );

    case 'ai':
      return (
        <div className="relative flex h-28 w-full flex-wrap items-center justify-center gap-3 overflow-hidden rounded-xl border border-purple-400/25 bg-[#060116] px-4">
          <div className="flex items-center gap-2 rounded-xl rounded-tr-sm border border-purple-400/35 bg-purple-500/15 px-3 py-2">
            <Sparkles className="h-4 w-4 shrink-0 text-fuchsia-300" />
            <span className="text-xs font-semibold text-purple-100">اسألني أي حاجة…</span>
          </div>
          <div className="flex items-center gap-2 rounded-xl rounded-tl-sm border border-fuchsia-400/35 bg-fuchsia-500/15 px-3 py-2">
            <span className="text-xs font-bold text-fuchsia-200">20 رسالة / اليوم</span>
          </div>
        </div>
      );

  }
}
