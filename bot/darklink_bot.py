#!/usr/bin/env python3
"""DARKLINK channel bot — download the APK, answer FAQs, manage the channel.

- /start: welcome + inline keyboard (download / FAQ / channel link).
- Download: sends the APK file when it exists, otherwise offers a
  "notify me" button that saves the user in bot_state.json.
- FAQ: short Arabic answers (install, free?, features, payment, privacy).
- Admin only (ADMIN_ID env): /post <text> to the channel, /pin the last
  bot post, /notify_apk sends the APK to everyone on the waiting list.
- Group welcome: greets new members of any group the bot is in.
  NOTE: in a pure channel Telegram does NOT deliver member-join events to
  bots, so welcoming works in the linked discussion GROUP, not in the
  channel itself.

- Token from env DARKLINK_BOT_TOKEN, or from the connected Secure Vault
  credential (custom.telegram-bot-darklink) via tg_api's surrogate fetch.
  Never in code, files or logs.
- Long polling with timeout 5s (the egress proxy drops longer idle
  polls, and a short cycle means a button tap is answered in seconds
  instead of tens of seconds).
- State lives in bot_state.json next to this file (atomic writes).
"""
import json
import os
import re
import sys
import time

BASE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, BASE)

import tg_api  # noqa: E402

STATE_FILE = os.path.join(BASE, "bot_state.json")

DEFAULT_CHANNEL_URL = "https://t.me/darklink_app"

WELCOME = (
    "أهلاً بيك في DARKLINK 🌌\n\n"
    "اتعرّف على ناس جديدة — بهويتك أو من غيرها 💜\n"
    "شات فوري، هدايا، جواهر، وVIP... كل ده في مكان واحد.\n\n"
    "التطبيق هينزل يوم 1 ديسمبر 🚀"
)

WELCOME_EN = (
    "Welcome to DARKLINK 🌌\n\n"
    "Meet new people — as yourself or anonymously 💜\n"
    "Instant chat, gifts, gems and VIP... all in one place.\n\n"
    "The app launches on 1 December 🚀"
)

NOT_YET = (
    "التطبيق لسه منزلش — الإطلاق الرسمي يوم 1 ديسمبر 🚀\n"
    "دوس على الجرس تحت، وهنبعتلك أول ما ملف الـ APK ينزل 👇\n\n"
    "وفي الوقت ده تقدر تجرّب نسخة الويب شغالة دلوقتي:\n"
    "https://darklink-app-amber.vercel.app/"
)

APK_CAPTION = (
    "ده ملف تطبيق DARKLINK 📥\n"
    "افتحه من موبايلك ودوس «تثبيت» — لو طلب إذن التثبيت من مصادر غير "
    "معروفة، فعّله الأول.\n"
    "استمتع 🌌💜"
)

HELP_TEXT = (
    "أوامر البوت:\n"
    "/start — القايمة الرئيسية\n"
    "/help — الأوامر دي"
)

HELP_TEXT_ADMIN = (
    "\n\nأوامر الأدمن:\n"
    "/post <نص> — نشر بوست في القناة\n"
    "/pin — تثبيت آخر بوست في القناة\n"
    "/notify_apk — إرسال الـ APK لكل اللي طلبوا التنبيه"
)


def help_text(cfg, user_id):
    """Help for everyone; the admin section only for the admin."""
    text = HELP_TEXT
    if is_admin(cfg, user_id):
        text += HELP_TEXT_ADMIN
    return text

