// Weiwan local reader, native x64 host. The app supplies the web UI and Node
// runtime itself. WebView2 is used if installed, otherwise the user's browser.
#define COBJMACROS
#define WIN32_LEAN_AND_MEAN
#define _WIN32_WINNT 0x0A00
#ifndef UNICODE
#define UNICODE
#endif
#ifndef _UNICODE
#define _UNICODE
#endif
#include <windows.h>
#include <wchar.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <shellapi.h>
#include <shlobj.h>
#include <bcrypt.h>
#include <strsafe.h>
#include "WebView2.h"
#include "zlib.h"

static LPCWSTR appName = L"未完书局";
static BOOL english;
#define LOCAL(zh, en) (english ? L##en : L##zh)
static const WCHAR *const winClass = L"WeiwanLocalReader_v1";
static const COLORREF ink = RGB(92, 64, 48), paper = RGB(248, 244, 237);
static HINSTANCE instance;
static HWND window, goButton;
static HANDLE child, inputPipe, worker;
static HFONT titleFont, textFont;
static HBRUSH brush;
static HBITMAP spread;
static BOOL motion;
static DWORD opened;
static WCHAR home[MAX_PATH], binaries[MAX_PATH], ticketPath[MAX_PATH], url[168], origin[56];
static HMODULE loader;
static ICoreWebView2 *page;
static ICoreWebView2Controller *view;
static int state; // 0 extracting, 1 starting, 2 native window, 3 browser fallback, 4 error
static LPCWSTR detail = L"正在打开本机书架…";
static BOOL browserOnly;
static DWORD started;
enum { OPEN_BROWSER = 110, STARTED = WM_APP + 1 };

