# SESSION_STATE
> 📌 **Глобальные правила всех ИИ:** [F:\AI\GLOBAL_RULES.md](file:///F:/AI/GLOBAL_RULES.md)

- **Фокус:** Оптимизация обновлений «Хорошо в Лесу» на телефоне до 1 клика из AI Control Hub.
- **Готово:** Ускорен OTA-механизм (`Tools/sync-version.cjs`, `public/sw.js`, `src/main.ts`); создан `Tools/flash_phone_wifi.py` (тихая прошивка `adb install -r -g` + `mdns` + `adb_allowed_connection_time=0`); добавлены кнопки в `F:\AI\AI_Control_Hub\config.json` (✅).
- **Дальше:** Нажать в AI Control Hub «Хорошо в Лесу: Обновить (OTA, без APK)», чтобы доставить новый автоапдейтер на телефоны.
- **Важно:** `npm run build` и валидация `config.json` / `flash_phone_wifi.py` прошли успешно.
