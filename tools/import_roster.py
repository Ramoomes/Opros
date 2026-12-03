"""One-shot import using the existing bot, not the owner's personal account."""
import asyncio
import base64
import getpass
import io
import json
from pathlib import Path
from PIL import Image
from telethon import TelegramClient, functions, types
from telethon.sessions import MemorySession

def thumbnail(data):
    if not data:
        return None
    with Image.open(io.BytesIO(data)) as image:
        image = image.convert("RGB")
        image.thumbnail((128, 128))
        for quality in (82, 65, 45):
            buf = io.BytesIO()
            image.save(buf, format="JPEG", quality=quality, optimize=True)
            if buf.tell() <= 9000:
                return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode("ascii")
    return None

async def main():
    api_id = int(input("Telegram API ID: ").strip())
    api_hash = getpass.getpass("Telegram API Hash: ").strip()
    token = getpass.getpass("Opros BotFather token: ").strip()
    chat_id = input("RUABE chat ID (-100...): ").strip()
    if not chat_id.startswith("-100") or not chat_id[4:].isdigit():
        raise ValueError("A supergroup ID starting with -100 is required.")
    client = TelegramClient(MemorySession(), api_id, api_hash, receive_updates=False, flood_sleep_threshold=30)
    await client.start(bot_token=token)
    try:
        me = await client.get_me()
        if not me.bot:
            raise RuntimeError("Only bot authorization is allowed.")
        channel = types.InputChannel(int(chat_id[4:]), 0)
        full = await client(functions.channels.GetChannelsRequest([channel]))
        chat = full.chats[0]
        if not isinstance(chat, types.Channel) or not chat.megagroup:
            raise RuntimeError("The supplied ID is not an accessible supergroup.")
        if chat.access_hash:
            channel = types.InputChannel(chat.id, chat.access_hash)
        seen = {}
        offset = 0
        while True:
            page = await client(functions.channels.GetParticipantsRequest(channel, types.ChannelParticipantsSearch(""), offset, 100, 0))
            total = page.count
            if total > 250:
                raise RuntimeError("Maximum supported roster is 250 members.")
            for user in page.users:
                if isinstance(user, types.User):
                    seen[user.id] = user
            offset += len(page.participants)
            if not page.participants or offset >= total:
                break
        if len(seen) < total:
            raise RuntimeError(f"Telegram returned incomplete roster: {len(seen)}/{total}.")
        users = []
        missing = 0
        humans = [u for u in seen.values() if not u.bot and not u.deleted]
        for i, u in enumerate(humans, 1):
            photo = None
            if u.photo:
                try:
                    photo = thumbnail(await client.download_profile_photo(u, file=bytes, download_big=False))
                except Exception:
                    photo = None
            if not photo:
                missing += 1
            name = " ".join(x for x in (u.first_name, u.last_name) if x) or f"Участник {u.id}"
            users.append({"id": u.id, "name": name, "username": u.username or "", "photo": photo})
            print(f"Processed {i}/{len(humans)}", end="\r", flush=True)
        result = {"schema": 1, "chatId": chat_id, "title": chat.title, "users": users}
        data = json.dumps(result, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        if not users or len(data) > 1_750_000:
            raise RuntimeError("Empty or oversized roster; not saved.")
        Path("opros-roster.json").write_bytes(data)
        print(f"\nSaved {len(users)} members; {missing} without accessible photo. Send opros-roster.json as a document to Opros in your private chat. Delete the local file after import.")
    finally:
        await client.disconnect()

if __name__ == "__main__":
    asyncio.run(main())