typedef struct {
  const WCHAR *file;
  WORD resource;
  DWORD length;
  BYTE expected[32];
} Item;
static const Item bundle[] = {
#include "payload.h"
};
static BOOL under(WCHAR *dest, LPCWSTR root, LPCWSTR leaf) {
  return SUCCEEDED(StringCchPrintfW(dest, MAX_PATH, L"%s\\%s", root, leaf));
}
static BOOL folder(LPCWSTR name) {
  return CreateDirectoryW(name, NULL) || GetLastError() == ERROR_ALREADY_EXISTS;
}
static BOOL sameFile(LPCWSTR name, const Item *item) {
  HANDLE f = CreateFileW(name, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING,
                         FILE_ATTRIBUTE_NORMAL | FILE_FLAG_SEQUENTIAL_SCAN, NULL);
  if (f == INVALID_HANDLE_VALUE)
    return FALSE;
  BCRYPT_ALG_HANDLE provider = NULL;
  BCRYPT_HASH_HANDLE hash = NULL;
  BOOL good = FALSE;
  BYTE data[32768], digest[32];
  DWORD count;
  LARGE_INTEGER total;
  if (!GetFileSizeEx(f, &total) || total.QuadPart != item->length)
    goto end;
  if (BCryptOpenAlgorithmProvider(&provider, BCRYPT_SHA256_ALGORITHM, NULL, 0) < 0)
    goto end;
  if (BCryptCreateHash(provider, &hash, NULL, 0, NULL, 0, 0) < 0)
    goto end;
  do {
    if (!ReadFile(f, data, sizeof data, &count, NULL))
      goto end;
    if (count && BCryptHashData(hash, data, count, 0) < 0)
      goto end;
  } while (count);
  good =
      BCryptFinishHash(hash, digest, sizeof digest, 0) >= 0 && !memcmp(digest, item->expected, sizeof digest);
end:
  if (hash)
    BCryptDestroyHash(hash);
  if (provider)
    BCryptCloseAlgorithmProvider(provider, 0);
  CloseHandle(f);
  return good;
}
static voidpf allocate(voidpf handle, uInt n, uInt size) {
  (void)handle;
  return calloc(n, size);
}
static void dispose(voidpf handle, voidpf p) {
  (void)handle;
  free(p);
}
static BOOL prepareItem(const Item *item) {
  WCHAR dest[MAX_PATH], tmp[MAX_PATH];
  if (!under(dest, binaries, item->file))
    return FALSE;
  if (sameFile(dest, item))
    return TRUE;
  if (FAILED(StringCchPrintfW(tmp, MAX_PATH, L"%s.tmp.%u", dest, (unsigned)GetCurrentProcessId())))
    return FALSE;
  HRSRC info = FindResourceW(instance, MAKEINTRESOURCEW(item->resource), RT_RCDATA);
  if (!info)
    return FALSE;
  HGLOBAL image = LoadResource(instance, info);
  if (!image)
    return FALSE;
  z_stream stream = {0};
  stream.zalloc = allocate;
  stream.zfree = dispose;
  stream.next_in = (Bytef *)LockResource(image);
  stream.avail_in = SizeofResource(instance, info);
  if (!stream.next_in || inflateInit(&stream) != Z_OK)
    return FALSE;
  HANDLE f = CreateFileW(tmp, GENERIC_WRITE, 0, NULL, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
  if (f == INVALID_HANDLE_VALUE) {
    inflateEnd(&stream);
    return FALSE;
  }
  int rc;
  BYTE output[65536];
  do {
    stream.next_out = output;
    stream.avail_out = sizeof output;
    rc = inflate(&stream, Z_NO_FLUSH);
    DWORD count = 0, length = sizeof output - stream.avail_out;
    if (!WriteFile(f, output, length, &count, NULL) || length != count) {
      rc = Z_ERRNO;
      break;
    }
  } while (rc == Z_OK);
  inflateEnd(&stream);
  CloseHandle(f);
  if (rc == Z_STREAM_END && sameFile(tmp, item) &&
      MoveFileExW(tmp, dest, MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH))
    return TRUE;
  DeleteFileW(tmp);
  return FALSE;
}
static BOOL runService(void) {
  WCHAR node[MAX_PATH], entry[MAX_PATH], cmd[4 * MAX_PATH];
  if (!under(node, binaries, L"node.exe") || !under(entry, binaries, L"reader.cjs"))
    return FALSE;
  if (FAILED(StringCchPrintfW(cmd, 4 * MAX_PATH, L"\"%s\" --no-warnings \"%s\" \"%s\"", node, entry, home)))
    return FALSE;
  if (!DeleteFileW(ticketPath) && GetLastError() != ERROR_FILE_NOT_FOUND)
    return FALSE;
  SECURITY_ATTRIBUTES sa = {sizeof sa, NULL, TRUE};
  STARTUPINFOW si = {0};
  PROCESS_INFORMATION pi = {0};
  si.cb = sizeof si;
  si.dwFlags = STARTF_USESTDHANDLES;
  if (!CreatePipe(&si.hStdInput, &inputPipe, &sa, 0))
    return FALSE;
  if (!SetHandleInformation(inputPipe, HANDLE_FLAG_INHERIT, 0)) {
    CloseHandle(si.hStdInput);
    return FALSE;
  }
  si.hStdOutput = si.hStdError =
      CreateFileW(L"NUL", GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, &sa, OPEN_EXISTING, 0, NULL);
  SetEnvironmentVariableW(L"NODE_OPTIONS", NULL);
  SetEnvironmentVariableW(L"NODE_PATH", NULL);
  SetEnvironmentVariableW(L"NODE_EXTRA_CA_CERTS", NULL);
  BOOL ok = CreateProcessW(node, cmd, NULL, NULL, TRUE, CREATE_NO_WINDOW, NULL, binaries, &si, &pi);
  CloseHandle(si.hStdInput);
  CloseHandle(si.hStdOutput);
  if (!ok)
    return FALSE;
  CloseHandle(pi.hThread);
  child = pi.hProcess;
  return TRUE;
}
static DWORD WINAPI prepare(LPVOID unused) {
  (void)unused;
  BOOL ok = folder(home) && folder(binaries);
  for (unsigned i = 0; ok && i < sizeof(bundle) / sizeof(Item); i++)
    ok = prepareItem(&bundle[i]);
  if (ok)
    ok = runService();
  PostMessageW(window, STARTED, ok, 0);
  return 0;
}
static BOOL validLaunch(void) {
  HANDLE f = CreateFileW(ticketPath, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING,
                         FILE_ATTRIBUTE_NORMAL, NULL);
  if (f == INVALID_HANDLE_VALUE)
    return FALSE;
  char data[161] = {0};
  DWORD n = 0;
  BOOL ok = ReadFile(f, data, 160, &n, NULL);
  CloseHandle(f);
  if (!ok || n < 84 || strncmp(data, "http://127.0.0.1:", 17))
    return FALSE;
  const char *num = data + 17;
  char *end = NULL;
  unsigned long port = strtoul(num, &end, 10);
  if (port < 1024 || port > 65535 || end - num > 5 || strncmp(end, "/#open=", 7))
    return FALSE;
  const char *ticket = end + 7;
  if (strlen(ticket) != 64 || strspn(ticket, "abcdef0123456789") != 64)
    return FALSE;
  if (!MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, data, -1, url, 168))
    return FALSE;
  StringCchPrintfW(origin, 56, L"http://127.0.0.1:%lu/", port);
  DeleteFileW(ticketPath);
  return TRUE;
}