FAQ = {
    "install": (
        "عشان تثبّت التطبيق:\n"
        "1) نزّل ملف الـ APK من هنا.\n"
        "2) افتحه من موبايلك — لو طلب إذن «التثبيت من مصادر غير معروفة» "
        "فعّله.\n"
        "3) دوس «تثبيت» وافتح التطبيق.\n"
        "التطبيق مش على متجر جوجل لسه، فالـ APK هو طريقة التحميل الرسمية."
    ),
    "free": (
        "أيوه، التطبيق مجاني 🎉\n"
        "التسجيل والشات ببلاش. الهدايا بتتبعت بالجواهر (أرخص هدية "
        "10 جواهر)، والجواهر نفسها تقدر تكسبها ببلاش من المكافأة "
        "اليومية والمهام — وفيه VIP اختياري للي عايز مزايا زيادة."
    ),
    "features": (
        "في DARKLINK تقدر:\n"
        "💬 تشات فوري مع رسايل صوتية\n"
        "🎁 تبعت هدايا\n"
        "💎 تجمع جواهر وتشتري بيها\n"
        "👑 تشترك VIP\n"
        "👻 تظهر بهوية مجهولة باسم مستعار أو بهويتك العامة\n"
        "📖 ستوري ومهام يومية ومكافآت"
    ),
    "payment": (
        "الدفع يدوي بفودافون كاش أو اتصالات كاش 💵\n"
        "تطلب من جوه التطبيق وتدفع، وبعد التأكيد الجواهر بتنزل حسابك "
        "ومعاها بونص 10% 🎁"
    ),
    "privacy": (
        "خصوصيتك بإيدك 👻\n"
        "تقدر تظهر باسم مستعار من غير ما حد يعرفك، أو بهويتك العامة — "
        "وتقدر تحظر أي حد أو تبلّغ عنه في أي وقت، والحظر بيتطبق في الشات "
        "والاكتشاف والهدايا."
    ),
    "prices": (
        "باقات الجواهر 💎 (الدفع من جوه التطبيق):\n"
        "• 100 جوهرة — 49 جنيه\n"
        "• 500 جوهرة — 199 جنيه\n"
        "• 1000 جوهرة — 349 جنيه\n"
        "• 5000 جوهرة — 1499 جنيه\n"
        "الدفع اليدوي عليه بونص 10% 🎁\n\n"
        "وأسعار الهدايا بتبدأ من 10 جواهر (وردة) لحد 1000 جوهرة "
        "(صندوق الكنز) 👑"
    ),
    "vip": (
        "اشتراك VIP 👑 لمدة 30 يوم:\n"
        "• فضي — 500 جوهرة\n"
        "• ذهبي — 1000 جوهرة\n"
        "الاشتراك من جوه التطبيق بالجواهر، وبيفتح مزايا حصرية."
    ),
    "codes": (
        "أكواد الهدايا 🎁:\n"
        "• DARKLINK100 — 100 جوهرة (أول 100 استخدام)\n"
        "• DARKLINKVIP — اشتراك VIP لمدة 30 يوم (أول 5 استخدامات)\n"
        "الأكواد سارية لحد 31 ديسمبر.\n"
        "عشان تستبدل كود: افتح التطبيق → تبويب المحفظة → استبدال، "
        "واكتب الكود هناك."
    ),
    "referral": (
        "ادعُ صحابك واكسب 🤝\n"
        "• صاحبك يسجّل بكود الدعوة بتاعك → تاخد 50 جوهرة فورًا\n"
        "• وهو ياخد 25 جوهرة ترحيب\n"
        "• بحد أقصى 10 مكافآت في اليوم\n"
        "كود الدعوة بتلاقيه في صفحتك جوه التطبيق، والرابط بيشتغل "
        "من غير ما حد ينزّل حاجة الأول."
    ),
    "signup": (
        "عشان تعمل حساب 📝:\n"
        "1) افتح التطبيق وسجّل بإيميلك وكلمة سر.\n"
        "2) كمّل بياناتك (تاريخ الميلاد — لازم يكون عمرك 16 سنة أو أكتر).\n"
        "3) اختار هويتك: اسم مستعار مجهول 👻 أو هويتك العامة.\n"
        "كل حساب ليه رقم عام من 14 رقم تقدر تشاركه مع صحابك."
    ),
}

EN_FAQ = {
    "install": (
        "To install the app:\n"
        "1) Download the APK from here.\n"
        "2) Open it on your phone — if it asks for “install from "
        "unknown sources”, enable it.\n"
        "3) Tap “Install” and open the app.\n"
        "The app isn't on Google Play yet, so the APK is the official "
        "way to get it."
    ),
    "free": (
        "Yes, the app is free 🎉\n"
        "Signing up and chatting are free. Gifts are sent with gems "
        "(the cheapest gift is 10 gems), and you can earn gems for "
        "free from the daily reward and quests — VIP is optional for "
        "extra perks."
    ),
    "features": (
        "In DARKLINK you can:\n"
        "💬 Instant chat with voice notes\n"
        "🎁 Send gifts\n"
        "💎 Collect gems and spend them\n"
        "👑 Subscribe to VIP\n"
        "👻 Show up anonymous with a nickname or as yourself\n"
        "📖 Stories, daily tasks and rewards"
    ),
    "payment": (
        "Payment is manual with Vodafone Cash or Etisalat Cash 💵\n"
        "Order inside the app and pay — once confirmed, the gems land "
        "in your account with a 10% bonus 🎁"
    ),
    "prices": (
        "Gem packs 💎 (pay inside the app):\n"
        "• 100 gems — 49 EGP\n"
        "• 500 gems — 199 EGP\n"
        "• 1000 gems — 349 EGP\n"
        "• 5000 gems — 1499 EGP\n"
        "Manual payment gets a 10% bonus 🎁\n\n"
        "Gifts start at 10 gems (rose) up to 1000 gems "
        "(treasure chest) 👑"
    ),
    "vip": (
        "VIP 👑 for 30 days:\n"
        "• Silver — 500 gems\n"
        "• Gold — 1000 gems\n"
        "Subscribe inside the app with gems."
    ),
    "codes": (
        "Gift codes 🎁:\n"
        "• DARKLINK100 — 100 gems (first 100 uses)\n"
        "• DARKLINKVIP — 30 days of VIP (first 5 uses)\n"
        "Valid until 31 December.\n"
        "To redeem: open the app → Wallet tab → Redeem, and type the "
        "code there."
    ),
    "referral": (
        "Invite friends and earn 🤝\n"
        "• A friend registers with your invite code → you get 50 gems "
        "instantly\n"
        "• They get 25 welcome gems\n"
        "• Max 10 rewards a day\n"
        "Your invite code is on your profile inside the app."
    ),
    "signup": (
        "To create an account 📝:\n"
        "1) Open the app and sign up with your email and a password.\n"
        "2) Complete your profile (birthdate — you must be 16 or "
        "older).\n"
        "3) Choose your identity: an anonymous nickname 👻 or your "
        "public identity.\n"
        "Every account has a public 14-digit number you can share with "
        "friends."
    ),
    "privacy": (
        "Your privacy is yours 👻\n"
        "Show up with a nickname no one can trace, or with your public "
        "identity — and you can block or report anyone at any time; "
        "blocks apply in chat, Discover and gifts."
    ),
}

