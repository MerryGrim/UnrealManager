// Run from the test script's fresh directory with all temp variables set there.
// The DLL is loaded directly. No COM server or file association is registered.
#include <windows.h>
#include <shlobj.h>
#include <wrl/client.h>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

namespace fs = std::filesystem;
using Microsoft::WRL::ComPtr;
using std::wstring;

static void check(bool ok, const char* detail) {
    if (!ok) throw std::runtime_error(detail);
}

static wstring unique_name() {
    GUID id{};
    wchar_t text[40]{};
    check(SUCCEEDED(CoCreateGuid(&id)) && StringFromGUID2(id, text, 40), "create test ID");
    return text;
}

// Writes always target an explicit handle to our newly created volatile key.
// The predefined HKCU handle is redirected for reads in this process alone.
struct Registry {
    HKEY key{};
    wstring name = L"Software\\UnrealManager-MenuProbe-" + unique_name();
    bool redirected = false;

    Registry() {
        DWORD disposition{};
        check(RegCreateKeyExW(HKEY_CURRENT_USER, name.c_str(), 0, nullptr,
            REG_OPTION_VOLATILE, KEY_ALL_ACCESS, nullptr, &key, &disposition) == ERROR_SUCCESS,
            "create temporary registry root");
        if (disposition != REG_CREATED_NEW_KEY) {
            RegCloseKey(key);
            throw std::runtime_error("test registry collision");
        }
    }
    Registry(const Registry&) = delete;
    void activate() {
        check(RegOverridePredefKey(HKEY_CURRENT_USER, key) == ERROR_SUCCESS, "redirect HKCU");
        redirected = true;
    }
    void set(const wstring& path, const wstring& text, const wchar_t* value = nullptr,
             DWORD type = REG_SZ) {
        HKEY child{};
        check(RegCreateKeyExW(key, path.c_str(), 0, nullptr, REG_OPTION_VOLATILE,
            KEY_SET_VALUE, nullptr, &child, nullptr) == ERROR_SUCCESS, "create test value");
        const auto result = RegSetValueExW(child, value, 0, type,
            reinterpret_cast<const BYTE*>(text.c_str()), DWORD((text.size() + 1) * sizeof(wchar_t)));
        RegCloseKey(child);
        check(result == ERROR_SUCCESS, "set test value");
    }
    bool cleanup() {
        if (!key) return true;
        if (redirected && RegOverridePredefKey(HKEY_CURRENT_USER, nullptr) != ERROR_SUCCESS) return false;
        redirected = false;
        const auto result = RegDeleteTreeW(key, nullptr);
        RegCloseKey(key);
        key = nullptr;
        return result == ERROR_SUCCESS && RegDeleteKeyW(HKEY_CURRENT_USER, name.c_str()) == ERROR_SUCCESS;
    }
    ~Registry() { if (!cleanup()) std::cerr << "Temporary registry cleanup failed\n"; }
};

static ComPtr<IShellItemArray> items(std::initializer_list<fs::path> paths) {
    std::vector<PCIDLIST_ABSOLUTE> ids;
    for (const auto& path : paths) {
        auto id = ILCreateFromPathW(path.c_str());
        check(id != nullptr, "get shell item ID");
        ids.push_back(id);
    }
    ComPtr<IShellItemArray> result;
    const auto hr = SHCreateShellItemArrayFromIDLists(UINT(ids.size()), ids.data(), &result);
    for (auto id : ids) CoTaskMemFree(const_cast<PIDLIST_ABSOLUTE>(id));
    check(SUCCEEDED(hr), "get shell selection");
    return result;
}

static void expect_state(IExplorerCommand* command, IShellItemArray* input, EXPCMDSTATE expected,
                         const char* detail) {
    EXPCMDSTATE state = 0xffffffff;
    check(SUCCEEDED(command->GetState(input, FALSE, &state)) && state == expected, detail);
}

// A copy of this test in the scratch directory stands in for unreal-manager.exe.
// It records exactly two argv values and never runs any project or editor.
static int record(const fs::path& dir, int argc, wchar_t** argv) {
    if (argc != 3) return 2;
    const wstring args = wstring(argv[1]) + L"\n" + argv[2];
    std::ofstream out(dir / L"argv.part", std::ios::binary);
    out.write(reinterpret_cast<const char*>(args.data()), args.size() * sizeof(wchar_t));
    out.close();
    check(out.good(), "write mock arguments");
    fs::rename(dir / L"argv.part", dir / L"argv.bin");
    return 0;
}

static void verify_argv(const fs::path& dir, const wstring& expected) {
    const auto file = dir / L"argv.bin";
    for (int i = 0; i < 250 && !fs::exists(file); ++i) Sleep(20);
    check(fs::is_regular_file(file) && fs::file_size(file) == expected.size() * sizeof(wchar_t),
          "mock process receipt");
    wstring actual(expected.size(), L'\0');
    std::ifstream in(file, std::ios::binary);
    in.read(reinterpret_cast<char*>(actual.data()), actual.size() * sizeof(wchar_t));
    check(in.good() && actual == expected, "exact flag and path, including Unicode and spaces");
    in.close();
    fs::remove(file);
}

