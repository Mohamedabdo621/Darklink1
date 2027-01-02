/** تركيز قوي على حقل كتابة (رد/تعليق) عشان الكيبورد يطلع فورًا —
 *  نفس نمط إصلاح رد الشات، مشترك لكل أسطح الرد:
 *  - تركيز بعد أول إطار (شريط الاقتباس/وضع الرد بيغيّر التخطيط،
 *    فالتركيز الفوري قبل اكتمال التخطيط ممكن يضيع).
 *  - على أندرويد الحقل ممكن يكون «مركّز» والكيبورد مقفول (المستخدم
 *    قفله بزر الرجوع مثلًا) — ساعتها focus() لوحدها ما بتفتحش
 *    الكيبورد، فبنعمل blur وبعدها focus بعد 50ms.
 *  - تكرار قصير (160ms و350ms) لو التركيز ضاع مع إعادة التخطيط أو
 *    قفل ورقة/قائمة كانت مفتوحة فوق الحقل.
 *  المحاولات اللاحقة بتشتغل بس لو الحقل لسه مش مركّز، وحيلة
 *  الـ blur بتتعمل مرة واحدة في أول محاولة بس، وكل ده في نافذة
 *  قصيرة (350ms) بعد ضغطة الرد نفسها. */
type FocusableInput = {
  focus: () => void;
  blur: () => void;
  isFocused?: () => boolean;
};

export function focusComposerInput(ref: { current: FocusableInput | null }) {
  const focusOnce = (allowBlurTrick: boolean) => {
    const input = ref.current;
    if (!input) return;
    if (allowBlurTrick && input.isFocused?.()) {
      input.blur();
      setTimeout(() => ref.current?.focus(), 50);
    } else if (!input.isFocused?.()) {
      input.focus();
    }
  };
  requestAnimationFrame(() => focusOnce(true));
  setTimeout(() => focusOnce(false), 160);
  setTimeout(() => {
    if (!ref.current?.isFocused?.()) ref.current?.focus();
  }, 350);
}