FAQ_LABELS = [
    ("install", "📲 التثبيت"),
    ("free", "🆓 هل التطبيق مجاني؟"),
    ("features", "✨ المميزات"),
    ("payment", "💵 الدفع"),
    ("privacy", "🔒 الخصوصية"),
    ("prices", "💎 الأسعار والجواهر"),
    ("vip", "👑 VIP"),
    ("codes", "🎁 الأكواد"),
    ("referral", "🤝 دعوة الأصدقاء"),
    ("signup", "📝 التسجيل"),
]

WEB_URL = "https://darklink-app-amber.vercel.app/"
CHANNEL_URL = "https://t.me/darklink_app"
INSTA_URL = "https://www.instagram.com/darklink.app"
BOT_USERNAME = "darklink_app_bot"

# ---------------------------------------------------------------- knowledge
# Free-text brain: every topic people ask about, with the keywords that
# trigger it (Arabic + English, already in normalized form — see _norm).
# Entries with "faq_key" reuse the FAQ answer above; the rest carry their
# own Arabic + English answers.

KNOWLEDGE = [
    {"key": "launch",
     "keywords": ["امتي", "متي", "ينزل", "موعد", "اطلاق", "هينزل",
                  "launch", "release", "when"],
     "ar": ("التطبيق هينزل يوم 1 ديسمبر 2026 🚀\n"
            "وفي الوقت ده تقدر تجرّب نسخة الويب شغالة دلوقتي:\n"
            + WEB_URL +
            "\nولو عايز نبّهك أول ما الـ APK ينزل، دوس على 📥 تحميل "
            "التطبيق وبعدين 🔔 نبّهني لما ينزل."),
     "en": ("DARKLINK launches on 1 December 2026 🚀\n"
            "You can try the web version right now:\n"
            + WEB_URL +
            "\nTap 📥 Download, then 🔔 Notify me, and I'll message you "
            "as soon as the APK is out.")},
    {"key": "download",
     "keywords": ["تحميل", "حمل", "تنزيل", "apk", "download", "ويب",
                  "متصفح", "رابط", "لينك", "website", "link", "web",
                  "اونلاين"],
     "ar": ("تقدر تحمّل التطبيق كده:\n"
            "📱 الـ APK هينزل يوم 1 ديسمبر — دوس 📥 تحميل التطبيق من "
            "القايمة، ولو لسه منزلش دوس 🔔 نبّهني لما ينزل وهنبعتلك.\n"
            "🌐 ونسخة الويب شغالة دلوقتي من غير تحميل:\n"
            + WEB_URL),
     "en": ("You can get DARKLINK here:\n"
            "📱 The APK launches 1 December — tap 📥 Download in the "
            "menu, or 🔔 Notify me and I'll message you when it's out.\n"
            "🌐 The web version works right now, no download needed:\n"
            + WEB_URL)},
    {"key": "install", "faq_key": "install",
     "keywords": ["تثبيت", "ثبت", "تثبت", "اثبت", "install", "setup"]},
    {"key": "vip", "faq_key": "vip",
     "keywords": ["vip", "اشتراك", "ذهبي", "فضي"]},
    {"key": "prices", "faq_key": "prices",
     "keywords": ["بكام", "سعر", "اسعار", "جواهر", "باقه", "شراء",
                  "اشتري", "price", "prices", "gems", "buy"]},
    {"key": "codes", "faq_key": "codes",
     "keywords": ["كود", "اكواد", "خصم", "كوبون", "code", "promo",
                  "coupon"]},
    {"key": "payment", "faq_key": "payment",
     "keywords": ["دفع", "فودافون", "اتصالات", "كاش", "ادفع", "محفظه",
                  "vodafone", "etisalat", "payment", "pay", "cash"]},
    {"key": "gifts",
     "keywords": ["هديه", "هدايا", "ورده", "تاج", "دب", "نجمه",
                  "gift", "gifts", "rose", "crown"],
     "ar": ("الهدايا 🎁 (بالجواهر):\n"
            "• وردة 10 • قلب 25 • دب 50 • نجمة 75 • جوهرة سحرية 100\n"
            "• بلورة 150 • فانوس 150 • ألعاب نارية 200 • ماسة 250\n"
            "• تاج 500 • صندوق الكنز 1000\n"
            "كل هدية ليها أنيميشن خاصة بتشتغل لما تتبعت 💜"),
     "en": ("Gifts 🎁 (in gems):\n"
            "• Rose 10 • Heart 25 • Teddy 50 • Star 75 • Magic gem 100\n"
            "• Crystal 150 • Lantern 150 • Fireworks 200 • Diamond 250\n"
            "• Crown 500 • Treasure chest 1000\n"
            "Every gift has its own animation when sent 💜")},
    {"key": "referral", "faq_key": "referral",
     "keywords": ["ادعو", "ادعي", "دعي", "دعو", "صحاب", "احاله",
                  "رابط الدعوه", "invite", "referral", "friend"]},
    {"key": "signup", "faq_key": "signup",
     "keywords": ["تسجيل", "حساب", "ايميل", "انشاء", "سجل",
                  "register", "signup", "account", "email", "login",
                  "sign"]},
    {"key": "age",
     "keywords": ["سن", "عمر", "قاصر", "age", "old"],
     "ar": ("التطبيق للي عمرهم 16 سنة أو أكتر — تاريخ الميلاد بيتسأل عنه "
            "أول ما تسجّل، ولو أقل من 16 مش هتقدر تكمّل التسجيل."),
     "en": ("DARKLINK is for ages 16 and up — your birthdate is asked "
            "when you register, and under-16 accounts can't finish "
            "signing up.")},
    {"key": "privacy", "faq_key": "privacy",
     "keywords": ["مجهول", "خصوصيه", "مستعار", "anonymous", "privacy",
                  "private"]},
    {"key": "community",
     "keywords": ["مجتمع", "بوست", "منشور", "استطلاع", "تايم لاين",
                  "تايملاين", "community", "post", "poll", "timeline",
                  "feed"],
     "ar": ("المجتمع 🌌:\n"
            "• بوستات (نص + صورة أو فيديو أو فويس) لحد 10 في اليوم\n"
            "• استطلاعات تصويت — صوّت وغيّر صوتك\n"
            "• إعادة نشر، حفظ، منشن @ وهاشتاج #\n"
            "• تثبيت بوست في صفحتك\n"
            "• تبويبات: الكل / أصدقائي / الرائج / محفوظ\n"
            "• شريط «الأكثر تفاعلًا اليوم»\n"
            "كل ده جوه التطبيق في تبويب المجتمع."),
     "en": ("Community 🌌:\n"
            "• Posts (text + photo, video or voice), up to 10 a day\n"
            "• Polls — vote and change your vote\n"
            "• Repost, save, @mentions and #hashtags\n"
            "• Pin a post on your profile\n"
            "• Tabs: All / Friends / Trending / Saved\n"
            "• A “most-liked today” strip\n"
            "All inside the app, in the Community tab.")},
    {"key": "daily",
     "keywords": ["مكافاه", "يوميه", "مهام", "مهمه", "daily", "reward",
                  "tasks"],
     "ar": ("المكافأة اليومية 🎁:\n"
            "• ادخل كل يوم واستلم مكافأتك من الصفحة الرئيسية\n"
            "• مهام يومية: ابعت 10 رسايل → 5 جواهر، ابعت هدية → "
            "8 جواهر\n"
            "• وفيه مهام أسبوعية كمان — كل ده بيزوّد مستواك (XP) 🏆"),
     "en": ("Daily reward 🎁:\n"
            "• Come back every day and claim your reward from Home\n"
            "• Daily tasks: send 10 messages → 5 gems, send a gift → "
            "8 gems\n"
            "• Weekly tasks too — all of it raises your level (XP) 🏆")},
    {"key": "features", "faq_key": "features",
     "keywords": ["مميزات", "ايه فيه", "مميز", "features", "what"]},
    {"key": "free", "faq_key": "free",
     "keywords": ["مجاني", "ببلاش", "فلوس", "مجانا", "free"]},
    {"key": "block",
     "keywords": ["حظر", "بلاغ", "ابلاغ", "ازعاج", "بلوك", "ضايق",
                  "block", "report", "abuse", "harass"],
     "ar": ("لو حد ضايقك:\n"
            "• من الشات أو البروفايل دوس على القايمة (⋮) واختار «حظر» — "
            "مش هيقدر يكلمك ولا يشوفك في الاكتشاف ولا يبعتلك هدايا\n"
            "• ولو بوست مخالف، بلّغ عنه من قايمة البوست — 5 بلاغات "
            "والبوست بيتخفى تلقائيًا\n"
            "• ولو محتاج مساعدة من الإدارة، اكتب هنا أو على إنستجرام "
            "@darklink.app"),
     "en": ("If someone bothers you:\n"
            "• From their chat or profile, open the menu (⋮) and tap "
            "“Block” — they can't message you, find you in Discover, "
            "or send you gifts\n"
            "• To report a bad post, use the post menu — 5 reports hide "
            "it automatically\n"
            "• For help from the team, write here or on Instagram "
            "@darklink.app")},
    {"key": "support",
     "keywords": ["دعم", "مساعده", "مشكله", "عطل", "مش شغال",
                  "support", "help", "problem", "issue", "bug",
                  "error"],
     "ar": ("لو عندك مشكلة في التطبيق:\n"
            "1) اكتبلي هنا إيه اللي حصل بالظبط وهنساعدك\n"
            "2) أو ابعت على إنستجرام @darklink.app\n"
            "3) أو في القناة " + CHANNEL_URL +
            "\nولو المشكلة في التحميل أو التثبيت، دوس ❓ أسئلة شائعة "
            "من القايمة."),
     "en": ("If something's wrong with the app:\n"
            "1) Tell me here exactly what happened and we'll help\n"
            "2) Or message Instagram @darklink.app\n"
            "3) Or the channel " + CHANNEL_URL +
            "\nFor download/install problems, tap ❓ FAQ in the menu.")},
    {"key": "links",
     "keywords": ["انستجرام", "قناه", "تليجرام", "instagram",
                  "channel", "telegram", "تواصل", "social"],
     "ar": ("تابعنا هنا 👇\n"
            "• القناة: " + CHANNEL_URL +
            "\n• إنستجرام: " + INSTA_URL +
            "\n• نسخة الويب: " + WEB_URL),
     "en": ("Follow us 👇\n"
            "• Channel: " + CHANNEL_URL +
            "\n• Instagram: " + INSTA_URL +
            "\n• Web version: " + WEB_URL)},
    {"key": "greeting",
     "keywords": ["سلام", "مرحبا", "هاي", "اهلا", "صباح", "مساء",
                  "hello", "hi", "hey"],
     "ar": WELCOME, "en": WELCOME_EN},
    {"key": "thanks",
     "keywords": ["شكرا", "thanks", "thank", "thx"],
     "ar": "العفو 💜 أي سؤال تاني أنا موجود 🌌",
     "en": "You're welcome 💜 Ask me anything else 🌌"},
]