static void contentArea(void) {
  RECT r;
  GetClientRect(window, &r);
  if (view)
    ICoreWebView2Controller_put_Bounds(view, r);
  if (goButton)
    MoveWindow(goButton, (r.right - 220) / 2, r.bottom / 2 + 158, 220, 46, TRUE);
}
static void message(int stage, LPCWSTR value) {
  state = stage;
  detail = value;
  InvalidateRect(window, NULL, TRUE);
}
static void showBrowser(void) {
  INT_PTR opened = (INT_PTR)ShellExecuteW(window, L"open", url, NULL, NULL, SW_SHOWNORMAL);
  if (opened <= 32)
    message(3, LOCAL("请设置默认浏览器，或安装 Microsoft Edge WebView2 后再打开。",
                     "Please set a default browser or install Microsoft Edge WebView2."));
}
static void fallback(void) {
  if (state == 3 || state == 4 || !IsWindow(window))
    return;
  message(3, LOCAL("已使用系统浏览器打开。阅读期间请保留此窗口，关闭后将退出书局。",
                   "Keep this window open while reading in your browser. Close it to quit Weiwan."));
  if (!goButton) {
    goButton = CreateWindowW(L"BUTTON", LOCAL("在浏览器中打开书架", "Open in browser"),
                             WS_TABSTOP | WS_CHILD | WS_VISIBLE | BS_DEFPUSHBUTTON, 0, 0, 220, 46, window,
                             (HMENU)(UINT_PTR)OPEN_BROWSER, instance, NULL);
    SendMessageW(goButton, WM_SETFONT, (WPARAM)textFont, TRUE);
  }
  contentArea();
  showBrowser();
}

