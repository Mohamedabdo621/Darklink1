// GENERATED from privacy-safety-simple-drafts.md — do not hand-edit.
// Regenerate: python3 ~/workspace/goals/darklink-social-app/hidden_files/gen-trust-docs.py
// DARKLINK's own simplified safety system (no legal framing), approved by Alex 2026-12-01.
export type TrustDocId = 'privacy' | 'terms' | 'community' | 'wallet' | 'ai' | 'deletion';

export const TRUST_DOCS: Record<TrustDocId, { ar: string; en: string }> = {
  privacy: {
    ar: `## 1. مين إحنا؟
DARKLINK تطبيق تواصل اجتماعي للتعارف والدردشة والمشاركة. فريق صغير في مصر.
لو عندك أي سؤال عن بياناتك: **Darklinksupport@gmail.com**.

## 2. إيه البيانات اللي بنجمعها؟
- **بيانات حسابك:** إيميلك، اسم المستخدم، الاسم المعروض أو الاسم المستعار، تاريخ ميلادك، النوع (اختياري)، النبذة والاهتمامات (اختياري)، صورتك (اختياري).
- **اللي بتنشره وبتبعته:** رسايلك (نص وصوت وصور)، منشوراتك وتعليقاتك وقصصك وتفاعلاتك، إعادة النشر والحفظ والمتابعة، ومحادثاتك مع مساعد DARKLINK الذكي.
- **عشان الأمان:** سجلات الدخول، تقارير الأخطاء، البلاغات اللي بتبعتها أو بتتبعت ضدك، وسجلات إجراءات الإدارة.
- **لو اشتريت جواهر يدوي:** بنحتفظ بسجل الطلب (المبلغ والطريقة) وصورة إثبات التحويل. مش بنطلب بيانات بطاقات بنكية أبدًا.
- **الإشعارات:** رمز خاص بجهازك عشان نبعتلك إشعارات الرسايل والهدايا. تقدر توقفها من إعدادات جهازك.

## 3. بنستخدم بياناتك ليه؟
- عشان التطبيق يشتغل: الحساب والدردشة والنشر والإشعارات.
- عشان نحافظ على أمان المجتمع: نمنع الإساءة والاحتيال والمحتوى المخالف.
- عشان نرد على شكاواك وطلباتك في الدعم.
- عشان نأكد طلبات الشراء اليدوي.
- عشان نصلّح الأخطاء ونحسّن التطبيق.
- مش بنستخدم بياناتك في إعلانات، ومش بنبيعها لأي حد.

## 4. بنشارك بياناتك مع مين؟
مع الخدمات اللي بتشغّل التطبيق وبس:
- **Supabase:** قاعدة البيانات والتخزين وتسجيل الدخول.
- **Google Gemini وGroq:** عشان مساعد DARKLINK الذكي يرد عليك.
- **Brevo:** عشان نبعت إيميلات الدعم.
- **Expo:** عشان توصلك الإشعارات.
- مش بنشارك بياناتك مع معلنين، ومش بنبيعها.

## 5. بياناتك بتفضل قد إيه؟
- طول ما حسابك شغال، بياناتك ومحتواك موجودين.
- القصص بتتمسح لوحدها بعد 24 ساعة.
- الرسايل اللي بتمسحها بتختفي فورًا ومحدش بيشوفها تاني.
- لو حذفت حسابك، بياناتك ومحتواك بيتمسحوا (التفاصيل في مستند «حذف الحساب والبيانات»).

## 6. حقوقك
- تشوف بياناتك.
- تصححها من تعديل ملفك.
- تمسحها بحذف حسابك.
- تطلب نسخة من بياناتك.
- عشان تمارس أي حق من دول: ابعتلنا على Darklinksupport@gmail.com أو من شاشة الدعم في التطبيق، وهنرد عليك خلال 6 أيام عمل.

## 7. أمان بياناتك
- بنحمي بياناتك بالتشفير أثناء النقل، وضوابط وصول، وقواعد أمان في قاعدة البيانات.
- مفيش نظام آمن 100%. لو حصلت مشكلة وبياناتك بقت في خطر، هنبلغك.

## 8. السن
- التسجيل من سن 16 سنة وبس. بنتأكد من تاريخ ميلادك وانت بتسجل.
- لو عرفنا إن حد أقل من 16 سجّل، هنحذف حسابه فورًا. ولو ولي أمر بلغنا إن ابنه سجّل، هنحذف الحساب على طول.

## 9. التتبع والإعلانات
- التطبيق مفيهوش إعلانات ولا تتبع إعلاني.
- الموقع الرسمي بيستخدم بس الحاجات الضرورية عشان يشتغل (زي تذكّر اللغة).

## 10. لو غيّرنا القواعد دي
- ممكن نحدّث القواعد دي من وقت للتاني. هننشر النسخة الجديدة هنا، وهنبلغك في التطبيق لو التغيير كبير.
- **النسخة: 1.0 — التاريخ: 1 ديسمبر 2026.**`,
    en: `## 1. Who we are
DARKLINK is a social app for meeting people, chatting, and sharing. We are a small team in Egypt.
If you have any question about your data: **Darklinksupport@gmail.com**.

## 2. What data do we collect?
- **Your account:** your email, username, display name or alias, date of birth, gender (optional), bio and interests (optional), your photo (optional).
- **What you post and send:** your messages (text, voice, media), posts, comments, stories, reactions, reposts, saves, follows, and your chats with the DARKLINK AI assistant.
- **For safety:** sign-in records, error reports, reports you send or that are sent against you, and moderation action records.
- **If you buy gems manually:** we keep the order record (amount and method) and the transfer-proof image you upload. We never ask for bank card details.
- **Notifications:** a token for your device so we can send you message and gift notifications. You can stop them from your device settings.

## 3. Why do we use your data?
- So the app works: accounts, chat, posting, notifications.
- To keep the community safe: stopping abuse, fraud, and rule-breaking content.
- To answer your complaints and requests in support.
- To confirm manual purchase orders.
- To fix bugs and improve the app.
- We do not use your data for ads, and we do not sell it to anyone.

## 4. Who do we share your data with?
Only with the services that run the app:
- **Supabase:** the database, storage, and sign-in.
- **Google Gemini and Groq:** so the DARKLINK AI assistant can reply to you.
- **Brevo:** so we can send support emails.
- **Expo:** so notifications reach your device.
- We do not share your data with advertisers, and we do not sell it.

## 5. How long do we keep your data?
- While your account is active, your data and content stay.
- Stories are deleted on their own after 24 hours.
- Messages you delete disappear right away and nobody sees them again.
- If you delete your account, your data and content are deleted (see the "Account & Data Deletion" doc for details).

## 6. Your rights
- See your data.
- Fix it from your profile settings.
- Delete it by deleting your account.
- Ask for a copy of your data.
- To use any of these rights: email Darklinksupport@gmail.com or use the support screen in the app, and we will reply within 6 working days.

## 7. Keeping your data safe
- We protect your data with encryption while it travels, access controls, and safety rules in the database.
- No system is 100% safe. If something goes wrong and your data is at risk, we will tell you.

## 8. Age
- Registration is for ages 16 and over only. We check your date of birth when you sign up.
- If we find out someone under 16 signed up, we delete the account right away. If a parent tells us their child signed up, we delete the account right away too.

## 9. Tracking and ads
- The app has no ads and no ad tracking.
- The official website only uses what it needs to work (like remembering language).

## 10. If we change these rules
- We may update these rules from time to time. We will post the new version here, and tell you in the app if the change is big.
- **Version: 1.0 — Date: 1 December 2026.**`,
  },
  terms: {
    ar: `## 1. موافقتك
- باستخدامك DARKLINK أو إنشائك حساب، انت موافق على القواعد دي وعلى سياسة الخصوصية. لو مش موافق، متستخدمش التطبيق.

## 2. حسابك وعمرك
- التسجيل من 16 سنة وبس، حساب واحد لكل شخص، وبيانات صحيحة.
- انت مسؤول عن بيانات دخولك وعن كل اللي بيحصل من حسابك.
- مينفعش تبيع حسابك أو تديه لحد تاني أو تشاركه مع حد.

## 3. الممنوع
- الإساءة أو التحرش أو الكلام اللي فيه كراهية أو تمييز.
- أي محتوى جنسي من غير موافقة، وأي محتوى يستغل الأطفال — ده بيتشال فورًا.
- انتحال شخصية حد تاني، أو تدّعي إنك من فريق الدعم.
- الاحتيال والخداع عشان تاخد فلوس أو بيانات من حد.
- البريد العشوائي والإعلانات اللي محدش طلبها.
- محاولة اختراق التطبيق أو سرقة بيانات المستخدمين أو تجاوز أنظمة الأمان.
- استخدام التطبيق في شغل تجاري من غير إذن مننا.

## 4. محتواك
- المحتوى اللي بتنشره بتاعك، وانت مسؤول عنه.
- لما بتنشر حاجة، انت بتسمح لـ DARKLINK إنه يعرضها ويخزنها جوه التطبيق بس، عشان التطبيق يشتغل (يعني يعرضها للناس اللي انت سامح لهم يشوفوها). والسماح ده بينتهي لما تمسح المحتوى.
- لازم تكون مالك حقوق اللي بتنشره. ومن حقنا نشيل أي محتوى مخالف من غير إشعار.

## 5. الجواهر والمدفوعات
- الجواهر واشتراك VIP حاجات افتراضية جوه التطبيق بس، ملهاش قيمة فلوس، ومش بتتبدل بفلوس ولا بتتنقل بين الحسابات.
- الدفع حاليًا يدوي: حوّل عن طريق Vodafone Cash أو Etisalat Cash، وارفع صورة إثبات التحويل، والإدارة هتراجع وتفعّل الجواهر. الأسعار بالجنيه زي ما ظاهرة في المتجر.
- لو الدفع من متجر التطبيقات بقى متاح، هتمشي شروط المتجر على الشراء من خلاله.

## 6. الإيقاف والحظر
- من حقنا نحذرك أو نقيّد حسابك أو نوقفه مؤقتًا أو نهائيًا، من غير إشعار، لو خالفت القواعد دي أو أضريت بالمجتمع.
- لو اتوقفت، هتشوف شاشة بتقولك السبب والمدة (لو فيه مدة)، وتقدر تعترض من شاشة الدعم في التطبيق أو بإيميل الدعم.
- الحساب الموقوف بيفقد جواهره ومزايا VIP من غير استرداد.

## 7. مسؤوليتنا ومسؤوليتك
- بنبذل جهدنا عشان التطبيق يفضل شغال، بس مش بنقدر نوعد إنه مش هيقف أبدًا أو هيبقى من غير أخطاء.
- احنا مش مسؤولين عن تصرفات المستخدمين أو محتواهم أو أي تعامل بينك وبينهم. تعاملك مع الناس التانيين على مسؤوليتك.
- لو خالفت القواعد دي أو محتواك سبب مشكلة، انت اللي تتحمل النتيجة.

## 8. التغييرات
- ممكن نحدّث القواعد دي، وهننشر النسخة الجديدة هنا بتاريخها.
- **النسخة: 1.0 — التاريخ: 1 ديسمبر 2026.**`,
    en: `## 1. Your agreement
- By using DARKLINK or creating an account, you agree to these rules and to the Privacy Policy. If you do not agree, do not use the app.

## 2. Your account and age
- Registration is for ages 16 and over only, one account per person, with true information.
- You are responsible for your sign-in details and for everything that happens from your account.
- You may not sell your account, give it to someone else, or share it with anyone.

## 3. What is not allowed
- Abuse, harassment, or words full of hate or discrimination.
- Any sexual content without consent, and any content that exploits children — that is removed right away.
- Pretending to be someone else, or claiming to be part of the support team.
- Fraud and tricks to take money or data from someone.
- Spam and ads nobody asked for.
- Trying to hack the app, steal user data, or get around the safety systems.
- Using the app for business without our permission.

## 4. Your content
- The content you post is yours, and you are responsible for it.
- When you post something, you allow DARKLINK to show it and store it inside the app only, so the app can work (meaning: show it to the people you allow to see it). That permission ends when you delete the content.
- You must own the rights to what you post. We may remove any rule-breaking content without telling you first.

## 5. Gems and payments
- Gems and VIP are virtual things inside the app only. They have no money value, cannot be turned into money, and cannot move between accounts.
- Payment is manual right now: transfer with Vodafone Cash or Etisalat Cash, upload a transfer-proof image, and our team reviews it and activates the gems. Prices are in Egyptian pounds (EGP) as shown in the store.
- When app-store payment becomes available, the store's rules will apply to purchases made through it.

## 6. Suspension and bans
- We may warn you, limit your account, or suspend it for a while or for good, without telling you first, if you break these rules or harm the community.
- If you are suspended, you will see a screen telling you the reason and the duration (if there is one), and you can appeal from the support screen in the app or by support email.
- A suspended account loses its gems and VIP benefits without refund.

## 7. Our responsibility and yours
- We do our best to keep the app working, but we cannot promise it will never stop or never have errors.
- We are not responsible for what users do or post, or for any dealings between you and them. How you deal with other people is your responsibility.
- If you break these rules or your content causes a problem, you carry the result.

## 8. Changes
- We may update these rules, and we will post the new version here with its date.
- **Version: 1.0 — Date: 1 December 2026.**`,
  },
  community: {
    ar: `## 1. هدفنا
- DARKLINK مجتمع للتعارف والدردشة والمشاركة باحترام. القواعد دي عشان المكان يفضل آمن للكل، وبتسري على كل اللي بتنشره أو بتبعته — في العام أو الخاص، بهويتك العامة أو المجهولة. الهوية المجهولة بتحمي خصوصيتك، بس مش بتعفيك من القواعد.

## 2. عامل الناس إزاي
- **احترم اللي حواليك:** عامل الناس زي ما تحب يعاملوك. الاختلاف في الرأي مسموح، والإساءة مش مسموحة.
- **مفيش تحرش ولا كراهية:** التحرش الجنسي أو اللفظي، والكلام اللي فيه كراهية أو تمييز (دين، عرق، جنس، أو غيره) ممنوع.
- **مفيش عنف ولا تهديد:** التهديد بالأذى أو التحريض على العنف ممنوع.
- **مفيش محتوى جنسي من غير موافقة:** نشر صور أو مقاطع حميمية من غير موافقة أصحابها ممنوع، وأي محتوى يستغل الأطفال ممنوع تمامًا وبيتشال فورًا.
- **مفيش تشجيع على إيذاء النفس:** لو شفت حد في خطر، شجعه يطلب مساعدة وبلغنا.
- **مفيش احتيال ولا انتحال:** متنتحلش شخصية حد، ومتدّعيش إنك من الدعم، ومتخدعش حد عشان فلوس أو بيانات.
- **مفيش بريد عشوائي:** مترسلش رسايل جماعية محدش طلبها، ولا إعلانات ولا روابط مشبوهة.
- **احترم خصوصية غيرك:** متنشرش بيانات حد الشخصية (تليفون، عنوان، إيميل، صور خاصة) من غير إذنه.

## 3. المحتوى الممنوع
ممنوع تنشر أو تبعت: محتوى جنسي من غير موافقة أو بيستغل الأطفال؛ كلام كراهية؛ تهديدات؛ محتوى بيحرّض على العنف؛ احتيال وروابط ضارة؛ محتوى بيسرق حقوق غيرك؛ بيانات حد الشخصية من غير إذن؛ أي محتوى بيروّج للمخدرات أو حاجات ممنوعة.

## 4. الإبلاغ
- تقدر تبلغ عن أي مستخدم أو منشور أو رسالة من زر الإبلاغ. لو منشور وصل 5 بلاغات، بيتخفي لوحده لحد ما الإدارة تراجعه.
- البلاغات الكيدية أو المتكررة من غير سبب مخالفة في حد ذاتها.
- بنراجع البلاغات بسرية، ومش بنقول للمُبلَّغ عنه مين اللي بلّغ.

## 5. لو خالفت
- حسب المخالفة وتكرارها ممكن نطبق: تحذير، أو تقييد، أو إيقاف مؤقت، أو حظر نهائي — من غير إشعار.
- تقدر تعترض من شاشة الدعم في التطبيق أو بإيميل الدعم (Darklinksupport@gmail.com)، وقرار الإدارة بعد الاعتراض نهائي.

## 6. التغييرات
- ممكن نحدّث الإرشادات دي، وهننشر النسخة الجديدة بتاريخها.
- **النسخة: 1.0 — التاريخ: 1 ديسمبر 2026.**`,
    en: `## 1. Our goal
- DARKLINK is a community for meeting people, chatting, and sharing with respect. These rules keep the place safe for everyone, and they apply to everything you post or send — in public or in private, under your public identity or anonymously. An anonymous identity protects your privacy, but it does not free you from the rules.

## 2. How to treat people
- **Respect others:** treat people the way you want to be treated. Disagreeing is allowed; abuse is not.
- **No harassment or hate:** sexual or verbal harassment, and words full of hate or discrimination (religion, race, gender, or anything else) are not allowed.
- **No violence or threats:** threatening harm or pushing others toward violence is not allowed.
- **No sexual content without consent:** sharing intimate photos or videos without the consent of the people in them is not allowed, and any content that exploits children is fully banned and removed right away.
- **No encouraging self-harm:** if you see someone in danger, encourage them to ask for help and tell us.
- **No fraud or pretending:** do not pretend to be someone else, do not claim to be part of support, and do not trick anyone for money or data.
- **No spam:** do not send bulk messages nobody asked for, and no ads or shady links.
- **Respect other people's privacy:** do not post someone's personal data (phone, address, email, private photos) without their permission.

## 3. Banned content
Do not post or send: sexual content without consent or that exploits children; hateful words; threats; content that pushes toward violence; fraud and harmful links; content that steals other people's rights; someone's personal data without permission; anything that promotes drugs or banned things.

## 4. Reporting
- You can report any user, post, or message from the report button. If a post gets 5 reports, it is hidden on its own until our team reviews it.
- Reports made to harm someone, or repeated reports without a reason, are themselves a violation.
- We review reports in private, and we never tell the reported person who reported them.

## 5. If you break the rules
- Depending on the violation and how often it happens, we may apply: a warning, a limit, a temporary suspension, or a permanent ban — without telling you first.
- You can appeal from the support screen in the app or by support email (Darklinksupport@gmail.com), and the team's decision after the appeal is final.

## 6. Changes
- We may update these guidelines, and we will post the new version with its date.
- **Version: 1.0 — Date: 1 December 2026.**`,
  },
  wallet: {
    ar: `## 1. الجواهر
- الجواهر عملة افتراضية جوه التطبيق بس. بتشتريها أو بتكسبها (من الإحالات والمكافآت وأكواد الهدايا).
- الجواهر ملهاش قيمة فلوس: مش بتتبدل بفلوس، ومش بتتنقل بين الحسابات، ومش بتترد بعد استخدامها.
- الجواهر بتضيع لو حذفت حسابك أو اتوقف، من غير استرداد.

## 2. الشراء والدفع اليدوي
- الشراء حاليًا يدوي: حوّل عن طريق **Vodafone Cash أو Etisalat Cash** للرقم اللي ظاهر في المتجر، وارفع صورة إثبات التحويل، والإدارة هتراجع طلبك وتفعّل الجواهر.
- الأسعار بالجنيه زي ما ظاهرة في المتجر وقت الشراء.
- لو التفعيل اتأخر، كلّم الدعم من شاشة الدعم مع رقم الطلب وصورة الإثبات.
- لو الدفع من متجر التطبيقات بقى متاح، هتمشي شروط المتجر على الشراء من خلاله.

## 3. اشتراك VIP
- بتشتري VIP بالجواهر لمدة محددة، بمزاياه زي ما ظاهرة في المتجر (زي الشارة المميزة).
- مش بيتجدد لوحده؛ تقدر تجدده بالجواهر قبل ما يخلص.
- لما VIP يخلص أو حسابك يتوقف، المزايا بتضيع من غير استرداد.

## 4. الهدايا
- إرسال الهدايا بيكلف جواهر حسب سعر كل هدية. والهدايا اللي بتستلمها بتظهر في ملفك (إلا لو حسابك مجهول أو خفيتها).
- الهدايا ملهاش قيمة فلوس ومش بتتبدل بفلوس ومش بتترد بعد إرسالها.

## 5. الإحالات وأكواد الهدايا
- لما صاحبك يسجل بكود دعوتك، انت بتاخد **50 جوهرة** وهو بياخد **25 جوهرة**، بحد أقصى **10 مكافآت في اليوم**.
- أكواد الهدايا صالحة لحد تاريخ انتهائها، واستخدام واحد لكل حساب إلا لو مكتوب غير كده.
- اللعب في الإحالات أو الأكواد (زي الحسابات الوهمية) بيلغي المكافآت وبيوقف الحساب.

## 6. الاحتيال والاسترداد
- إثباتات التحويل المزيفة، أو استغلال ثغرات، أو بيع الجواهر برّه التطبيق — كل ده بيوقف حسابك وبيصادر رصيدك من غير استرداد.
- مفيش استرداد للجواهر أو VIP بعد التفعيل، إلا لو قررنا غير كده. ولو دفعت وموصلكش حاجة، كلّم الدعم بإثبات الدفع وهنراجع طلبك.
- **النسخة: 1.0 — التاريخ: 1 ديسمبر 2026.**`,
    en: `## 1. Gems
- Gems are a virtual currency inside the app only. You buy them or earn them (from referrals, rewards, and gift codes).
- Gems have no money value: they cannot be turned into money, cannot move between accounts, and cannot be refunded after you use them.
- Gems are lost if you delete your account or it gets suspended, without refund.

## 2. Buying and manual payment
- Buying is manual right now: transfer with **Vodafone Cash or Etisalat Cash** to the number shown in the store, upload a transfer-proof image, and our team reviews your order and activates the gems.
- Prices are in Egyptian pounds (EGP) as shown in the store at the time of purchase.
- If activation is late, contact support from the support screen with your order number and proof image.
- When app-store payment becomes available, the store's rules will apply to purchases made through it.

## 3. VIP subscription
- You buy VIP with gems for a set time, with the benefits shown in the store (like the special badge).
- It does not renew on its own; you can renew it with gems before it ends.
- When VIP ends or your account is suspended, the benefits are lost without refund.

## 4. Gifts
- Sending gifts costs gems, based on each gift's price. Gifts you receive show on your profile (unless your account is anonymous or you hid them).
- Gifts have no money value, cannot be turned into money, and cannot be refunded after you send them.

## 5. Referrals and gift codes
- When a friend signs up with your invite code, you get **50 gems** and they get **25 gems**, up to **10 rewards per day**.
- Gift codes work until their expiry date, one use per account unless stated otherwise.
- Playing with referrals or codes (like fake accounts) cancels the rewards and suspends the account.

## 6. Fraud and refunds
- Fake transfer proofs, using bugs, or selling gems outside the app — all of that suspends your account and takes your balance, without refund.
- No refund for gems or VIP after activation, unless we decide otherwise. If you paid and got nothing, contact support with your payment proof and we will review your order.
- **Version: 1.0 — Date: 1 December 2026.**`,
  },
  ai: {
    ar: `## 1. إيه هو DARKLINK AI؟
- مساعد ذكاء اصطناعي جوه التطبيق بيجاوب على أسئلتك وبيساعدك تفهم مزايا التطبيق وتستخدمها، بالعربي أو بالإنجليزي.

## 2. رسايلك مع المساعد بيحصل فيها إيه؟
- رسايلك بتتبعت لخدمة ذكاء اصطناعي برّه التطبيق (Google Gemini وGroq) عشان تولّد الرد، ومحدش من المستخدمين التانيين بيشوفها.
- محادثاتك مع المساعد بتتحفظ في حسابك عشان ترجعلها من سجل المحادثات.
- مش بنبيع محادثاتك ولا بنشاركها في إعلانات.
- المحادثات المُبلَّغ عنها أو المخالفة لقواعد المجتمع ممكن نراجعها عشان الأمان بس.

## 3. الحد اليومي
- لكل مستخدم حد يومي من رسايل المساعد، ظاهر في شاشة المساعد، وبيتجدد كل يوم. لما توصل للحد، بتستنى لليوم اللي بعده.
- ممكن نغيّر الحد من لوحة الإدارة لو احتجنا.

## 4. المساعد ممكن يغلط
- المساعد ممكن يغلط أو يقول معلومات مش دقيقة أو قديمة. متعتمدش عليه في قرارات طبية أو مالية مهمة، وتأكد من المعلومات المهمة من مصادر موثوقة.
- ردود المساعد مش بتعبر عن رأينا.

## 5. متشاركش إيه مع المساعد؟
- متشاركش كلمات مرور أو بيانات بنكية أو بياناتك الحساسة، ولا بيانات حد تاني من غير إذنه.
- متستخدمش المساعد في حاجات ممنوعة، أو للإساءة والتحرش، أو بريد عشوائي، أو انتحال شخصية حد.
- مخالفة ده ممكن تقيّد وصولك للمساعد أو توقف حسابك.

## 6. حذف محادثاتك مع المساعد
- محادثاتك مع المساعد بتتمسح نهائيًا لما تحذف حسابك.
- **النسخة: 1.0 — التاريخ: 1 ديسمبر 2026.**`,
    en: `## 1. What is DARKLINK AI?
- An AI assistant inside the app that answers your questions and helps you understand and use the app's features, in Arabic or English.

## 2. What happens to your messages with the assistant?
- Your messages are sent to an AI service outside the app (Google Gemini and Groq) to make the reply, and no other user sees them.
- Your chats with the assistant are saved in your account so you can go back to them from the chat history.
- We do not sell your chats and we do not share them for ads.
- Chats that are reported or break the community rules may be reviewed for safety only.

## 3. Daily limit
- Every user has a daily limit of assistant messages, shown on the assistant screen, and it resets every day. When you reach the limit, you wait until the next day.
- We may change the limit from the admin panel if we need to.

## 4. The assistant can make mistakes
- The assistant can make mistakes or give wrong or old information. Do not rely on it for important medical or money decisions, and check important information from trusted sources.
- The assistant's replies do not speak for us.

## 5. What should you not share with the assistant?
- Do not share passwords, bank details, or your sensitive data, and do not share someone else's data without their permission.
- Do not use the assistant for banned things, for abuse or harassment, for spam, or for pretending to be someone.
- Breaking this may limit your access to the assistant or suspend your account.

## 6. Deleting your chats with the assistant
- Your chats with the assistant are deleted for good when you delete your account.
- **Version: 1.0 — Date: 1 December 2026.**`,
  },
  deletion: {
    ar: `## 1. إزاي تحذف حسابك؟
- من **الإعدادات ← حذف الحساب**، وبعدين أكّد الحذف. لازم تكون مسجل دخولك.
- لو حسابك موقوف ومش قادر تدخل، ابعتلنا على Darklinksupport@gmail.com عشان تطلب الحذف.

## 2. إيه اللي بيتمسح؟
لما تأكد الحذف، بيتمسح نهائيًا من حسابك: ملفك (الاسم والصورة والنبذة)، رسايلك (نص وصوت وصور)، منشوراتك وتعليقاتك، قصصك، تفاعلاتك ومتابعاتك، محفظتك وجواهرك واشتراك VIP، محادثاتك مع مساعد الذكاء الاصطناعي، وتذاكر الدعم بتاعتك.

## 3. إيه اللي ممكن يفضل؟
- ممكن نحتفظ بسجلات إدارية من غير اسمك (زي سجل إجراءات الإدارة) وطلبات الدفع، للمدة اللي نحتاجها عشان الأمان، من غير أي بيانات تعرّف بيك.
- مش بنحتفظ بنسخة من محتواك بعد الحذف.

## 4. الحذف نهائي
- الحذف نهائي ومش ممكن التراجع عنه أو استرجاع الحساب. لو عايز ترجع بعد كده، هتحتاج تعمل حساب جديد.
- مفيش خيار إيقاف مؤقت حاليًا — الحذف النهائي هو الخيار الوحيد.

## 5. قبل ما تحذف
- استخدم جواهرك الأول — مش هتترد بعد الحذف.
- لو عايز نسخة من بياناتك، اطلبها من الدعم (Darklinksupport@gmail.com) قبل الحذف، وهنرد خلال 6 أيام عمل.
- **النسخة: 1.0 — التاريخ: 1 ديسمبر 2026.**`,
    en: `## 1. How do you delete your account?
- From **Settings → Delete Account**, then confirm the deletion. You must be signed in.
- If your account is suspended and you cannot sign in, email Darklinksupport@gmail.com to ask for deletion.

## 2. What is deleted?
When you confirm the deletion, the following are deleted for good from your account: your profile (name, photo, and bio); your messages (text, voice, and media); your posts and comments; your stories; your reactions and follows; your wallet, gems, and VIP subscription; your chats with the AI assistant; and your support tickets.

## 3. What may stay?
- We may keep admin records without your name (like the admin action log) and payment orders, for as long as we need them for safety, without any data that identifies you.
- We do not keep a copy of your content after deletion.

## 4. Deletion is final
- Deletion is final and cannot be undone, and the account cannot be brought back. If you want to come back later, you will need to make a new account.
- There is no pause option right now — final deletion is the only option.

## 5. Before you delete
- Use your gems first — they will not be refunded after deletion.
- If you want a copy of your data, ask support (Darklinksupport@gmail.com) before deleting, and we will reply within 6 working days.
- **Version: 1.0 — Date: 1 December 2026.**`,
  },
};