QUESTION_STARTERS = ["امتي", "متي", "ازاي", "ايه", "ليه", "فين", "مين",
                     "هل", "بكام", "كم", "كيف",
                     "what", "when", "where", "why", "how", "who",
                     "is", "are", "can", "do", "does"]

_ARABIC_DIACRITICS = "ًٌٍَُِّْـ"


def _norm(s):
    """Lowercase + normalize Arabic letter variants + strip diacritics."""
    s = s.lower()
    for a, b in (("أ", "ا"), ("إ", "ا"), ("آ", "ا"), ("ة", "ه"),
                 ("ى", "ي"), ("ؤ", "و"), ("ئ", "ي")):
        s = s.replace(a, b)
    s = "".join(c for c in s if c not in _ARABIC_DIACRITICS)
    return s


def is_arabic(text):
    return any("\u0600" <= c <= "\u06FF" for c in text)


def _kw_matches(kw, tokens, text):
    """A keyword matches if it appears as a word. ASCII keywords need a
    whole-word match so 'link' doesn't fire on 'darklink100' and 'hi'
    doesn't fire on 'this'. Arabic keywords may sit inside a word
    (prefixes like و/ال/هـ), so substring-in-token is right for them."""
    if " " in kw:
        return kw in text
    if kw.isascii():
        return kw in tokens
    return any(kw in tok for tok in tokens)