// All four handlers below live for the lifetime of this process. WebView2
// invokes them on this window's STA thread.
#define HANDLER(Type, name, param1, param2)                                                                  \
  static HRESULT STDMETHODCALLTYPE name##QI(Type *self, REFIID riid, void **out) {                           \
    if (!out)                                                                                                \
      return E_POINTER;                                                                                      \
    *out = NULL;                                                                                             \
    if (!IsEqualIID(riid, &IID_IUnknown) && !IsEqualIID(riid, &IID_##Type))                                  \
      return E_NOINTERFACE;                                                                                  \
    *out = self;                                                                                             \
    return S_OK;                                                                                             \
  }                                                                                                          \
  static ULONG STDMETHODCALLTYPE name##Retain(Type *s) {                                                     \
    (void)s;                                                                                                 \
    return 2;                                                                                                \
  }                                                                                                          \
  static ULONG STDMETHODCALLTYPE name##Release(Type *s) {                                                    \
    (void)s;                                                                                                 \
    return 1;                                                                                                \
  }                                                                                                          \
  static HRESULT STDMETHODCALLTYPE name##Invoke(Type *, param1, param2);                                     \
  static Type##Vtbl name##VTable = {name##QI, name##Retain, name##Release, name##Invoke};                    \
  static Type name = {&name##VTable};                                                                        \
  static HRESULT STDMETHODCALLTYPE name##Invoke(Type *self, param1 first, param2 second)

HANDLER(ICoreWebView2NavigationStartingEventHandler, onMove, ICoreWebView2 *,
        ICoreWebView2NavigationStartingEventArgs *) {
  (void)self;
  (void)first;
  LPWSTR uri = NULL;
  if (FAILED(ICoreWebView2NavigationStartingEventArgs_get_Uri(second, &uri)) || !uri ||
      wcsncmp(origin, uri, wcslen(origin)) != 0)
    ICoreWebView2NavigationStartingEventArgs_put_Cancel(second, TRUE);
  CoTaskMemFree(uri);
  return S_OK;
}
HANDLER(ICoreWebView2NewWindowRequestedEventHandler, onPopup, ICoreWebView2 *,
        ICoreWebView2NewWindowRequestedEventArgs *) {
  (void)self;
  (void)first;
  ICoreWebView2NewWindowRequestedEventArgs_put_Handled(second, TRUE);
  return S_OK;
}
HANDLER(ICoreWebView2CreateCoreWebView2ControllerCompletedHandler, onController, HRESULT,
        ICoreWebView2Controller *) {
  (void)self;
  if (!IsWindow(window) || state != 1)
    return S_OK;
  if (FAILED(first) || !second || FAILED(ICoreWebView2Controller_get_CoreWebView2(second, &page)) || !page) {
    fallback();
    return S_OK;
  }
  view = second;
  ICoreWebView2Controller_AddRef(view);
  ICoreWebView2Settings *settings = NULL;
  if (SUCCEEDED(ICoreWebView2_get_Settings(page, &settings)) && settings) {
    ICoreWebView2Settings_put_IsStatusBarEnabled(settings, FALSE);
    ICoreWebView2Settings_put_AreHostObjectsAllowed(settings, FALSE);
    ICoreWebView2Settings_put_IsWebMessageEnabled(settings, FALSE);
    ICoreWebView2Settings_Release(settings);
  }
  EventRegistrationToken token;
  ICoreWebView2_add_NavigationStarting(page, &onMove, &token);
  ICoreWebView2_add_NewWindowRequested(page, &onPopup, &token);
  contentArea();
  ICoreWebView2Controller_put_IsVisible(view, TRUE);
  if (FAILED(ICoreWebView2_Navigate(page, url))) {
    ICoreWebView2Controller_put_IsVisible(view, FALSE);
    fallback();
  } else {
    state = 2;
    ICoreWebView2Controller_MoveFocus(view, COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
  }
  return S_OK;
}
HANDLER(ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler, onEnvironment, HRESULT,
        ICoreWebView2Environment *) {
  (void)self;
  if (!IsWindow(window) || state != 1)
    return S_OK;
  if (FAILED(first) || !second ||
      FAILED(ICoreWebView2Environment_CreateCoreWebView2Controller(second, window, &onController)))
    fallback();
  return S_OK;
}

static void openWindow(void) {
  WCHAR dll[MAX_PATH], profile[MAX_PATH];
  if (browserOnly || !under(dll, binaries, L"WebView2Loader.dll") || !under(profile, home, L"WebView")) {
    fallback();
    return;
  }
  loader = LoadLibraryExW(dll, NULL, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32);
  if (!loader) {
    fallback();
    return;
  }
  typedef HRESULT(STDAPICALLTYPE *
                  CreateEnvironment)(PCWSTR, PCWSTR, ICoreWebView2EnvironmentOptions *,
                                     ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler *);
  CreateEnvironment create =
      (CreateEnvironment)(void *)GetProcAddress(loader, "CreateCoreWebView2EnvironmentWithOptions");
  if (!create || FAILED(create(NULL, profile, NULL, &onEnvironment)))
    fallback();
}
static void paint(HWND hwnd) {
  PAINTSTRUCT ps;
  HDC dc = BeginPaint(hwnd, &ps);
  RECT area;
  GetClientRect(hwnd, &area);
  int mid = area.bottom / 2, center = area.right / 2;
  int saved = SaveDC(dc);
  if (saved && spread && state != 2)
    ExcludeClipRect(dc, center - 160, mid - 192, center + 160, mid + 100);
  FillRect(dc, &area, brush);
  if (saved)
    RestoreDC(dc, saved);
  if (state != 2) {
    int offset = mid + 110;
    if (spread) {
      HDC source = CreateCompatibleDC(dc);
      HGDIOBJ before = SelectObject(source, spread);
      unsigned frame = motion && state < 2 ? ((GetTickCount() - opened) / 50) % 60 : 0;
      BitBlt(dc, center - 160, mid - 192, 320, 292, source, 320 * (frame % 10), 292 * (frame / 10), SRCCOPY);
      SelectObject(source, before);
      DeleteDC(source);
    } else {
      SelectObject(dc, titleFont);
      SetTextColor(dc, ink);
      SetBkMode(dc, TRANSPARENT);
      RECT name = {0, mid - 36, area.right, mid + 15};
      DrawTextW(dc, appName, -1, &name, DT_SINGLELINE | DT_CENTER | DT_VCENTER);
    }
    SetTextColor(dc, ink);
    SetBkMode(dc, TRANSPARENT);
    SelectObject(dc, textFont);
    RECT desc = {30, offset, area.right - 30, offset + 46};
    DrawTextW(dc, detail, -1, &desc, DT_CENTER | DT_WORDBREAK | DT_NOPREFIX);
  }
  EndPaint(hwnd, &ps);
}
static LRESULT CALLBACK events(HWND hwnd, UINT msg, WPARAM w, LPARAM l) {
  switch (msg) {
  case WM_GETMINMAXINFO:
    ((MINMAXINFO *)l)->ptMinTrackSize = (POINT){510, 510};
    return 0;
  case WM_PAINT:
    paint(hwnd);
    return 0;
  case WM_SIZE:
    if (window)
      contentArea();
    return 0;
  case WM_SETFOCUS:
    if (view && state == 2)
      ICoreWebView2Controller_MoveFocus(view, COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
    return 0;
  case WM_MOVE:
    if (view)
      ICoreWebView2Controller_NotifyParentWindowPositionChanged(view);
    return 0;
  case WM_DPICHANGED: {
    RECT *r = (RECT *)l;
    SetWindowPos(hwnd, NULL, r->left, r->top, r->right - r->left, r->bottom - r->top,
                 SWP_NOZORDER | SWP_NOACTIVATE);
    return 0;
  }
  case STARTED:
    if (!w) {
      message(4, LOCAL("启动失败，请确认用户目录有写入权限和足够的空间。",
                       "Check that your user folder is writable and has free space."));
      return 0;
    }
    message(1, LOCAL("正在读取本机藏书…", "Loading your books..."));
    started = GetTickCount();
    SetTimer(hwnd, 1, 150, NULL);
    return 0;
  case WM_TIMER:
    if (w == 2) {
      if (state >= 2) {
        KillTimer(hwnd, 2);
      } else {
        RECT r;
        GetClientRect(hwnd, &r);
        int x = r.right / 2, y = r.bottom / 2;
        RECT part = {x - 160, y - 192, x + 160, y + 100};
        InvalidateRect(hwnd, &part, FALSE);
      }
      return 0;
    }
    if (child && WaitForSingleObject(child, 0) == WAIT_OBJECT_0) {
      KillTimer(hwnd, 1);
      if (view)
        ICoreWebView2Controller_put_IsVisible(view, FALSE);
      if (goButton)
        ShowWindow(goButton, SW_HIDE);
      message(4, LOCAL("本机书架已关闭。请退出并重新打开未完书局。",
                       "Your library is closed. Please restart Weiwan."));
    } else if (state == 1 && !url[0]) {
      if (validLaunch()) {
        started = GetTickCount();
        openWindow();
      } else if (GetTickCount() - started > 120000)
        message(4, LOCAL("启动超时，请确认没有其他实例正在使用这份书架。",
                         "Startup timed out. Check whether another instance is open."));
    } else if (state == 1 && GetTickCount() - started > 30000)
      fallback();
    return 0;
  case WM_COMMAND:
    if (LOWORD(w) == OPEN_BROWSER)
      showBrowser();
    return 0;
  case WM_APP + 4:
    ShowWindow(hwnd, IsIconic(hwnd) ? SW_RESTORE : SW_SHOW);
    SetForegroundWindow(hwnd);
    if (state == 3)
      showBrowser();
    return 0;
  case WM_CLOSE:
    if (view) {
      ICoreWebView2Controller_Close(view);
      ICoreWebView2Controller_Release(view);
      view = NULL;
    }
    if (page) {
      ICoreWebView2_Release(page);
      page = NULL;
    }
    DestroyWindow(hwnd);
    return 0;
  case WM_DESTROY:
    PostQuitMessage(0);
    return 0;
  }
  return DefWindowProcW(hwnd, msg, w, l);
}

// Some Windows editions omit the Simplified Chinese font pack. Keep the
// launch and recovery actions readable even when no CJK font is installed.
static void selectFonts(void) {
  static const WCHAR *const families[] = {L"Microsoft YaHei UI", L"Microsoft YaHei", L"Noto Sans CJK SC",
                                          L"Source Han Sans SC", L"SimSun",          NULL};
  HDC dc = GetDC(NULL);
  LPCWSTR chosen = L"Segoe UI";
  english = TRUE;
  for (int i = 0; families[i] && dc; i++) {
    HFONT sample = CreateFontW(-17, 0, 0, 0, FW_NORMAL, 0, 0, 0, DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0,
                               families[i]);
    if (!sample)
      continue;
    HGDIOBJ before = SelectObject(dc, sample);
    WORD glyphs[4] = {0};
    DWORD n = GetGlyphIndicesW(dc, appName, 4, glyphs, GGI_MARK_NONEXISTING_GLYPHS);
    SelectObject(dc, before);
    DeleteObject(sample);
    if (n == 4 && glyphs[0] != 0xffff && glyphs[1] != 0xffff && glyphs[2] != 0xffff && glyphs[3] != 0xffff) {
      chosen = families[i];
      english = FALSE;
      break;
    }
  }
  if (dc)
    ReleaseDC(NULL, dc);
  if (english) {
    appName = L"Weiwan";
    detail = L"Opening your library...";
  }
  titleFont =
      CreateFontW(-34, 0, 0, 0, FW_BOLD, 0, 0, 0, DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, chosen);
  textFont =
      CreateFontW(-17, 0, 0, 0, FW_NORMAL, 0, 0, 0, DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, chosen);
}

int WINAPI wWinMain(HINSTANCE inst, HINSTANCE prev, PWSTR args, int show) {
  (void)prev;
  instance = inst;
  SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32);
  HANDLE lock = CreateMutexW(NULL, TRUE, L"Local\\WeiwanReader.App.v1");
  if (!lock)
    return 1;
  if (GetLastError() == ERROR_ALREADY_EXISTS) {
    HWND prior = FindWindowW(winClass, NULL);
    if (prior)
      PostMessageW(prior, WM_APP + 4, 0, 0);
    CloseHandle(lock);
    return 0;
  }
  selectFonts();
  browserOnly = !_wcsicmp(args, L"--browser");
  WCHAR local[MAX_PATH];
  if (FAILED(
          SHGetFolderPathW(NULL, CSIDL_LOCAL_APPDATA | CSIDL_FLAG_CREATE, NULL, SHGFP_TYPE_CURRENT, local)) ||
      !under(home, local, L"Weiwan") || !under(binaries, home, L"runtime-1.10.1") ||
      !under(ticketPath, home, L"window.txt")) {
    MessageBoxW(NULL, LOCAL("无法找到本机应用数据目录。", "Could not find your application data directory."),
                appName, MB_ICONERROR);
    return 1;
  }
  HRESULT co = CoInitializeEx(NULL, COINIT_APARTMENTTHREADED);
  if (FAILED(co))
    browserOnly = TRUE;
  brush = CreateSolidBrush(paper);
  WNDCLASSW wc = {0};
  wc.lpfnWndProc = events;
  wc.hInstance = inst;
  wc.hbrBackground = brush;
  wc.hIcon = LoadIconW(inst, MAKEINTRESOURCEW(1));
  wc.hCursor = LoadCursorW(NULL, IDC_ARROW);
  wc.lpszClassName = winClass;
  if (!RegisterClassW(&wc))
    return 1;
  RECT screen;
  SystemParametersInfoW(SPI_GETWORKAREA, 0, &screen, 0);
  int sw = screen.right - screen.left, sh = screen.bottom - screen.top;
  int width = min(1430, sw * 91 / 100), height = min(1020, sh * 92 / 100);
  window = CreateWindowExW(0, winClass, appName, WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN,
                           screen.left + (sw - width) / 2, screen.top + (sh - height) / 2, width, height,
                           NULL, NULL, inst, NULL);
  if (!window)
    return 1;
  spread = LoadImageW(inst, MAKEINTRESOURCEW(2), IMAGE_BITMAP, 0, 0, LR_CREATEDIBSECTION);
  opened = GetTickCount();
  if (spread && SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, &motion, 0) && motion)
    SetTimer(window, 2, 50, NULL);
  ShowWindow(window, show);
  UpdateWindow(window);
  worker = CreateThread(NULL, 0, prepare, NULL, 0, NULL);
  if (!worker)
    message(4, LOCAL("无法启动本机服务。", "Could not start your local library."));
  MSG msg;
  while (GetMessageW(&msg, NULL, 0, 0) > 0) {
    TranslateMessage(&msg);
    DispatchMessageW(&msg);
  }
  if (worker) {
    WaitForSingleObject(worker, INFINITE);
    CloseHandle(worker);
  }
  if (inputPipe)
    CloseHandle(inputPipe);
  if (child) {
    if (WaitForSingleObject(child, 5500) == WAIT_TIMEOUT)
      TerminateProcess(child, 0);
    CloseHandle(child);
  }
  DeleteFileW(ticketPath);
  if (SUCCEEDED(co))
    CoUninitialize();
  if (loader)
    FreeLibrary(loader);
  if (spread)
    DeleteObject(spread);
  DeleteObject(titleFont);
  DeleteObject(textFont);
  DeleteObject(brush);
  ReleaseMutex(lock);
  CloseHandle(lock);
  return 0;
}
