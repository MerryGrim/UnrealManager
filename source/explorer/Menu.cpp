// Windows 11 Explorer commands for a single .uproject. The COM server is
// hosted by the package surrogate. Nothing is installed or changed here.
#include <windows.h>
#include <shlobj.h>
#include <shlwapi.h>
#include <wrl/client.h>
#include <atomic>
#include <memory>
#include <new>
#include <string>
#include <string_view>
#include <type_traits>

namespace {
using Microsoft::WRL::ComPtr;
using std::wstring;
using std::wstring_view;

struct Verb {
    GUID id;
    const wchar_t* name;
    const wchar_t* option;
};

constexpr Verb verbs[] = {
    {{0x49035788, 0xc513, 0x498f, {0x8e, 0x92, 0xa9, 0x2a, 0x22, 0x0d, 0x46, 0x51}}, L"switchversion", L"--switch-project-engine"},
    {{0x49035788, 0xc513, 0x498f, {0x8e, 0x92, 0xa9, 0x2a, 0x22, 0x0d, 0x46, 0x52}}, L"run", L"--run-project"},
    {{0x49035788, 0xc513, 0x498f, {0x8e, 0x92, 0xa9, 0x2a, 0x22, 0x0d, 0x46, 0x53}}, L"rungenproj", L"--generate-project-files"},
};
constexpr auto menuKey = L"Software\\UnrealManager\\ExplorerMenu";
std::atomic<long> objects{0};

bool equal(wstring_view x, wstring_view y) noexcept {
    return x.size() == y.size() && CompareStringOrdinal(x.data(), static_cast<int>(x.size()),
        y.data(), static_cast<int>(y.size()), TRUE) == CSTR_EQUAL;
}

wstring readString(HKEY key, const wchar_t* name) {
    DWORD bytes = 0;
    constexpr DWORD flags = RRF_RT_REG_SZ | RRF_NOEXPAND;
    if (RegGetValueW(key, nullptr, name, flags, nullptr, nullptr, &bytes) != ERROR_SUCCESS ||
        bytes < sizeof(wchar_t) || bytes > 65536 || bytes % sizeof(wchar_t)) return {};
    wstring text(bytes / sizeof(wchar_t), 0);
    if (RegGetValueW(key, nullptr, name, flags, nullptr, text.data(), &bytes) != ERROR_SUCCESS ||
        bytes < sizeof(wchar_t) || bytes % sizeof(wchar_t)) return {};
    text.resize(bytes / sizeof(wchar_t));
    if (text.back() != 0) return {};
    text.pop_back();
    if (text.find(L'\0') != wstring::npos) return {};
    return text;
}

bool localManager(const wstring& exe) {
    if (exe.size() < 4 || !((exe[0] >= L'A' && exe[0] <= L'Z') ||
        (exe[0] >= L'a' && exe[0] <= L'z')) || exe[1] != L':' || exe[2] != L'\\' ||
        exe.find_first_of(L"/:\"<>|?*", 2) != wstring::npos ||
        !equal(PathFindFileNameW(exe.c_str()), L"unreal-manager.exe")) return false;
    for (auto c : exe) if (c < L' ') return false;
    for (size_t i = 3; i < exe.size();) {
        const auto end = exe.find(L'\\', i);
        if (end == wstring::npos) break;
        if (end == i || exe[end - 1] == L'.' || exe[end - 1] == L' ') return false;
        i = end + 1;
    }
    const auto drive = GetDriveTypeW(exe.substr(0, 3).c_str());
    if (drive != DRIVE_FIXED && drive != DRIVE_REMOVABLE && drive != DRIVE_RAMDISK) return false;
    const auto attrs = GetFileAttributesW(exe.c_str());
    return attrs != INVALID_FILE_ATTRIBUTES && !(attrs & FILE_ATTRIBUTE_DIRECTORY);
}

// Require an explicit per-user opt-in. Double-click associations and Windows
// UserChoice never enable or disable this extension.
wstring registeredManager(const Verb& verb, wstring* title = nullptr) {
    HKEY raw{};
    const auto result = RegOpenKeyExW(HKEY_CURRENT_USER, menuKey, 0, KEY_QUERY_VALUE, &raw);
    if (result != ERROR_SUCCESS) return {};
    std::unique_ptr<std::remove_pointer_t<HKEY>, decltype(&RegCloseKey)> key(raw, RegCloseKey);
    if (readString(raw, L"Enabled") != L"1") return {};
    const auto exe = readString(raw, L"ManagerPath");
    if (!localManager(exe)) return {};
    for (const auto& entry : verbs) {
        const auto text = readString(raw, entry.name);
        if (text.size() > 256 || text.find_first_not_of(L' ') == wstring::npos) return {};
        for (auto c : text) if (c < L' ') return {};
        if (title && entry.id == verb.id) *title = text;
    }
    return exe;
}

bool descriptor(IShellItemArray* selection, wstring& path) {
    DWORD count = 0;
    if (!selection || FAILED(selection->GetCount(&count)) || count != 1) return false;
    ComPtr<IShellItem> item;
    if (FAILED(selection->GetItemAt(0, &item)) || !item) return false;
    SFGAOF flags{};
    if (FAILED(item->GetAttributes(SFGAO_FILESYSTEM | SFGAO_FOLDER, &flags)) ||
        !(flags & SFGAO_FILESYSTEM) || (flags & SFGAO_FOLDER)) return false;
    PWSTR raw = nullptr;
    const HRESULT result = item->GetDisplayName(SIGDN_FILESYSPATH, &raw);
    std::unique_ptr<wchar_t, decltype(&CoTaskMemFree)> data(raw, CoTaskMemFree);
    if (FAILED(result) || !raw || !equal(PathFindExtensionW(raw), L".uproject") ||
        PathIsRelativeW(raw) || wcspbrk(raw, L"\"\r\n")) return false;
    path.assign(raw);
    return true;
}

HRESULT launch(const Verb& verb, IShellItemArray* items) {
    wstring path;
    if (!descriptor(items, path)) return E_INVALIDARG;
    const auto exe = registeredManager(verb);
    if (exe.empty()) return HRESULT_FROM_WIN32(ERROR_NO_ASSOCIATION);
    const auto folder = exe.substr(0, exe.rfind(L'\\') + 1);
    auto args = L"\"" + exe + L"\" " + verb.option + L" \"" + path + L"\"";
    if (args.size() >= 32767) return HRESULT_FROM_WIN32(ERROR_FILENAME_EXCED_RANGE);
    STARTUPINFOW startup{};
    startup.cb = sizeof(startup);
    PROCESS_INFORMATION child{};
    if (!CreateProcessW(exe.c_str(), args.data(), nullptr, nullptr, FALSE, 0, nullptr,
        folder.c_str(), &startup, &child)) return HRESULT_FROM_WIN32(GetLastError());
    CloseHandle(child.hThread);
    CloseHandle(child.hProcess);
    return S_OK;
}

template<typename Interface>
class Object : public Interface {
    std::atomic<ULONG> refs{1};
protected:
    const Verb& verb;
    explicit Object(const Verb& value) : verb(value) { ++objects; }
    virtual ~Object() { --objects; }
public:
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID iid, void** out) override {
        if (!out) return E_POINTER;
        *out = nullptr;
        if (iid != IID_IUnknown && iid != __uuidof(Interface)) return E_NOINTERFACE;
        *out = static_cast<Interface*>(this);
        AddRef();
        return S_OK;
    }
    ULONG STDMETHODCALLTYPE AddRef() override { return ++refs; }
    ULONG STDMETHODCALLTYPE Release() override {
        const ULONG left = --refs;
        if (!left) delete this;
        return left;
    }
};