def find_answer(text):
    """Best-matching knowledge topic for free text, or None.
    Returns (key, ar_text, en_text)."""
    norm = _norm(text)
    tokens = set(re.split(r"[^\w\u0600-\u06FF]+", norm)) - {""}
    best = None
    best_score = 0
    for topic in KNOWLEDGE:
        score = sum(1 for kw in topic["keywords"]
                    if _kw_matches(kw, tokens, norm))
        if score > best_score:
            best = topic
            best_score = score
    if best is None:
        return None
    if "faq_key" in best:
        ar = FAQ[best["faq_key"]]
        en = EN_FAQ.get(best["faq_key"], ar)
    else:
        ar = best["ar"]
        en = best.get("en", ar)
    return best["key"], ar, en


def looks_like_question(text):
    """Heuristic for group chats: answer only real questions (or mentions)."""
    if "?" in text or "؟" in text:
        return True
    norm = _norm(text).strip()
    first = norm.split()[0] if norm.split() else ""
    return first in QUESTION_STARTERS


COMMANDS = ["/start", "/help", "/post", "/pin", "/notify_apk"]
CALLBACKS = ["dl", "notify", "faq"] + ["faq:" + k for k, _ in FAQ_LABELS]

# Commands in Telegram's Menu button. Everyone sees start/help; the
# admin (Alex) additionally sees the admin commands, scoped to his own
# chat with the bot so no other user ever sees them.
USER_COMMANDS = [
    {"command": "start", "description": "القايمة الرئيسية"},
    {"command": "help", "description": "الأوامر"},
]
ADMIN_COMMANDS = USER_COMMANDS + [
    {"command": "post", "description": "انشر رسالة في القناة"},
    {"command": "pin", "description": "ثبّت آخر منشور"},
    {"command": "notify_apk", "description": "نبّه قايمة الانتظار بالـ APK"},
]


