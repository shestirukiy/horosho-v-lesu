#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Тихая беспроводная сборка и прошивка APK «Хорошо в Лесу» на Android в 1 клик.
- Поддерживает автоматический поиск телефона: USB -> уже подключён -> adb mdns -> порт 5555 -> кэш -> скан портов
- Автоматически отключает 7-дневный тайм-аут авторизации ADB (adb_allowed_connection_time=0)
- Устанавливает APK тихо (adb install -r -g): без диалогов «Установить / Разрешить» и без потери данных
- Автоматически запускает обновлённое приложение на экране телефона
"""

import argparse
import os
import re
import shutil
import socket
import subprocess
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

try:
    sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)
except Exception:
    pass

REPO_ROOT = Path(__file__).resolve().parent.parent
WORKSPACE_ROOT = REPO_ROOT.parent.parent
ANDROID_DIR = REPO_ROOT / "android"
BUILT_APK_PATH = ANDROID_DIR / "app" / "build" / "outputs" / "apk" / "debug" / "app-debug.apk"
EXPORT_APK_PATH = WORKSPACE_ROOT / "HoroshoVLesu.apk"
PORT_CACHE_FILE = REPO_ROOT / "Tools" / ".last_adb_port"
GITHUB_LATEST_APK_URL = "https://github.com/shestirukiy/horosho-v-lesu/releases/download/latest/HoroshoVLesu.apk"

PACKAGE_NAME = "com.shestirukiy.horoshovlesu"
MAIN_ACTIVITY = f"{PACKAGE_NAME}/.MainActivity"
DEFAULT_PHONE_IP = "192.168.0.155"

ADB_WINGET = (
    r"C:\Users\Shestirukiy\AppData\Local\Microsoft\WinGet\Packages"
    r"\Google.PlatformTools_Microsoft.Winget.Source_8wekyb3d8bbwe"
    r"\platform-tools\adb.exe"
)
ADB = ADB_WINGET if os.path.exists(ADB_WINGET) else "adb"


def run_cmd(cmd, cwd=None, timeout=180, stream=False):
    if stream:
        res = subprocess.run(cmd, cwd=cwd, shell=False)
        return res.returncode, "", ""
    try:
        res = subprocess.run(
            cmd, cwd=cwd, capture_output=True, text=True, timeout=timeout, encoding="utf-8", errors="replace"
        )
        return res.returncode, res.stdout.strip(), res.stderr.strip()
    except subprocess.TimeoutExpired:
        return -1, "", "Timeout expired"
    except Exception as exc:
        return -1, "", str(exc)


def run_adb(args, target=None, timeout=45):
    cmd = [ADB]
    if target:
        cmd.extend(["-s", target])
    cmd.extend(args)
    return run_cmd(cmd, timeout=timeout)


def is_pingable(ip, timeout_ms=700):
    code, _, _ = run_cmd(["ping", "-n", "1", "-w", str(timeout_ms), ip], timeout=5)
    return code == 0


def test_port(ip, port, timeout=0.2):
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.settimeout(timeout)
            if s.connect_ex((ip, port)) == 0:
                return port
    except Exception:
        pass
    return None


def find_mdns_target(ip):
    """Быстрый поиск активного TLS-порта Android 11+ через adb mdns services."""
    code, out, _ = run_adb(["mdns", "services"], timeout=10)
    if code != 0 or not out:
        return None
    for line in out.splitlines():
        if "_adb-tls-connect._tcp" in line:
            match = re.search(r"(\d+\.\d+\.\d+\.\d+):(\d+)", line)
            if match:
                found_ip, found_port = match.group(1), int(match.group(2))
                if found_ip == ip or not ip:
                    return f"{found_ip}:{found_port}", found_port
    return None


def find_adb_port(ip):
    # 1. Кэшированный порт
    if PORT_CACHE_FILE.exists():
        try:
            cached = int(PORT_CACHE_FILE.read_text(encoding="utf-8").strip())
            if test_port(ip, cached, timeout=0.3):
                return cached
        except Exception:
            pass

    # 2. Постоянный порт 5555
    if test_port(ip, 5555, timeout=0.3):
        return 5555

    # 3. Быстрое сканирование динамического диапазона Android 11+ (30000..50000)
    print(f"[*] Сканирование Wi-Fi портов ADB на {ip} (30000..50000)...")
    ex = ThreadPoolExecutor(max_workers=500)
    try:
        futures = {ex.submit(test_port, ip, p, 0.12): p for p in range(30000, 50001)}
        for f in as_completed(futures):
            p = f.result()
            if p:
                try:
                    PORT_CACHE_FILE.write_text(str(p), encoding="utf-8")
                except Exception:
                    pass
                ex.shutdown(wait=False, cancel_futures=True)
                return p
    finally:
        ex.shutdown(wait=False, cancel_futures=True)
    return None


def get_connected_device(ip):
    _, out, _ = run_adb(["devices", "-l"], timeout=10)
    devices = []
    for line in out.splitlines()[1:]:
        parts = line.strip().split()
        if len(parts) >= 2 and parts[1] == "device":
            devices.append((parts[0], line))

    if not devices:
        return None

    for serial, line in devices:
        if ip in serial:
            return serial
    for serial, line in devices:
        low = line.lower()
        if "m31" in low or "samsung" in low or "ugweiv" in low:
            return serial
    for serial, line in devices:
        if "tls-connect" in serial:
            return serial
    return devices[0][0]


def ensure_connected(ip):
    target = get_connected_device(ip)
    if target:
        print(f"[+] Телефон уже подключён: {target}")
        return target

    # Попытка через mDNS (0.2 сек, без сканирования)
    mdns = find_mdns_target(ip)
    if mdns:
        mdns_target, mdns_port = mdns
        print(f"[+] Найден через mDNS: {mdns_target}. Подключение...")
        try:
            PORT_CACHE_FILE.write_text(str(mdns_port), encoding="utf-8")
        except Exception:
            pass
        run_adb(["connect", mdns_target], timeout=15)
        target = get_connected_device(ip)
        if target:
            return target

    print(f"[*] Проверка телефона в Wi-Fi ({ip})...")
    if not is_pingable(ip):
        print(f"[!] Ping к {ip} не прошёл (часто блокируется VPN/энергосбережением) — проверяю TCP-порты напрямую...")

    port = find_adb_port(ip)
    if not port:
        print(f"[-] На {ip} не найден открытый порт ADB.")
        print("    -> Опусти шторку на телефоне -> включи плитку «Беспроводная отладка» (код сопряжения НЕ нужен) и нажми кнопку снова.")
        print("    -> Если включён VPN на телефоне — на секунду поставь его на паузу.")
        return None

    candidate = f"{ip}:{port}"
    print(f"[+] Найден порт {port}. Подключение к {candidate}...")
    _, out, err = run_adb(["connect", candidate], timeout=15)
    print(f"    ADB: {(out + ' ' + err).strip()}")

    target = get_connected_device(ip)
    if not target:
        print("[-] Устройство в статусе unauthorized/offline.")
        print("    -> Если на телефоне появилось окно — поставь галочку «Всегда разрешать» и нажми «Разрешить».")
        return None
    return target


def has_local_android_sdk():
    if os.environ.get("ANDROID_HOME") and os.path.isdir(os.environ["ANDROID_HOME"]):
        return True
    if os.environ.get("ANDROID_SDK_ROOT") and os.path.isdir(os.environ["ANDROID_SDK_ROOT"]):
        return True
    local_props = ANDROID_DIR / "local.properties"
    if local_props.exists():
        content = local_props.read_text(encoding="utf-8", errors="ignore")
        if "sdk.dir=" in content:
            return True
    return False


def download_latest_github_apk():
    print("\n[1/2] Локальный Android SDK не установлен — скачиваю свежий APK из GitHub Releases...")
    print(f"      URL: {GITHUB_LATEST_APK_URL}")
    tmp_path = EXPORT_APK_PATH.with_suffix(".apk.tmp")
    try:
        req = urllib.request.Request(
            GITHUB_LATEST_APK_URL,
            headers={"User-Agent": "HoroshoVLesu-Flasher/1.0"},
        )
        with urllib.request.urlopen(req, timeout=45) as resp, open(tmp_path, "wb") as out_f:
            shutil.copyfileobj(resp, out_f)
        if tmp_path.stat().st_size < 100_000:
            raise RuntimeError("Скачанный файл слишком мал (возможно, ошибка сети/релиза).")
        shutil.move(str(tmp_path), str(EXPORT_APK_PATH))
        size_mb = EXPORT_APK_PATH.stat().st_size / (1024 * 1024)
        print(f"[+] Свежий APK скачан: {EXPORT_APK_PATH} ({size_mb:.2f} МБ)")
        return True
    except Exception as exc:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)
        print(f"[!] Не удалось скачать с GitHub: {exc}")
        if EXPORT_APK_PATH.exists():
            print(f"[*] Использую локальный кэш: {EXPORT_APK_PATH}")
            return True
        return False


def build_apk():
    if not has_local_android_sdk():
        return download_latest_github_apk()

    print("\n[1/3] Сборка веб-бандла и синхронизация Capacitor...")
    code, _, _ = run_cmd(["cmd.exe", "/c", "npm.cmd run build && npx.cmd cap copy android"], cwd=str(REPO_ROOT), stream=True)
    if code != 0:
        print("[-] Ошибка сборки веб-части / Capacitor!")
        return False

    print("\n[2/3] Сборка Android APK (assembleDebug)...")
    gradlew = ANDROID_DIR / "gradlew.bat"
    if not gradlew.exists():
        print(f"[-] Не найден {gradlew}")
        return False

    code, _, _ = run_cmd(["cmd.exe", "/c", "gradlew.bat assembleDebug"], cwd=str(ANDROID_DIR), stream=True)
    if code != 0 or not BUILT_APK_PATH.exists():
        print("[-] Ошибка сборки APK в Gradle!")
        return False

    shutil.copy2(BUILT_APK_PATH, EXPORT_APK_PATH)
    size_mb = EXPORT_APK_PATH.stat().st_size / (1024 * 1024)
    print(f"[+] APK собран: {EXPORT_APK_PATH} ({size_mb:.2f} МБ)")
    return True


def resolve_apk():
    if BUILT_APK_PATH.exists() and EXPORT_APK_PATH.exists():
        return BUILT_APK_PATH if BUILT_APK_PATH.stat().st_mtime >= EXPORT_APK_PATH.stat().st_mtime else EXPORT_APK_PATH
    if BUILT_APK_PATH.exists():
        return BUILT_APK_PATH
    if EXPORT_APK_PATH.exists():
        return EXPORT_APK_PATH
    return None


def main():
    parser = argparse.ArgumentParser(description="Беспроводная прошивка APK Хорошо в Лесу")
    parser.add_argument("--ip", default=DEFAULT_PHONE_IP, help="IP телефона в Wi-Fi")
    parser.add_argument("--build", action="store_true", help="Сначала пересобрать свежий APK")
    args = parser.parse_args()

    print("=" * 60)
    print("  🌲 ХОРОШО В ЛЕСУ — ТИХАЯ ПРОШИВКА APK ПО WI-FI")
    print("=" * 60)

    if args.build:
        if not build_apk():
            sys.exit(1)

    apk_path = resolve_apk()
    if not apk_path:
        print("[-] APK не найден! Запусти с флагом --build.")
        sys.exit(1)

    print(f"\n[*] APK для установки: {apk_path}")
    target = ensure_connected(args.ip)
    if not target:
        sys.exit(1)

    # Если подключено по USB — сразу откроем постоянный порт 5555 для будущей работы без провода
    if ":" not in target and "tls-connect" not in target:
        print("[*] Телефон подключён по USB — активирую постоянный Wi-Fi порт 5555...")
        run_adb(["tcpip", "5555"], target=target, timeout=15)

    # Отключаем 7-дневный авто-сброс авторизации ADB на телефоне
    run_adb(["shell", "settings", "put", "global", "adb_allowed_connection_time", "0"], target=target, timeout=10)

    print(f"[*] Тихая установка на {target} (без потери данных и без запросов прав)...")
    code, out, err = run_adb(["install", "-r", "-g", str(apk_path)], target=target, timeout=90)
    combined = f"{out} {err}".strip()
    print(f"    {combined}")

    if "INSTALL_FAILED_UPDATE_INCOMPATIBLE" in combined:
        print("[!] Несовпадение подписи со старым APK. Переустанавливаю чисто...")
        run_adb(["uninstall", PACKAGE_NAME], target=target, timeout=30)
        code, out, err = run_adb(["install", "-g", str(apk_path)], target=target, timeout=90)
        combined = f"{out} {err}".strip()
        print(f"    {combined}")

    if "Success" not in combined and code != 0:
        print(f"[-] Установка не удалась: {combined}")
        sys.exit(1)

    print("[*] Запуск обновлённого «Хорошо в Лесу» на телефоне...")
    run_adb(["shell", "am", "start", "-n", MAIN_ACTIVITY], target=target, timeout=15)
    print("\n[✅ ГОТОВО] Приложение обновлено и открыто на телефоне!")


if __name__ == "__main__":
    main()
