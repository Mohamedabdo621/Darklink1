import { motion } from 'motion/react';
import { Download, Send, ShieldCheck } from 'lucide-react';
import { DARKLINK_LINKS, RELEASE_DETAILS } from '../data/darklinkData';

export function DownloadView() {
  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
      className="mx-auto max-w-3xl space-y-8 px-4 py-12 sm:px-6"
    >
      <div className="space-y-2 text-center">
        <p className="text-xs font-semibold text-fuchsia-300">صفحة التحميل الرسمية</p>
        <h1 className="text-balance text-3xl font-black text-white sm:text-4xl">
          حمّل DARKLINK
        </h1>
        <p className="mx-auto max-w-xl text-sm text-purple-200/75">
          دي الصفحة الرسمية الوحيدة للتحميل — أي رابط تحميل تاني مش من هنا مش رسمي.
        </p>
      </div>

      {/* Release Card */}
      <div className="rounded-3xl border border-purple-500/30 bg-[#0d0322]/95 p-6 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-purple-500/20 pb-5">
          <div className="space-y-1">
            <span className="font-mono text-2xl font-black text-white tabular-nums">
              {RELEASE_DETAILS.version}
            </span>
            <p className="text-xs text-purple-200/70">النسخة الرسمية لأجهزة أندرويد</p>
          </div>
          <span className="text-xs font-bold text-amber-300">{RELEASE_DETAILS.statusText}</span>
        </div>

        <dl className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="rounded-2xl border border-purple-500/15 bg-[#060114]/80 p-4">
            <dt className="text-xs text-purple-300/65">التاريخ</dt>
            <dd className="mt-1 text-sm font-bold text-white">{RELEASE_DETAILS.date}</dd>
          </div>
          <div className="rounded-2xl border border-purple-500/15 bg-[#060114]/80 p-4">
            <dt className="text-xs text-purple-300/65">النظام</dt>
            <dd className="mt-1 text-sm font-bold text-white">{RELEASE_DETAILS.platform}</dd>
          </div>
          <div className="rounded-2xl border border-purple-500/15 bg-[#060114]/80 p-4">
            <dt className="text-xs text-purple-300/65">الحجم</dt>
            <dd className="mt-1 font-mono text-sm font-bold tabular-nums text-white" dir="ltr">
              {RELEASE_DETAILS.size}
            </dd>
          </div>
          <div className="rounded-2xl border border-purple-500/15 bg-[#060114]/80 p-4">
            <dt className="text-xs text-purple-300/65">SHA-256</dt>
            <dd className="mt-1 break-all font-mono text-xs font-semibold text-fuchsia-300">
              {RELEASE_DETAILS.sha256}
            </dd>
          </div>
        </dl>

        <p className="mt-5 text-sm leading-relaxed text-purple-200/80">
          النسخة الرسمية متاحة دلوقتي للتحميل من هنا — حمّلها، وتابع قناة التليجرام عشان يوصلك كل جديد.
        </p>

        <div className="mt-6 flex flex-wrap gap-3">
          <a
            href={DARKLINK_LINKS.apkRelease}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-l from-purple-600 to-fuchsia-600 px-5 py-3.5 text-sm font-extrabold text-white shadow-lg shadow-purple-700/30 transition-all hover:brightness-110 whitespace-nowrap"
          >
            <Download className="h-4 w-4" />
            <span>حمّل التطبيق (APK)</span>
          </a>

          <a
            href={DARKLINK_LINKS.telegram}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-purple-400/30 bg-purple-950/40 px-5 py-3.5 text-sm font-bold text-purple-100 transition-colors hover:bg-purple-900/40 whitespace-nowrap"
          >
            <Send className="h-4 w-4 text-fuchsia-300" />
            <span>تابع قناة التليجرام</span>
          </a>
        </div>
      </div>

      {/* Verification Note */}
      <div className="rounded-3xl border border-purple-500/25 bg-[#0c0320]/85 p-6 sm:p-7">
        <div className="flex items-start gap-3">
          <ShieldCheck className="mt-0.5 h-6 w-6 shrink-0 text-fuchsia-300" />
          <div className="space-y-1.5">
            <h2 className="text-lg font-extrabold text-white">إزاي تتأكد إن الملف أصلي؟</h2>
            <p className="text-sm leading-relaxed text-purple-200/75">
              بعد ما تنزّل الـ APK، قارن بصمته (SHA-256) بالبصمة المكتوبة فوق. لو مختلفة، متنصّبش الملف وبلّغنا على{' '}
              <a
                href={`mailto:${DARKLINK_LINKS.supportEmail}`}
                dir="ltr"
                className="font-mono text-xs text-fuchsia-300 underline-offset-4 hover:underline"
              >
                {DARKLINK_LINKS.supportEmail}
              </a>
              .
            </p>
          </div>
        </div>
      </div>
    </motion.section>
  );
}
