#!/usr/bin/env python3
"""Offline unit tests for the DARKLINK channel bot (no network needed).

Covers: APK-missing vs APK-present logic, waiting-list state (with
dedup), admin checks, keyboard structure, FAQ completeness.
Run:  python3 test_bot.py
"""
import importlib.util
import json
import os
import sys
import tempfile

BASE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, BASE)


def load_module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


bot = load_module("darklink_bot", os.path.join(BASE, "darklink_bot.py"))

passed = 0


def check(name, cond):
    global passed
    assert cond, f"FAIL: {name}"
    passed += 1
    print(f"  ok: {name}")


def test_apk_status():
    print("== APK status ==")
    with tempfile.TemporaryDirectory() as d:
        missing = os.path.join(d, "DARKLINK-1.3.2.apk")
        check("missing APK -> coming", bot.apk_status(missing) == ("coming", None))
        with open(missing, "wb") as f:
            f.write(b"fake apk bytes")
        check("present APK -> ready", bot.apk_status(missing) == ("ready", missing))
        check("empty dir path -> coming",
              bot.apk_status(os.path.join(d, "nope.apk"))[0] == "coming")


def test_state():
    print("== state (waiting list) ==")
    with tempfile.TemporaryDirectory() as d:
        bot.STATE_FILE = os.path.join(d, "bot_state.json")
        state = bot.load_state()
        check("fresh state empty", state == {"waiting": [],
                                             "last_channel_post_id": None,
                                             "offset": None})
        check("first add returns True", bot.add_waiter(state, 111) is True)
        check("duplicate add returns False", bot.add_waiter(state, 111) is False)
        check("second user added", bot.add_waiter(state, 222) is True)
        reloaded = bot.load_state()
        check("state survives reload", reloaded["waiting"] == [111, 222])
        check("no duplicate after reload", len(reloaded["waiting"]) == 2)
        state["last_channel_post_id"] = 42
        bot.save_state(state)
        check("last post id persists",
              bot.load_state()["last_channel_post_id"] == 42)


def test_admin():
    print("== admin checks ==")
    cfg = {"admin_id": "12345"}
    check("admin recognized", bot.is_admin(cfg, 12345) is True)
    check("admin id as string", bot.is_admin(cfg, "12345") is True)
    check("non-admin denied", bot.is_admin(cfg, 999) is False)
    check("empty ADMIN_ID disables admin",
          bot.is_admin({"admin_id": ""}, 12345) is False)


def test_keyboards_and_faq():
    print("== keyboards & FAQ ==")
    cfg = {"channel_id": "@darklink_app"}
    kb = bot.main_kb(cfg)
    flat = [b for row in kb["inline_keyboard"] for b in row]
    check("main keyboard has 3 buttons", len(flat) == 3)
    check("download button callback", flat[0]["callback_data"] == "dl")
    check("faq button callback", flat[1]["callback_data"] == "faq")
    check("channel button is a URL",
          flat[2]["url"] == "https://t.me/darklink_app")
    fkb = bot.faq_kb()
    fflat = [b for row in fkb["inline_keyboard"] for b in row]
    check("faq keyboard has answers + back",
          len(fflat) == len(bot.FAQ_LABELS) + 1)
    for key, _label in bot.FAQ_LABELS:
        check(f"FAQ answer present: {key}",
              key in bot.FAQ and len(bot.FAQ[key]) > 20)
    check("all FAQ callbacks registered",
          all(("faq:" + k) in bot.CALLBACKS for k, _ in bot.FAQ_LABELS))
    check("commands registered",
          bot.COMMANDS == ["/start", "/help", "/post", "/pin", "/notify_apk"])
    check("welcome mentions launch date", "1 ديسمبر" in bot.WELCOME)
    check("not-yet text mentions launch date", "1 ديسمبر" in bot.NOT_YET)


def test_free_text():
    print("== free-text knowledge base ==")
    cases = [
        ("امتى التطبيق هينزل؟", "launch"),
        ("ازاي احمل التطبيق", "download"),
        ("بكام الجواهر؟", "prices"),
        ("ايه اسعار الـ VIP", "vip"),
        ("عندي كود DARKLINK100 استخدمه ازاي", "codes"),
        ("ازاي ادفع بفودافون كاش", "payment"),
        ("عايز ادعي صحابي", "referral"),
        ("ازاي اعمل حساب", "signup"),
        ("التطبيق مجاني ولا بفلوس", "free"),
        ("ايه الهدايا اللي موجودة", "gifts"),
        ("فيه مكافأة يومية؟", "daily"),
        ("حد بيضايقني اعمل ايه", "block"),
        ("سلام", "greeting"),
        ("شكرا", "thanks"),
        ("when will the app launch?", "launch"),
        ("how much are gems?", "prices"),
        ("how do I install it", "install"),
        ("is it free?", "free"),
        ("hello", "greeting"),
    ]
    for text, expected in cases:
        got = bot.find_answer(text)
        check(f"find_answer({text!r}) -> {expected}",
              got is not None and got[0] == expected)
    check("unrelated text -> None",
          bot.find_answer("الجو حلو النهاردة") is None)
    check("english answer for launch",
          bot.find_answer("when will the app launch?")[2].startswith(
              "DARKLINK launches"))
    check("arabic answer for launch",
          "1 ديسمبر" in bot.find_answer("امتى هينزل؟")[1])
    check("question with ؟",
          bot.looks_like_question("امتى هينزل؟") is True)
    check("question starter",
          bot.looks_like_question("بكام الجواهر") is True)
    check("statement is not a question",
          bot.looks_like_question("التطبيق جامد") is False)
    check("english question starter",
          bot.looks_like_question("how much are gems") is True)
    check("hi does not fire on 'this'",
          bot.find_answer("this is great") is None)