class Command final : public Object<IExplorerCommand> {
public:
    explicit Command(const Verb& v) : Object(v) {}
    HRESULT STDMETHODCALLTYPE GetTitle(IShellItemArray*, PWSTR* title) override {
        if (!title) return E_POINTER;
        *title = nullptr;
        try {
            wstring text;
            if (registeredManager(verb, &text).empty() || text.empty()) return E_FAIL;
            return SHStrDupW(text.c_str(), title);
        } catch (...) { return E_OUTOFMEMORY; }
    }
    HRESULT STDMETHODCALLTYPE GetIcon(IShellItemArray*, PWSTR* icon) override {
        if (!icon) return E_POINTER;
        *icon = nullptr;
        return E_NOTIMPL;
    }
    HRESULT STDMETHODCALLTYPE GetToolTip(IShellItemArray*, PWSTR* tooltip) override {
        if (!tooltip) return E_POINTER;
        *tooltip = nullptr;
        return E_NOTIMPL;
    }
    HRESULT STDMETHODCALLTYPE GetCanonicalName(GUID* id) override {
        if (!id) return E_POINTER;
        *id = verb.id;
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE GetState(IShellItemArray* items, BOOL, EXPCMDSTATE* state) override {
        if (!state) return E_POINTER;
        *state = ECS_HIDDEN;
        try {
            wstring path;
            // Do not scan for engines or read the descriptor on Explorer's UI thread.
            if (descriptor(items, path) && !registeredManager(verb).empty()) *state = ECS_ENABLED;
            return S_OK;
        } catch (...) { return E_OUTOFMEMORY; }
    }
    HRESULT STDMETHODCALLTYPE Invoke(IShellItemArray* items, IBindCtx*) override {
        try { return launch(verb, items); }
        catch (...) { return E_OUTOFMEMORY; }
    }
    HRESULT STDMETHODCALLTYPE GetFlags(EXPCMDFLAGS* flags) override {
        if (!flags) return E_POINTER;
        *flags = ECF_DEFAULT;
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE EnumSubCommands(IEnumExplorerCommand** enumerator) override {
        if (!enumerator) return E_POINTER;
        *enumerator = nullptr;
        return E_NOTIMPL;
    }
};

class Factory final : public Object<IClassFactory> {
public:
    explicit Factory(const Verb& v) : Object(v) {}
    HRESULT STDMETHODCALLTYPE CreateInstance(IUnknown* outer, REFIID iid, void** out) override {
        if (!out) return E_POINTER;
        *out = nullptr;
        if (outer) return CLASS_E_NOAGGREGATION;
        auto* cmd = new (std::nothrow) Command(verb);
        if (!cmd) return E_OUTOFMEMORY;
        const HRESULT hr = cmd->QueryInterface(iid, out);
        cmd->Release();
        return hr;
    }
    HRESULT STDMETHODCALLTYPE LockServer(BOOL lock) override {
        if (lock) ++objects; else --objects;
        return S_OK;
    }
};
} // namespace

#pragma comment(linker, "/EXPORT:DllGetClassObject")
#pragma comment(linker, "/EXPORT:DllCanUnloadNow")

STDAPI DllGetClassObject(REFCLSID id, REFIID iid, void** out) {
    if (!out) return E_POINTER;
    *out = nullptr;
    for (const auto& verb : verbs) {
        if (id != verb.id) continue;
        auto* factory = new (std::nothrow) Factory(verb);
        if (!factory) return E_OUTOFMEMORY;
        const HRESULT hr = factory->QueryInterface(iid, out);
        factory->Release();
        return hr;
    }
    return CLASS_E_CLASSNOTAVAILABLE;
}

STDAPI DllCanUnloadNow() {
    return objects.load() == 0 ? S_OK : S_FALSE;
}
