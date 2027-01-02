// DARKLINK — تأجيل الشغل غير المهم لما بعد أول رسمة، ففتح
// التطبيق يفضل خفيف. أي مهمة مؤجلة فشلها صامت.
// (InteractionManager اتشال من React Native 0.88 — بنستنى
// إطارين رسم وبعدين المهلة المطلوبة.)

type IdleHandle = ReturnType<typeof setTimeout>;

/**
 * شغّل المهمة بعد أول رسمتين + مهلة اختيارية.
 * بيرجع دالة إلغاء (لتنظيف الـuseEffect).
 */
export function deferNonCritical(
  task: () => void,
  delayMs = 0,
): () => void {
  let cancelled = false;
  let timer: IdleHandle | null = null;
  let raf2 = 0;
  const raf1 = requestAnimationFrame(() => {
    raf2 = requestAnimationFrame(() => {
      if (cancelled) return;
      timer = setTimeout(() => {
        if (cancelled) return;
        try {
          task();
        } catch {
          // شغل مؤجل فشل — عمره ما يكسر الفتح
        }
      }, delayMs);
    });
  });
  return () => {
    cancelled = true;
    cancelAnimationFrame(raf1);
    if (raf2) cancelAnimationFrame(raf2);
    if (timer) clearTimeout(timer);
  };
}