struct Verb {
    BYTE last;
    const wchar_t* name;
    const wchar_t* flag;
};
static constexpr Verb verbs[] = {
    {0x51, L"switchversion", L"--switch-project-engine"},
    {0x52, L"run", L"--run-project"},
    {0x53, L"rungenproj", L"--generate-project-files"},
};

static void run(const fs::path& dll, const fs::path& self) {
    const auto cwd = fs::current_path();
    check(dll.is_absolute() && fs::is_regular_file(dll), "expected absolute DLL path");
    check(cwd != cwd.root_path() && fs::equivalent(cwd, self.parent_path()) &&
        fs::equivalent(cwd / "unpacked", dll.parent_path()), "run in dedicated temp directory");
    for (const auto* name : {L"TEMP", L"TMP", L"TMPDIR"}) {
        wchar_t value[MAX_PATH]{};
        const auto n = GetEnvironmentVariableW(name, value, MAX_PATH);
        check(n && n < MAX_PATH && fs::equivalent(cwd, value), "check TEMP, TMP and TMPDIR");
    }
    const auto dir = cwd / (L"Тест & Menu " + unique_name());
    check(fs::create_directory(dir), "create private fixture");
    const auto app = dir / L"unreal-manager.exe";
    const auto project = dir / L"Мой проект & 100% (1).UPROJECT";
    const auto other = dir / L"Second.uproject";
    const auto wrong = dir / L"Fake.uproject.txt";
    fs::copy_file(self, app);
    for (const auto& p : {project, other, wrong}) std::ofstream(p) << "{}";
    auto single = items({project});
    auto text = items({wrong});
    auto many = items({project, other});

    const wstring extension = LR"(Software\Classes\.uproject)";
    const wstring prog = L"UnrealManager.Project";
    const wstring shell = LR"(Software\Classes\UnrealManager.Project\shell\)";
    const wstring open = shell + L"open\\command";
    const auto command = [&](const wchar_t* flag) {
        return L"\"" + app.wstring() + L"\" " + flag + L" \"%1\"";
    };
    Registry registry;
    registry.set(extension, prog);
    registry.set(open, command(L"--open-project"));
    registry.activate();

    auto module = LoadLibraryExW(dll.c_str(), nullptr,
        LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32);
    check(module != nullptr, "load command DLL");
    auto get = reinterpret_cast<HRESULT (STDAPICALLTYPE*)(REFCLSID, REFIID, void**)>(
        GetProcAddress(module, "DllGetClassObject"));
    auto unload = reinterpret_cast<HRESULT (STDAPICALLTYPE*)()>(
        GetProcAddress(module, "DllCanUnloadNow"));
    check(get && unload && unload() == S_OK, "COM exports and initial state");
    ComPtr<IClassFactory> factory;
    check(get(CLSID_NULL, IID_PPV_ARGS(&factory)) == CLASS_E_CLASSNOTAVAILABLE && !factory,
          "reject unknown CLSID");
    for (const auto& verb : verbs) {
        const CLSID id = {0x49035788, 0xc513, 0x498f, {0x8e,0x92,0xa9,0x2a,0x22,0x0d,0x46,verb.last}};
        const auto key = shell + verb.name;
        const auto title = L"Команда " + unique_name();
        const auto value = command(verb.flag);
        registry.set(key, title);
        registry.set(key + L"\\command", value);
        check(get(id, IID_PPV_ARGS(&factory)) == S_OK && factory, "get class factory");
        ComPtr<IUnknown> aggregated;
        check(factory->CreateInstance(factory.Get(), IID_PPV_ARGS(&aggregated)) == CLASS_E_NOAGGREGATION
              && !aggregated, "reject aggregation");
        ComPtr<IExplorerCommand> item;
        check(factory->CreateInstance(nullptr, IID_PPV_ARGS(&item)) == S_OK && item,
              "instantiate explorer command");
        factory.Reset();
        check(unload() == S_FALSE, "DLL must remain loaded during use");
        GUID canonical{};
        check(item->GetCanonicalName(&canonical) == S_OK && canonical == id, "canonical GUID");
        expect_state(item.Get(), single.Get(), ECS_HIDDEN, "classic association alone must not enable menu");
        check(item->Invoke(single.Get(), nullptr) == HRESULT_FROM_WIN32(ERROR_NO_ASSOCIATION),
              "reject invocation without opt-in");
        item.Reset();
        check(unload() == S_OK, "release command objects");
        std::wcout << L"PASS opt-in required for " << verb.name << L"\n";
    }
    const wstring choice = LR"(Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.uproject\UserChoice)";
    const CLSID id = {0x49035788, 0xc513, 0x498f, {0x8e,0x92,0xa9,0x2a,0x22,0x0d,0x46,0x51}};
    check(get(id, IID_PPV_ARGS(&factory)) == S_OK && factory, "get switch factory");
    ComPtr<IExplorerCommand> item;
    check(factory->CreateInstance(nullptr, IID_PPV_ARGS(&item)) == S_OK && item, "create switch");
    registry.set(choice, prog, L"ProgId");
    expect_state(item.Get(), single.Get(), ECS_HIDDEN, "no opt-in despite matching user choice");

    // Even with a working classic association, partial/disabled registrations
    // must never fall back to it. Invoke re-checks an already visible command.
    const wstring menu = LR"(Software\UnrealManager\ExplorerMenu)";
    const auto blocked = [&](const char* detail) {
        expect_state(item.Get(), single.Get(), ECS_HIDDEN, detail);
        check(item->Invoke(single.Get(), nullptr) == HRESULT_FROM_WIN32(ERROR_NO_ASSOCIATION), detail);
        PWSTR caption{};
        check(FAILED(item->GetTitle(single.Get(), &caption)) && !caption, detail);
    };
    registry.set(menu, app.wstring(), L"ManagerPath");
    blocked("missing opt-in");
    registry.set(menu, L"1", L"Enabled");
    blocked("missing titles");
    const auto label = [](const Verb& verb) { return wstring(L"Меню ") + verb.name; };
    for (const auto& verb : verbs) registry.set(menu, label(verb), verb.name);
    expect_state(item.Get(), single.Get(), ECS_ENABLED, "complete explicit registration");
    registry.set(menu, L"0", L"Enabled");
    blocked("disabled opt-in overrides association");
    registry.set(menu, L"true", L"Enabled");
    blocked("malformed opt-in");
    registry.set(menu, L"1", L"Enabled", REG_EXPAND_SZ);
    blocked("wrong opt-in value type");
    registry.set(menu, L"1", L"Enabled");
    registry.set(menu, L"\r\n", L"run");
    blocked("invalid sibling caption");
    registry.set(menu, label(verbs[1]), L"run");
    const auto fake = dir / L"fake" / L"unreal-manager.exe";
    fs::create_directories(fake);
    const wstring invalidPaths[] = {
        L"unreal-manager.exe", LR"(\\server\share\unreal-manager.exe)",
        self.wstring(), fake.wstring(), (dir / L"gone" / L"unreal-manager.exe").wstring(),
        (dir / L"fake" / L".." / L"unreal-manager.exe").wstring(),
        L"\"" + app.wstring() + L"\" --extra",
    };
    for (const auto& path : invalidPaths) {
        registry.set(menu, path, L"ManagerPath");
        blocked("invalid or missing executable");
    }
    registry.set(menu, app.wstring(), L"ManagerPath", REG_EXPAND_SZ);
    blocked("wrong executable value type");
    registry.set(menu, app.wstring(), L"ManagerPath");
    item.Reset();
    factory.Reset();
    std::wcout << L"PASS disabled, incomplete, malformed and stale menu registrations\n";

    registry.set(extension, L"Other.Application");
    registry.set(choice, L"Different.ProgID", L"ProgId");
    registry.set(open, L"unused");
    for (const auto& verb : verbs) {
        const CLSID clsid = {0x49035788, 0xc513, 0x498f, {0x8e,0x92,0xa9,0x2a,0x22,0x0d,0x46,verb.last}};
        check(get(clsid, IID_PPV_ARGS(&factory)) == S_OK && factory, "get independent factory");
        check(factory->CreateInstance(nullptr, IID_PPV_ARGS(&item)) == S_OK && item, "create independent verb");
        factory.Reset();
        PWSTR caption{};
        check(item->GetTitle(single.Get(), &caption) == S_OK && caption, "get independent title");
        const bool matches = label(verb) == caption;
        CoTaskMemFree(caption);
        check(matches, "new title takes precedence over classic title");
        expect_state(item.Get(), nullptr, ECS_HIDDEN, "empty selection");
        expect_state(item.Get(), text.Get(), ECS_HIDDEN, "independent wrong extension");
        expect_state(item.Get(), many.Get(), ECS_HIDDEN, "independent multi-selection");
        expect_state(item.Get(), single.Get(), ECS_ENABLED, "independent of default app");
        check(item->Invoke(single.Get(), nullptr) == S_OK, "invoke independent command");
        verify_argv(dir, wstring(verb.flag) + L"\n" + project.wstring());
        item.Reset();
        std::wcout << L"PASS independent " << verb.name << L"\n";
    }
    check(unload() == S_OK && FreeLibrary(module), "unload command DLL");
    check(registry.cleanup(), "restore HKCU and remove test registry");
    std::wcout << L"PASS user choice, unload and registry cleanup\n";
}

int wmain(int argc, wchar_t** argv) {
    try {
        wchar_t path[32768]{};
        const auto n = GetModuleFileNameW(nullptr, path, ARRAYSIZE(path));
        check(n && n < ARRAYSIZE(path), "get test binary path");
        const fs::path self(path);
        if (self.filename() == L"unreal-manager.exe") return record(self.parent_path(), argc, argv);
        check(argc == 2, "expected path to Menu.dll");
        check(SUCCEEDED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED)), "initialize COM");
        run(argv[1], self);
        CoUninitialize();
        return 0;
    } catch (const std::exception& e) {
        std::cerr << "FAIL " << e.what() << "\n";
        return 1;
    }
}
