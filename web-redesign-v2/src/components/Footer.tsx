import { DARKLINK_LINKS, PageRoute } from '../data/darklinkData';

interface FooterProps {
  onNavigate: (route: PageRoute) => void;
}

export function Footer({ onNavigate }: FooterProps) {
  const year = new Date().getFullYear();

  return (
    <footer className="relative z-10 mt-16 border-t border-purple-500/20 bg-[#040018]/80 py-10">
      <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-6 px-4 text-center sm:flex-row sm:px-6 sm:text-right">
        <div className="space-y-1">
          <p className="text-base font-black tracking-wider text-white">DARKLINK</p>
          <p className="text-xs text-purple-200/60">
            اتعرّف على ناس جديدة — شات مشفّر وبوستات وتفاعل.
          </p>
        </div>

        <nav className="flex flex-wrap items-center justify-center gap-6 text-sm text-purple-200/75" aria-label="روابط التذييل">
          <button
            type="button"
            onClick={() => onNavigate('home')}
            className="transition-colors hover:text-white whitespace-nowrap cursor-pointer"
          >
            الرئيسية
          </button>
          <button
            type="button"
            onClick={() => onNavigate('download')}
            className="transition-colors hover:text-white whitespace-nowrap cursor-pointer"
          >
            التحميل
          </button>
          <button
            type="button"
            onClick={() => onNavigate('privacy')}
            className="transition-colors hover:text-white whitespace-nowrap cursor-pointer"
          >
            سياسة الخصوصية
          </button>
          <button
            type="button"
            onClick={() => onNavigate('terms')}
            className="transition-colors hover:text-white whitespace-nowrap cursor-pointer"
          >
            شروط الاستخدام
          </button>
          <a
            href={`mailto:${DARKLINK_LINKS.supportEmail}`}
            className="transition-colors hover:text-white whitespace-nowrap"
          >
            تواصل معنا
          </a>
        </nav>

        <div className="flex flex-col items-center gap-2.5 sm:items-end">
          <div className="flex flex-wrap items-center justify-center gap-3 text-xs font-semibold text-purple-200/80">
            <a
              href={DARKLINK_LINKS.telegram}
              target="_blank"
              rel="noopener noreferrer"
              className="transition-colors hover:text-fuchsia-300 whitespace-nowrap"
            >
              قناة التليجرام
            </a>
            <span className="text-purple-500/40" aria-hidden="true">·</span>
            <a
              href={DARKLINK_LINKS.instagram}
              target="_blank"
              rel="noopener noreferrer"
              className="transition-colors hover:text-fuchsia-300 whitespace-nowrap"
            >
              إنستجرام
            </a>
          </div>
          <p className="text-xs tabular-nums text-purple-300/50">
            © {year} DARKLINK — كل الحقوق محفوظة.
          </p>
        </div>
      </div>
    </footer>
  );
}
