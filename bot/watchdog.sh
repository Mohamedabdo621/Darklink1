#!/bin/bash
# Watchdog for the DARKLINK channel bot: restarts it if it died, and
# verifies it still answers getMe. Safe to run every few minutes; it never
# starts a duplicate (checks first). Run from the bot dir.
#
# Needs CHANNEL_ID in the environment (default @darklink_app below).
# ADMIN_ID optional — leave empty and admin commands stay disabled.
# The token comes from the connected Secure Vault credential
# (custom.telegram-bot-darklink); DARKLINK_BOT_TOKEN in the environment
# overrides it for manual runs.
S="$HOME/workspace/darklink/bot"
cd "$S" || exit 1

# One watchdog at a time: if another run (e.g. an overlapping cron tick
# or a manual run) already holds the lock, exit quietly instead of
# racing it and starting a second bot process.
exec 9>"$S/watchdog.lock"
if ! flock -n 9; then
    exit 0
fi

export CHANNEL_ID="${CHANNEL_ID:-@darklink_app}"
export ADMIN_ID="${ADMIN_ID:-8396727444}"

# 1. process alive?
if ! pgrep -f "python3 darklink_bot.py" >/dev/null 2>&1; then
    # 9>&- : the bot must NOT inherit the watchdog's lock fd, or it would
    # hold the lock forever and later watchdog runs could never getMe-check it.
    nohup python3 darklink_bot.py >> bot.log 2>&1 9>&- &
    echo "$(date '+%F %T') watchdog: restarted darklink_bot" >> watchdog.log
    exit 0
fi

# 2. still answering getMe? Retry first: the egress proxy drops single
# calls, so one failed getMe must not kill a healthy bot.
answering=0
for i in 1 2 3; do
    if python3 tg_api.py getMe >/dev/null 2>&1; then
        answering=1
        break
    fi
    sleep 5
done
if [ "$answering" = 0 ]; then
    pkill -f "python3 darklink_bot.py" 2>/dev/null
    sleep 2
    # 9>&- : same as above — do not let the new bot inherit the lock fd.
    nohup python3 darklink_bot.py >> bot.log 2>&1 9>&- &
    echo "$(date '+%F %T') watchdog: bot not answering getMe (3 tries), restarted" >> watchdog.log
fi