def setup_commands(cfg):
    """Best-effort: (re)register the scoped command menus on startup.
    A failure here must never stop the bot — the old menu just stays."""
    try:
        res = tg_api.call("setMyCommands", {"commands": USER_COMMANDS})
        print(f"[commands] default scope ok={res.get('ok')}", flush=True)
        if cfg["admin_id"]:
            res = tg_api.call("setMyCommands", {
                "scope": {"type": "chat",
                          "chat_id": int(cfg["admin_id"])},
                "commands": ADMIN_COMMANDS})
            print(f"[commands] admin scope ok={res.get('ok')}",
                  flush=True)
    except Exception as e:
        print(f"[commands] setup failed: {e!r}", flush=True)


# ---------------------------------------------------------------- config

def _token_available():
    try:
        return bool(tg_api._token())
    except Exception:
        return False


def load_config():
    apk_default = os.path.expanduser(
        "~/workspace/darklink/DARKLINK-1.0.0.apk")
    return {
        "token_set": _token_available(),
        "admin_id": os.environ.get("ADMIN_ID", "").strip(),
        "channel_id": os.environ.get("CHANNEL_ID", "").strip(),
        "apk_path": os.path.expanduser(
            os.environ.get("APK_PATH", apk_default)),
    }


def channel_url(cfg):
    cid = cfg["channel_id"]
    if cid.startswith("@"):
        return "https://t.me/" + cid[1:]
    return DEFAULT_CHANNEL_URL


# ---------------------------------------------------------------- state

def load_state():
    if os.path.exists(STATE_FILE):
        with open(STATE_FILE, encoding="utf-8") as f:
            data = json.load(f)
        data.setdefault("waiting", [])
        data.setdefault("last_channel_post_id", None)
        data.setdefault("offset", None)
        return data
    return {"waiting": [], "last_channel_post_id": None, "offset": None}


def save_state(state):
    tmp = STATE_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(state, f, ensure_ascii=False)
    os.replace(tmp, STATE_FILE)


def add_waiter(state, user_id):
    waiting = state.setdefault("waiting", [])
    uid = int(user_id)
    if uid not in waiting:
        waiting.append(uid)
        save_state(state)
        return True
    return False


# ---------------------------------------------------------------- helpers

def is_admin(cfg, user_id):
    return bool(cfg["admin_id"]) and str(user_id) == cfg["admin_id"]


def apk_status(apk_path):
    """('ready', path) if the APK file exists, else ('coming', None)."""
    if os.path.isfile(apk_path):
        return "ready", apk_path
    return "coming", None


def send_message(chat_id, text, reply_markup=None):
    params = {"chat_id": chat_id, "text": text}
    if reply_markup is not None:
        params["reply_markup"] = reply_markup
    return tg_api.call("sendMessage", params)


def edit_message(chat_id, message_id, text, reply_markup=None):
    params = {"chat_id": chat_id, "message_id": message_id, "text": text}
    if reply_markup is not None:
        params["reply_markup"] = reply_markup
    res = tg_api.call("editMessageText", params)
    if not res.get("ok"):
        print(f"[edit] failed: {res}", flush=True)
    return res


def main_kb(cfg):
    return {"inline_keyboard": [
        [{"text": "📥 تحميل التطبيق", "callback_data": "dl"},
         {"text": "❓ أسئلة شائعة", "callback_data": "faq"}],
        [{"text": "📢 قناة DARKLINK", "url": channel_url(cfg)}],
    ]}


def notify_kb():
    return {"inline_keyboard": [
        [{"text": "🔔 نبّهني لما ينزل", "callback_data": "notify"}],
    ]}


def faq_kb():
    rows = [[{"text": label, "callback_data": "faq:" + key}]
            for key, label in FAQ_LABELS]
    rows.append([{"text": "⬅️ رجوع", "callback_data": "back"}])
    return {"inline_keyboard": rows}


def back_kb():
    return {"inline_keyboard": [
        [{"text": "⬅️ رجوع للأسئلة", "callback_data": "faq"}],
        [{"text": "🏠 القايمة الرئيسية", "callback_data": "back"}],
    ]}


# ---------------------------------------------------------------- actions

