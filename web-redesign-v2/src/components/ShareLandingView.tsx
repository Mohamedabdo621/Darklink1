import { useState } from 'react';
import { motion } from 'motion/react';
import { Check, Copy, Download, Smartphone } from 'lucide-react';
import { DARKLINK_LINKS, ShareContext } from '../data/darklinkData';

interface ShareLandingViewProps {
  share: ShareContext;
}

export function ShareLandingView({ share }: ShareLandingViewProps) {
  const [copied, setCopied] = useState(false);

  const isInvite = share.kind === 'r';
  const encodedCode = encodeURIComponent(share.code);
  const deepLink = isInvite
    ? `darklink://register?ref=${encodedCode}`
    : `darklink://user/${encodedCode}`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(share.code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
      className="mx-auto max-w-lg px-4 py-14 text-center sm:px-6"
    >
      <div className="rounded-3xl border border-purple-500/30 bg-[#0d0322]/95 p-7">
        <div className="mx-auto mb-4 flex h-20 w-20 items-center justify-center rounded-full border border-fuchsia-400/40 bg-gradient-to-br from-purple-600/35 to-fuchsia-600/30 text-2xl font-black text-white shadow-lg shadow-purple-700/30">
          {'DL'}
        </div>

        <h1 className="text-2xl font-black text-white">
          {isInvite ? 'دعوة من صديق!' : 'بروفايل على DARKLINK'}
        </h1>

        <p className="mt-2 text-sm leading-relaxed text-purple-200/80">
          {isInvite ? (
            'حد دعاك تنضم لـ DARKLINK — سجّل بالكود ده وانضم للمجتمع.'
          ) : (
            'حد شارك معاك البروفايل ده من تطبيق DARKLINK.'
          )}
        </p>

        <div className="mt-5 flex items-center justify-center gap-2">
          <span className="text-xs text-purple-300/75">
            {isInvite ? 'كود الدعوة:' : 'الكود:'}
          </span>
          <code
            dir="ltr"
            className="rounded-xl border border-dashed border-purple-400/50 bg-purple-500/15 px-4 py-1.5 font-mono text-base font-black tracking-widest text-white"
          >
            {share.code}
          </code>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 rounded-lg border border-purple-500/30 bg-purple-950/60 px-2.5 py-1.5 text-xs font-semibold text-purple-100 hover:bg-purple-900/60 cursor-pointer"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copied ? 'تم' : 'نسخ'}</span>
          </button>
        </div>

        <p className="mt-4 text-xs text-purple-300/60">
          {isInvite
            ? 'سجّل في التطبيق بالكود ده عشان تنضم.'
            : 'المحتوى الحقيقي للبروفايل (الاسم والصورة والبوستات) بيظهر جوه التطبيق بعد تسجيل الدخول.'}
        </p>
      </div>

      <div className="mt-6 grid gap-3">
        <a
          href={DARKLINK_LINKS.apkRelease}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-l from-purple-600 to-fuchsia-600 px-5 py-3.5 text-sm font-extrabold text-white shadow-lg shadow-purple-700/30 hover:brightness-110"
        >
          <Download className="h-4 w-4" />
          <span>حمّل التطبيق</span>
        </a>
        <a
          href={deepLink}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-purple-400/30 bg-purple-950/40 px-5 py-3 text-sm font-bold text-purple-100 hover:bg-purple-900/40"
        >
          <Smartphone className="h-4 w-4" />
          <span>افتح في التطبيق</span>
        </a>
      </div>

      <p className="mt-4 text-xs text-purple-300/55">
        لو التطبيق مش متثبت عندك، حمّله الأول وبعدين دوس «افتح في التطبيق».
      </p>
    </motion.section>
  );
}
