import { useRef } from 'react';
import { motion, useMotionValue, useSpring, useTransform } from 'motion/react';
import { Image, MessageCircle, ShieldCheck, Trophy } from 'lucide-react';
// Logo lives at /assets/logo.png on the deployed site (same file as the
// repo's site/assets/logo.png) — referenced by URL so the build emits no
// binary asset that needs a separate upload.
const logoImg = '/assets/logo.png';

export function HeroHologram() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mouseX = useMotionValue(0);
  const mouseY = useMotionValue(0);

  const smoothX = useSpring(mouseX, { stiffness: 170, damping: 24 });
  const smoothY = useSpring(mouseY, { stiffness: 170, damping: 24 });

  const rotateY = useTransform(smoothX, [-0.5, 0.5], [-10, 10]);
  const rotateX = useTransform(smoothY, [-0.5, 0.5], [10, -10]);

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    mouseX.set((e.clientX - rect.left) / rect.width - 0.5);
    mouseY.set((e.clientY - rect.top) / rect.height - 0.5);
  };

  const handlePointerLeave = () => {
    mouseX.set(0);
    mouseY.set(0);
  };

  return (
    <div
      ref={containerRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      className="relative mx-auto flex h-[350px] w-[350px] items-center justify-center sm:h-[410px] sm:w-[410px]"
      style={{ perspective: 900 }}
    >
      {/* Pure radial gradient glow (zero blur filter cost) */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at 50% 50%, rgba(168,85,247,0.34) 0%, rgba(232,121,249,0.14) 38%, rgba(251,191,36,0.05) 56%, transparent 72%)',
        }}
        aria-hidden="true"
      />

      {/* Compositor-thread CSS rotating SVG rings */}
      <svg
        viewBox="0 0 420 420"
        className="pointer-events-none absolute inset-0 h-full w-full"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="holoRing1" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#a855f7" stopOpacity="0.9" />
            <stop offset="50%" stopColor="#e879f9" stopOpacity="0.65" />
            <stop offset="100%" stopColor="#fbbf24" stopOpacity="0.8" />
          </linearGradient>
          <linearGradient id="holoRing2" x1="100%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#e879f9" stopOpacity="0.75" />
            <stop offset="100%" stopColor="#6366f1" stopOpacity="0.15" />
          </linearGradient>
        </defs>

        <circle
          cx="210"
          cy="210"
          r="194"
          fill="none"
          stroke="url(#holoRing1)"
          strokeWidth="1.5"
          strokeDasharray="18 10 4 10"
          className="animate-spin-slow"
          style={{ transformOrigin: '210px 210px' }}
        />

        <circle
          cx="210"
          cy="210"
          r="164"
          fill="none"
          stroke="url(#holoRing2)"
          strokeWidth="2.2"
          strokeDasharray="95 55 35 55"
          strokeLinecap="round"
          className="animate-spin-reverse"
          style={{ transformOrigin: '210px 210px' }}
        />

        <circle
          cx="210"
          cy="210"
          r="134"
          fill="none"
          stroke="rgba(192, 132, 252, 0.32)"
          strokeWidth="1"
          strokeDasharray="2 8"
          className="animate-spin-medium"
          style={{ transformOrigin: '210px 210px' }}
        />

        <line x1="210" y1="26" x2="210" y2="78" stroke="rgba(232,121,249,0.4)" strokeWidth="1.2" />
        <line x1="210" y1="342" x2="210" y2="394" stroke="rgba(232,121,249,0.4)" strokeWidth="1.2" />
        <line x1="26" y1="210" x2="78" y2="210" stroke="rgba(168,85,247,0.4)" strokeWidth="1.2" />
        <line x1="342" y1="210" x2="394" y2="210" stroke="rgba(168,85,247,0.4)" strokeWidth="1.2" />
      </svg>

      {/* 3D Interactive Tilt Hologram Core */}
      <motion.div
        style={{ rotateX, rotateY, transformStyle: 'preserve-3d' }}
        className="relative z-10 flex flex-col items-center justify-center"
      >
        <div className="animate-float-slow relative overflow-hidden rounded-[32px] border border-fuchsia-400/45 bg-[#0c0322]/95 p-5 shadow-[0_0_45px_rgba(168,85,247,0.38)] sm:p-6">
          {/* Holographic scanline */}
          <div
            className="animate-holo-scan pointer-events-none absolute inset-x-0 top-0 h-14 bg-gradient-to-b from-transparent via-fuchsia-400/20 to-transparent"
            aria-hidden="true"
          />

          <div className="relative z-10 flex flex-col items-center gap-3.5">
            <div className="relative rounded-3xl bg-gradient-to-br from-purple-400 via-fuchsia-400 to-amber-300 p-0.5 shadow-[0_0_24px_rgba(232,121,249,0.4)]">
              <img
                src={logoImg}
                alt="شعار DARKLINK الرسمي"
                referrerPolicy="no-referrer"
                className="h-32 w-32 rounded-[22px] bg-[#030014] object-cover sm:h-36 sm:w-36"
              />
            </div>
            <div className="text-center">
              <p className="font-mono text-xs font-extrabold tracking-[0.22em] text-fuchsia-200">
                DARKLINK APK
              </p>
              <p className="mt-0.5 text-[11px] font-semibold text-amber-300">
                v1.0.0 · متاح دلوقتي
              </p>
            </div>
          </div>
        </div>
      </motion.div>

      {/* CSS-animated Floating Satellites */}
      <div
        className="animate-float-slow absolute top-6 right-4 z-20 flex items-center gap-1.5 rounded-xl border border-purple-400/40 bg-[#0d0224]/95 px-3 py-1.5 shadow-[0_0_16px_rgba(168,85,247,0.3)]"
        style={{ animationDelay: '0s' }}
      >
        <MessageCircle className="h-3.5 w-3.5 text-purple-300" />
        <span className="text-[11px] font-bold text-white">شات مشفّر</span>
      </div>

      <div
        className="animate-float-slow absolute top-8 left-4 z-20 flex items-center gap-1.5 rounded-xl border border-amber-400/45 bg-[#15062b]/95 px-3 py-1.5 shadow-[0_0_16px_rgba(251,191,36,0.25)]"
        style={{ animationDelay: '0.8s' }}
      >
        <Trophy className="h-3.5 w-3.5 text-amber-300" />
        <span className="text-[11px] font-bold text-amber-200">مستويات وخبرة</span>
      </div>

      <div
        className="animate-float-slow absolute bottom-7 right-4 z-20 flex items-center gap-1.5 rounded-xl border border-fuchsia-400/40 bg-[#0d0224]/95 px-3 py-1.5 shadow-[0_0_16px_rgba(232,121,249,0.3)]"
        style={{ animationDelay: '1.5s' }}
      >
        <Image className="h-3.5 w-3.5 text-fuchsia-300" />
        <span className="text-[11px] font-bold text-white">بوستات وتفاعل</span>
      </div>

      <div
        className="animate-float-slow absolute bottom-9 left-4 z-20 flex items-center gap-1.5 rounded-xl border border-purple-400/40 bg-[#0d0224]/95 px-3 py-1.5 shadow-[0_0_16px_rgba(168,85,247,0.3)]"
        style={{ animationDelay: '2.2s' }}
      >
        <ShieldCheck className="h-3.5 w-3.5 text-purple-300" />
        <span className="text-[11px] font-bold text-white">حماية وخصوصية</span>
      </div>
    </div>
  );
}