def do_download(chat_id, cfg):
    status, path = apk_status(cfg["apk_path"])
    if status == "ready":
        res = tg_api.send_document(chat_id, path, caption=APK_CAPTION)
        if not res.get("ok"):
            print(f"[send] document failed: {res}", flush=True)
            send_message(chat_id,
                         "معرفتش أبعت الملف دلوقتي 😔 جرّب تاني بعد شوية.")
    else:
        send_message(chat_id, NOT_YET, reply_markup=notify_kb())


def do_notify(chat_id, user_id, state):
    if add_waiter(state, user_id):
        send_message(chat_id,
                     "تمام ✅ سجّلتك في قايمة الانتظار — أول ما الـ APK "
                     "ينزل يوم 1 ديسمبر هنبعتلك على طول 🚀")
    else:
        send_message(chat_id,
                     "أنت مسجّل أصلاً في قايمة الانتظار ✅ هنبعتلك أول ما "
                     "الـ APK ينزل 🚀")


def do_notify_apk(chat_id, cfg, state):
    status, path = apk_status(cfg["apk_path"])
    if status != "ready":
        send_message(chat_id,
                     "ملف الـ APK لسه مش موجود — استنى لحد ما ينزل.")
        return
    waiting = list(state.get("waiting", []))
    if not waiting:
        send_message(chat_id, "قايمة الانتظار فاضية — مفيش حد مستني.")
        return
    sent = 0
    for uid in waiting:
        res = tg_api.send_document(uid, path, caption=APK_CAPTION)
        if res.get("ok"):
            sent += 1
        else:
            print(f"[notify] failed for {uid}: {res}", flush=True)
    state["waiting"] = []
    save_state(state)
    send_message(chat_id,
                 f"بعت الـ APK لـ {sent} من {len(waiting)} مستخدم ✅ "
                 "وقايمة الانتظار اتفضّت.")


# ---------------------------------------------------------------- updates

def handle_message(msg, cfg, state, bot_id):
    chat = msg["chat"]
    chat_id = chat["id"]
    chat_type = chat.get("type", "private")

    # Group welcome: greet new members (works in groups, not in channels).
    if "new_chat_members" in msg:
        for member in msg["new_chat_members"]:
            if member.get("id") == bot_id:
                continue
            name = member.get("first_name", "صديقنا")
            send_message(
                chat_id,
                f"أهلاً {name} 👋 نورت جروب DARKLINK 🌌\n"
                "اتعرّف على ناس جديدة — بهويتك أو من غيرها 💜\n"
                "شات، هدايا، جواهر وVIP.\n"
                "حمّل التطبيق من هنا 👇",
                reply_markup={"inline_keyboard": [
                    [{"text": "📥 تحميل التطبيق", "callback_data": "dl"}],
                ]},
            )
        return

    if "text" not in msg:
        return
    text = (msg.get("text") or "").strip()
    if not text:
        return
    user_id = msg["from"]["id"]
    cmd = text.split()[0].split("@")[0]

    if cmd == "/start":
        send_message(chat_id, WELCOME, reply_markup=main_kb(cfg))
        return
    if cmd == "/help":
        send_message(chat_id, help_text(cfg, user_id))
        return
    if cmd in ("/post", "/pin", "/notify_apk"):
        if not is_admin(cfg, user_id):
            if not cfg["admin_id"]:
                send_message(chat_id, "أوامر الأدمن مش مفعّلة.")
            else:
                send_message(chat_id, "الأمر ده للأدمن بس 🙂")
            return
        if cmd == "/post":
            body = text[len(text.split()[0]):].strip()
            if not body:
                send_message(chat_id, "استخدم: /post <نص البوست>")
                return
            if not cfg["channel_id"]:
                send_message(chat_id,
                             "CHANNEL_ID مش متظبط — مش عارف أنشر فين.")
                return
            res = tg_api.call("sendMessage",
                              {"chat_id": cfg["channel_id"], "text": body})
            if res.get("ok"):
                state["last_channel_post_id"] = res["result"]["message_id"]
                save_state(state)
                send_message(chat_id, "البوست اتنشر في القناة ✅")
            else:
                print(f"[post] failed: {res}", flush=True)
                send_message(chat_id,
                             "معرفتش أنشر — اتأكد إن البوت أدمن في القناة.")
            return
        if cmd == "/pin":
            post_id = state.get("last_channel_post_id")
            if not post_id or not cfg["channel_id"]:
                send_message(chat_id, "مفيش بوست أخير أثبّته.")
                return
            res = tg_api.call("pinChatMessage",
                              {"chat_id": cfg["channel_id"],
                               "message_id": post_id})
            send_message(chat_id,
                         "اتثبّت ✅" if res.get("ok")
                         else "معرفتش أثبّت — اتأكد إن البوت أدمن.")
            return
        if cmd == "/notify_apk":
            do_notify_apk(chat_id, cfg, state)
            return
        return

    # Free text: answer from the knowledge base. In private chats always;
    # in groups only when the bot is mentioned/replied to, or the message
    # is clearly a question — otherwise stay silent to avoid spam.
    mentioned = BOT_USERNAME in text.lower() or (
        msg.get("reply_to_message")
        and msg["reply_to_message"].get("from", {}).get("id") == bot_id
    )
    if chat_type != "private" and not mentioned \
            and not looks_like_question(text):
        return
    ans = find_answer(text)
    if ans is None:
        if chat_type == "private":
            send_message(
                chat_id,
                "دي الأسئلة الشائعة عن DARKLINK — اختار سؤال 👇",
                reply_markup=faq_kb())
        return
    key, ar_text, en_text = ans
    if key == "greeting":
        # Greet in the language the user wrote in (Arabic default).
        greeting = WELCOME if is_arabic(text) else WELCOME_EN
        send_message(chat_id, greeting, reply_markup=main_kb(cfg))
        return
    reply = en_text if (en_text and not is_arabic(text)) else ar_text
    send_message(chat_id, reply)