def test_callbacks():
    print("== callbacks (button taps) ==")
    calls = []

    def fake_call(method, params=None):
        calls.append((method, params or {}))
        return {"ok": True, "result": {"message_id": 1}}

    orig = bot.tg_api.call
    bot.tg_api.call = fake_call
    try:
        cfg = {"channel_id": "@darklink_app"}
        state = {"waiting": [], "last_channel_post_id": None}

        def cb(data, mid=55):
            return {"id": "cb1", "from": {"id": 111},
                    "message": {"message_id": mid, "chat": {"id": 222}},
                    "data": data}

        bot.handle_callback(cb("faq:privacy"), cfg, state)
        methods = [m for m, _ in calls]
        check("privacy tap answers the query first",
              methods[0] == "answerCallbackQuery")
        check("privacy tap edits the message",
              "editMessageText" in methods)
        edit = [p for m, p in calls if m == "editMessageText"][0]
        check("privacy edit shows the privacy answer",
              edit["text"] == bot.FAQ["privacy"])
        check("privacy edit keeps a back keyboard",
              "reply_markup" in edit)

        calls.clear()
        bot.handle_callback(cb("faq:prices"), cfg, state)
        edit = [p for m, p in calls if m == "editMessageText"][0]
        check("prices tap edits with the prices answer",
              "100 جوهرة" in edit["text"])
        calls.clear()
        bot.handle_callback(cb("back"), cfg, state)
        edit = [p for m, p in calls if m == "editMessageText"][0]
        check("back tap edits to the welcome text",
              edit["text"] == bot.WELCOME)

        # A failing answerCallbackQuery must NOT block the edit.
        def flaky_call(method, params=None):
            calls.append((method, params or {}))
            if method == "answerCallbackQuery":
                return {"ok": False, "description": "query is too old"}
            return {"ok": True, "result": {"message_id": 1}}

        bot.tg_api.call = flaky_call
        calls.clear()
        bot.handle_callback(cb("faq:vip"), cfg, state)
        check("failed query answer still edits the message",
              any(m == "editMessageText" for m, _ in calls))
        check("failed query answer is retried once",
              sum(1 for m, _ in calls
                  if m == "answerCallbackQuery") == 2)
    finally:
        bot.tg_api.call = orig


def test_help_and_commands():
    print("== help text & scoped command menus ==")
    cfg_admin = {"admin_id": "8396727444"}
    cfg_user = {"admin_id": "8396727444"}
    check("user help has no admin commands",
          "/post" not in bot.help_text(cfg_user, 999))
    check("user help has start/help",
          "/start" in bot.help_text(cfg_user, 999))
    check("admin help lists post/pin/notify",
          all(c in bot.help_text(cfg_admin, 8396727444)
              for c in ("/post", "/pin", "/notify_apk")))
    check("no admin id -> nobody sees admin help",
          "/post" not in bot.help_text({"admin_id": ""}, 8396727444))

    calls = []

    def fake_call(method, params=None):
        calls.append((method, params or {}))
        return {"ok": True, "result": True}

    orig = bot.tg_api.call
    bot.tg_api.call = fake_call
    try:
        bot.setup_commands({"admin_id": "8396727444"})
        sets = [(p) for m, p in calls if m == "setMyCommands"]
        check("setup registers two scopes", len(sets) == 2)
        default = sets[0]
        check("default scope has only start/help",
              [c["command"] for c in default["commands"]]
              == ["start", "help"])
        check("default scope has no scope field", "scope" not in default)
        admin = sets[1]
        check("admin scope targets the admin chat",
              admin["scope"] == {"type": "chat",
                                 "chat_id": 8396727444})
        check("admin scope has all five commands",
              [c["command"] for c in admin["commands"]]
              == ["start", "help", "post", "pin", "notify_apk"])
        calls.clear()
        bot.setup_commands({"admin_id": ""})
        sets = [p for m, p in calls if m == "setMyCommands"]
        check("no admin id -> only the default scope", len(sets) == 1)
    finally:
        bot.tg_api.call = orig


def test_no_token_in_source():
    print("== token hygiene ==")
    for fname in ("darklink_bot.py", "tg_api.py"):
        src = open(os.path.join(BASE, fname), encoding="utf-8").read()
        check(f"{fname}: token only read from env",
              src.count("DARKLINK_BOT_TOKEN") >= 1)
        check(f"{fname}: no hardcoded bot token pattern",
              "bot123456" not in src and "AAE" not in src)


if __name__ == "__main__":
    test_apk_status()
    test_state()
    test_admin()
    test_keyboards_and_faq()
    test_free_text()
    test_callbacks()
    test_help_and_commands()
    test_no_token_in_source()
    print(f"\nALL {passed} TESTS PASSED ✅")
