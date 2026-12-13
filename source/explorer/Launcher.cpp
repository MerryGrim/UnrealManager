#include <windows.h>

// The package is normally activated through its COM classes in Menu.dll.
// Provide a short explanation if Windows activates the application directly.
int WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR, int) {
    const bool russian = PRIMARYLANGID(GetUserDefaultUILanguage()) == LANG_RUSSIAN;
    MessageBoxW(nullptr, russian
        ? L"В настройках проектов Unreal Manager включите команды для контекстного меню Windows 11. "
          L"Затем щёлкните правой кнопкой мыши по файлу .uproject в Проводнике."
        : L"In Unreal Manager, enable Windows 11 context menu commands under Project settings. "
          L"Then right-click a .uproject file in File Explorer.",
        L"Unreal Manager", MB_OK | MB_ICONINFORMATION);
    return 0;
}