def handle_callback(query, cfg, state):
    data = query.get("data", "")
    print(f"[callback] data={data!r} id={query.get('id')}", flush=True)
    chat_id = query["message"]["chat"]["id"]
    message_id = query["message"]["message_id"]
    user_id = query["from"]["id"]
    # Answering the query is what stops the button's loading spinner —
    # it must never block the actual reply, so it is guarded and retried
    # once on a transient failure.
    answered = False
    for _ in range(2):
        try:
            res = tg_api.call(
                "answerCallbackQuery",
                {"callback_query_id": query["id"]})
            answered = bool(res.get("ok"))
            if answered:
                break
        except Exception as e:
            print(f"[callback] answer failed: {e!r}", flush=True)
        time.sleep(1)
    if not answered:
        print(f"[callback] query {query.get('id')} never answered "
              "(button will keep spinning)", flush=True)
    if data == "dl":
        do_download(chat_id, cfg)
    elif data == "notify":
        do_notify(chat_id, user_id, state)
    elif data == "faq":
        edit_message(chat_id, message_id,
                     "أسئلة شائعة عن DARKLINK — اختار سؤال 👇",
                     reply_markup=faq_kb())
    elif data == "back":
        edit_message(chat_id, message_id, WELCOME, reply_markup=main_kb(cfg))
    elif data.startswith("faq:"):
        key = data[4:]
        if key in FAQ:
            edit_message(chat_id, message_id, FAQ[key],
                         reply_markup=back_kb())


def handle_update(update, cfg, state, bot_id):
    if "callback_query" in update:
        handle_callback(update["callback_query"], cfg, state)
    elif "message" in update:
        handle_message(update["message"], cfg, state, bot_id)


def main():
    cfg = load_config()
    print("[bot] commands:", ", ".join(COMMANDS), flush=True)
    print("[bot] callbacks:", ", ".join(CALLBACKS), flush=True)
    if not cfg["token_set"]:
        print("[bot] ERROR: مفيش توكن — حط DARKLINK_BOT_TOKEN في متغير "
              "البيئة، أو اربط توكن البوت في الـ Secure Vault "
              "(custom.telegram-bot-darklink).", flush=True)
        return 2
    me = tg_api.call("getMe")
    if not me.get("ok"):
        print("[bot] ERROR: getMe فشل — التوكن غير صحيح أو مشكلة في "
              f"الاتصال: {me.get('description', me)}", flush=True)
        return 1
    bot_id = me["result"]["id"]
    print(f"[bot] started as @{me['result']['username']}", flush=True)
    setup_commands(cfg)
    state = load_state()
    # Restore the last confirmed getUpdates offset so a restart does not
    # re-deliver (or skip) updates the previous process already saw.
    offset = state.get("offset")
    while True:
        try:
            params = {"timeout": 5}
            if offset is not None:
                params["offset"] = offset
            res = tg_api.call("getUpdates", params)
            if not res.get("ok"):
                print(f"[poll] getUpdates failed: {res}", flush=True)
                time.sleep(2)
                continue
            for update in res.get("result", []):
                offset = update["update_id"] + 1
                kind = ("callback" if "callback_query" in update
                        else "message" if "message" in update else "?")
                print(f"[update] id={update['update_id']} kind={kind}",
                      flush=True)
                try:
                    handle_update(update, cfg, state, bot_id)
                except Exception:
                    import traceback
                    traceback.print_exc()
                    try:
                        if "message" in update:
                            send_message(
                                update["message"]["chat"]["id"],
                                "حصلت مشكلة 😔 جرّب تاني.")
                    except Exception:
                        pass
            # Persist the offset so the next start resumes here.
            if offset is not None and offset != state.get("offset"):
                state["offset"] = offset
                save_state(state)
        except Exception:
            import traceback
            traceback.print_exc()
            time.sleep(2)


if __name__ == "__main__":
    raise SystemExit(main())
