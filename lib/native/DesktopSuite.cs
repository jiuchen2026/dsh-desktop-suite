// dsh-desktop-suite · DesktopSuite.cs
// 预编译的 Win32 / UIA 热路径(由 lib/native/build.ps1 编译成 DesktopSuite.dll)。
// 没有 DLL 时 PowerShell 脚本会用 Add-Type 从本文件现场编译兜底,功能一样。
// 只依赖 .NET Framework 4.x 与 Windows 自带的 UIAutomationClient / UIAutomationTypes / WindowsBase。

using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Diagnostics;
using System.Windows.Automation;

namespace DS {
  public struct RECT { public int L, T, R, B; }
  public struct POINT { public int X, Y; }
  public delegate bool EnumProc(IntPtr h, IntPtr l);

  public class WinInfo {
    public long hwnd { get; set; }
    public string title { get; set; }
    public string rect { get; set; }
    public uint pid { get; set; }
    public string process { get; set; }
    public bool iconic { get; set; }
    public bool foreground { get; set; }
  }

  // ── 当前桌面:窗口枚举、PostMessage、鼠标键盘、剪贴板 ──
  public static class Dsk {
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
    public const int SW_RESTORE = 9;
    [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, UIntPtr e);

    // ── DPI awareness(0.12.3):非 aware 进程的 SetCursorPos/mouse_event/GetWindowRect 坐标
    // 被系统按缩放系数(如 1.5x)虚拟化,点击/截图矩形整体偏移。Per-Monitor V2 声明后全部转物理坐标。
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    static readonly IntPtr DPI_AWARE_PER_MONITOR_V2 = new IntPtr(-4);
    public static void SetDpiAware() {
      try { if (!SetProcessDpiAwarenessContext(DPI_AWARE_PER_MONITOR_V2)) SetProcessDPIAware(); } catch { try { SetProcessDPIAware(); } catch { } }
    }
    public const uint LEFTDOWN = 0x02, LEFTUP = 0x04, WHEEL = 0x0800, KEYUP = 0x02;
    [DllImport("user32.dll", SetLastError=true)] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
    [DllImport("user32.dll")] public static extern bool ScreenToClient(IntPtr h, ref POINT p);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessageTimeout(IntPtr h, uint msg, IntPtr w, string l, uint flags, uint timeout, out IntPtr result);
    [DllImport("user32.dll")] public static extern bool OpenClipboard(IntPtr h);
    [DllImport("user32.dll")] public static extern bool EmptyClipboard();
    [DllImport("user32.dll")] public static extern IntPtr SetClipboardData(uint fmt, IntPtr data);
    [DllImport("user32.dll")] public static extern bool CloseClipboard();
    [DllImport("kernel32.dll")] public static extern IntPtr GlobalAlloc(uint flags, UIntPtr bytes);
    [DllImport("kernel32.dll")] public static extern IntPtr GlobalLock(IntPtr h);
    [DllImport("kernel32.dll")] public static extern bool GlobalUnlock(IntPtr h);
    public const uint CF_UNICODETEXT = 13, GMEM_MOVEABLE = 0x0002;
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int val, int size);

    // 窗口枚举整个在 C# 里跑,不再每个窗口回调进 PowerShell/起 Get-Process
    // pid→进程名缓存:进程名基本不变,枚举里重复 pid 不再逐个查(原实现每窗一次
    // Process.GetProcessById,15 个窗口就要 ~190ms,是 list_windows 的最大开销)。
    static Dictionary<int, string> _procNameCache = new Dictionary<int, string>();
    static string ProcNameCached(int pid) {
      lock (_procNameCache) {
        string name;
        if (_procNameCache.TryGetValue(pid, out name)) return name;
        try { name = Process.GetProcessById(pid).ProcessName; } catch { name = ""; }
        if (_procNameCache.Count > 1024) _procNameCache.Clear();
        _procNameCache[pid] = name;
        return name;
      }
    }
    public static List<WinInfo> ListWindows() {
      var list = new List<WinInfo>();
      IntPtr fg = GetForegroundWindow();
      EnumWindows((h, l) => {
        if (!IsWindowVisible(h)) return true;
        int cloaked = 0;
        try { DwmGetWindowAttribute(h, 14, out cloaked, 4); } catch { }
        if (cloaked != 0) return true;
        var sb = new StringBuilder(512);
        GetWindowText(h, sb, 512);
        string t = sb.ToString();
        if (string.IsNullOrEmpty(t)) return true;
        RECT r;
        GetWindowRect(h, out r);
        uint wp = 0;
        GetWindowThreadProcessId(h, out wp);
        string pn = "";
        pn = ProcNameCached((int)wp);
        // 系统壳/悬浮窗口是噪声:列出只会干扰 agent 判断
        if (System.Text.RegularExpressions.Regex.IsMatch(pn, @"^(NVIDIA (Overlay|Share)|TextInputHost|ShellExperienceHost|StartMenuExperienceHost|SearchHost|LockApp|MSCTFIME UI|Default IME)$", System.Text.RegularExpressions.RegexOptions.IgnoreCase)) return true;
        list.Add(new WinInfo {
          hwnd = h.ToInt64(), title = t,
          rect = r.L + "," + r.T + "," + (r.R - r.L) + "x" + (r.B - r.T),
          pid = wp, process = pn, iconic = IsIconic(h), foreground = h == fg
        });
        return true;
      }, IntPtr.Zero);
      return list;
    }

    // 遮挡检测:取窗口中心点,WindowFromPoint 返回的不是自己即被盖住
    public static bool Occluded(IntPtr hwnd) {
      RECT r;
      if (!GetWindowRect(hwnd, out r)) return false;
      IntPtr pt = WindowFromPoint(new Point { X = (r.L + r.R) / 2, Y = (r.T + r.B) / 2 });
      if (pt == IntPtr.Zero || pt == hwnd) return false;
      IntPtr owner = GetWindow(pt, 4);
      return owner != hwnd;
    }
    [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Point pt);
    [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr hWnd, uint cmd);
    [StructLayout(LayoutKind.Sequential)] public struct Point { public int X, Y; }
  }

  // ── 隐藏桌面:创建/打开桌面、在指定桌面起进程 ──
  public static class Hid {
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
    public struct STARTUPINFO {
      public int cb; public string lpReserved; public string lpDesktop; public string lpTitle;
      public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
      public short wShowWindow, cbReserved2; public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
    }
    [StructLayout(LayoutKind.Sequential)] public struct PI { public IntPtr hProcess, hThread; public int dwProcessId, dwThreadId; }
    // 回调参数必须显式 LPWStr/Unicode:默认按 ANSI 封送会把桌面名截成首字母(Default→D,dsh-work→d)
    [UnmanagedFunctionPointer(CallingConvention.StdCall, CharSet=CharSet.Unicode)]
    public delegate bool EnumDeskProc([MarshalAs(UnmanagedType.LPWStr)] string name, IntPtr l);
    [DllImport("user32.dll", CharSet=CharSet.Unicode, SetLastError=true)] public static extern IntPtr CreateDesktop(string name, IntPtr dev, IntPtr dm, int flags, uint access, IntPtr sa);
    [DllImport("user32.dll", CharSet=CharSet.Unicode, SetLastError=true)] public static extern IntPtr OpenDesktop(string name, int flags, bool inherit, uint access);
    [DllImport("user32.dll", SetLastError=true)] public static extern bool CloseDesktop(IntPtr h);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] public static extern bool CreateProcess(string app, StringBuilder cmd, IntPtr pa, IntPtr ta, bool inherit, uint flags, IntPtr env, string cwd, ref STARTUPINFO si, out PI pi);
    [DllImport("kernel32.dll")] public static extern uint WaitForSingleObject(IntPtr h, uint ms);
    [DllImport("kernel32.dll")] public static extern bool GetExitCodeProcess(IntPtr h, out uint code);
    [DllImport("kernel32.dll")] public static extern bool TerminateProcess(IntPtr h, uint code);
    [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] public static extern IntPtr CreateFile(string name, uint access, uint share, IntPtr sa, uint disp, uint flags, IntPtr template);
    [DllImport("kernel32.dll")] public static extern bool SetHandleInformation(IntPtr h, uint mask, uint flags);
    [DllImport("kernel32.dll")] public static extern IntPtr GetStdHandle(int nStdHandle);
    [DllImport("user32.dll")] public static extern IntPtr GetProcessWindowStation();
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern bool EnumDesktops(IntPtr h, EnumDeskProc cb, IntPtr l);
    public const uint ACCESS = 0x10000000;
    public const uint INFINITE = 0xFFFFFFFF;

    public static IntPtr Ensure(string name, bool create) {
      IntPtr h = OpenDesktop(name, 0, false, ACCESS);
      if (h != IntPtr.Zero || !create) return h;
      return CreateDesktop(name, IntPtr.Zero, IntPtr.Zero, 0, ACCESS, IntPtr.Zero);
    }
    public static PI Spawn(string desk, string exe, string cmd, string cwd, bool redirect, string outPath, string errPath) {
      if (string.IsNullOrEmpty(exe)) exe = null;
      if (string.IsNullOrEmpty(cwd)) cwd = null;
      IntPtr hIn = IntPtr.Zero, hOut = IntPtr.Zero, hErr = IntPtr.Zero;
      STARTUPINFO si = new STARTUPINFO(); si.cb = Marshal.SizeOf(typeof(STARTUPINFO)); si.lpDesktop = desk;
      if (redirect) {
        // STARTF_USESTDHANDLES 要求三个句柄都有效:缺 stdin 时 powershell 等控制台子进程会启动即退
        hIn = CreateFile("NUL", 0x80000000, 7, IntPtr.Zero, 3, 0x80, IntPtr.Zero);
        hOut = CreateFile(outPath, 0x40000000, 7, IntPtr.Zero, 2, 0x80, IntPtr.Zero);
        hErr = CreateFile(errPath, 0x40000000, 7, IntPtr.Zero, 2, 0x80, IntPtr.Zero);
        if (hIn == new IntPtr(-1) || hOut == new IntPtr(-1) || hErr == new IntPtr(-1)) throw new Exception("CreateFile failed " + Marshal.GetLastWin32Error());
        SetHandleInformation(hIn, 1, 1); SetHandleInformation(hOut, 1, 1); SetHandleInformation(hErr, 1, 1);
        si.dwFlags = 0x100; si.hStdInput = hIn; si.hStdOutput = hOut; si.hStdError = hErr;
      }
      PI pi; var sb = new StringBuilder(cmd);
      // 不重定向时沿用原型的 flags=0(带 console):CREATE_NO_WINDOW / DETACHED 会让
      // powershell -STA WinForms 等程序启动即退;管道由调用方 stdio:ignore + resultFile 解耦
      uint flags = redirect ? 0x08000000u : 0u;
      bool ok = CreateProcess(exe, sb, IntPtr.Zero, IntPtr.Zero, redirect, flags, IntPtr.Zero, cwd, ref si, out pi);
      if (hIn != IntPtr.Zero) CloseHandle(hIn);
      if (hOut != IntPtr.Zero) CloseHandle(hOut);
      if (hErr != IntPtr.Zero) CloseHandle(hErr);
      if (!ok) throw new Exception("CreateProcess failed " + Marshal.GetLastWin32Error());
      return pi;
    }

    // 隐藏桌面常驻 worker:把它自己的 stdin/stdout/stderr 直接交给子进程继承,
    // 等于把 Node 的逐行 JSON 管道原样接到隐藏桌面里的 act.ps1 -Worker 上。
    // hidden.ps1 自己只负责等这个 worker 退出(worker 退 → 桌面句柄放开)。
    public static PI SpawnInheritStdio(string desk, string cmd, string cwd) {
      if (string.IsNullOrEmpty(cwd)) cwd = null;
      STARTUPINFO si = new STARTUPINFO(); si.cb = Marshal.SizeOf(typeof(STARTUPINFO)); si.lpDesktop = desk;
      si.dwFlags = 0x100;
      si.hStdInput = GetStdHandle(-10);
      si.hStdOutput = GetStdHandle(-11);
      si.hStdError = GetStdHandle(-12);
      PI pi; var sb = new StringBuilder(cmd);
      bool ok = CreateProcess(null, sb, IntPtr.Zero, IntPtr.Zero, true, 0, IntPtr.Zero, cwd, ref si, out pi);
      if (!ok) throw new Exception("CreateProcess failed " + Marshal.GetLastWin32Error());
      return pi;
    }

    public static List<string> Desktops() {
      var o = new List<string>();
      EnumDesktops(GetProcessWindowStation(), (n, l) => { o.Add(n); return true; }, IntPtr.Zero);
      return o;
    }
  }

  // ── UIA 控件树:整棵遍历在 C# 里完成,不再每个节点回调 PowerShell ──
  public class UiaNode {
    public string @ref { get; set; }
    public string name { get; set; }
    public string type { get; set; }
    public string rect { get; set; }
    public string patterns { get; set; }
    public bool off { get; set; }
    public bool enabled { get; set; }
    public bool focusable { get; set; }
  }

  public class TreeResult {
    public bool ok { get; set; }
    public string error { get; set; }
    public string window { get; set; }
    public long hwnd { get; set; }
    public int count { get; set; }
    public List<UiaNode> nodes { get; set; }
  }

  public static class Uia {
    // 1.2.12:窗口与 ref 元素的跨调用缓存(借鉴玖旋面板 listTabsCached 的思路——缓存值 + 活性校验,失效自动重建)。
    // UIA 元素引用是运行时对象引用:界面改版后引用仍然活着时,读到的 Name/位置自动是新值,
    // 所以缓存键命中且引用未死就放心用;引用死了(ElementNotAvailable)才剔除重找。
    private static readonly System.Collections.Generic.Dictionary<string, AutomationElement> WinCache =
      new System.Collections.Generic.Dictionary<string, AutomationElement>();
    private static readonly System.Collections.Generic.Dictionary<string, AutomationElement> ElCache =
      new System.Collections.Generic.Dictionary<string, AutomationElement>();

    private static AutomationElement FindWindowFresh(string substr) {
      AutomationElement root = AutomationElement.RootElement;
      Condition cond = new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Window);
      AutomationElementCollection wins = root.FindAll(TreeScope.Children, cond);
      string needle = substr.ToLower();
      foreach (AutomationElement w in wins) {
        string wn = null;
        try { wn = w.Current.Name; } catch { }
        if (!string.IsNullOrEmpty(wn) && wn.ToLower().Contains(needle)) return w;
      }
      return null;
    }

    private static AutomationElement GetWindowCached(string substr, out string error) {
      error = null;
      AutomationElement w;
      if (WinCache.TryGetValue(substr, out w)) {
        bool alive = false;
        try { alive = !string.IsNullOrEmpty(w.Current.Name); } catch { }
        if (alive) return w;
        WinCache.Remove(substr);
      }
      w = FindWindowFresh(substr);
      if (w == null) { error = "没找到标题含「" + substr + "」的窗口"; return null; }
      if (WinCache.Count > 32) WinCache.Clear();
      WinCache[substr] = w;
      return w;
    }

    // 1.2.11:按 tree 的 ref 路径找元素——用与 Tree 完全相同的 CacheRequest 读法,
    // 保证孩子数和 tree 输出一致(PS 侧无缓存 FindAll 在深层会少孩子,ref 必断,这是 tree 深了点不到的老毛病)。
    public static AutomationElement FindElByRef(string substr, string refPath, out string error) {
      error = null;
      try {
        string cacheKey = substr + "|" + refPath;
        AutomationElement cached;
        if (ElCache.TryGetValue(cacheKey, out cached)) {
          bool alive = false;
          try { var cn = cached.Cached.Name; alive = true; } catch { }
          if (alive) return cached;
          ElCache.Remove(cacheKey);
        }
        AutomationElement target = GetWindowCached(substr, out error);
        if (target == null) return null;
        if (string.IsNullOrEmpty(refPath)) return target;
        AutomationElement el = target;
        var cr = new CacheRequest();
        cr.TreeScope = TreeScope.Element | TreeScope.Children;
        cr.Add(AutomationElement.NameProperty);
        cr.Add(AutomationElement.ControlTypeProperty);
        cr.Add(AutomationElement.BoundingRectangleProperty);
        cr.TreeFilter = System.Windows.Automation.Condition.TrueCondition;
        using (cr.Activate()) {
          foreach (string seg in refPath.Split('.')) {
            int idx;
            if (!int.TryParse(seg, out idx) || idx < 1) { error = "ref「" + refPath + "」格式不对"; return null; }
            AutomationElementCollection kids = el.FindAll(TreeScope.Children, Condition.TrueCondition);
            if (idx > kids.Count) { error = "ref「" + refPath + "」已过期(界面变了),请重新 tree"; return null; }
            el = kids[idx - 1];
          }
        }
        if (ElCache.Count > 64) ElCache.Clear();
        ElCache[cacheKey] = el;
        return el;
      } catch (Exception ex) { error = ex.Message; return null; }
    }

    public static TreeResult Tree(string substr, int maxDepth, int maxNodes, string query) {
      TreeResult result = new TreeResult();
      result.nodes = new List<UiaNode>();
      try {
        string terr = null;
        AutomationElement target = GetWindowCached(substr, out terr);
        if (target == null) {
          result.error = terr;
          return result;
        }
        string q = string.IsNullOrEmpty(query) ? null : query.ToLower();
        var cr = new CacheRequest();
        cr.TreeScope = TreeScope.Element | TreeScope.Children;
        cr.Add(AutomationElement.NameProperty);
        cr.Add(AutomationElement.ControlTypeProperty);
        cr.Add(AutomationElement.BoundingRectangleProperty);
        cr.Add(AutomationElement.IsOffscreenProperty);
        cr.Add(AutomationElement.IsEnabledProperty);
        cr.Add(AutomationElement.AutomationIdProperty);
        cr.Add(AutomationElement.IsInvokePatternAvailableProperty);
        cr.Add(AutomationElement.IsValuePatternAvailableProperty);
        cr.Add(AutomationElement.IsTogglePatternAvailableProperty);
        cr.Add(AutomationElement.IsExpandCollapsePatternAvailableProperty);
        cr.Add(InvokePattern.Pattern);
        cr.Add(ValuePattern.Pattern);
        cr.Add(TogglePattern.Pattern);
        cr.Add(ExpandCollapsePattern.Pattern);
        cr.Add(ScrollItemPattern.Pattern);
        cr.TreeFilter = System.Windows.Automation.Condition.TrueCondition;
        using (cr.Activate()) {
        Walk(target, 1, "", maxDepth, maxNodes, q, result.nodes);
        }
        result.window = target.Current.Name;
        result.hwnd = new IntPtr(target.Current.NativeWindowHandle).ToInt64();
        result.count = result.nodes.Count;
        result.ok = true;
      } catch (Exception ex) {
        result.error = ex.Message;
      }
      return result;
    }

    private static void Walk(AutomationElement el, int depth, string prefix, int maxDepth, int maxNodes, string query, List<UiaNode> rows) {
      if (depth > maxDepth || rows.Count >= maxNodes) return;
      AutomationElementCollection kids;
      try { kids = el.FindAll(TreeScope.Children, Condition.TrueCondition); }
      catch { return; }
      int i = 0;
      foreach (AutomationElement k in kids) {
        i++;
        if (rows.Count >= maxNodes) return;
        AutomationElement.AutomationElementInformation c;
        try { c = k.Cached; } catch { continue; }
        System.Windows.Rect r;
        try { r = c.BoundingRectangle; } catch { r = System.Windows.Rect.Empty; }
        string rf = prefix.Length == 0 ? i.ToString() : prefix + "." + i;
        bool hit = true;
        if (query != null) {
          string kn = c.Name;
          hit = !string.IsNullOrEmpty(kn) && kn.ToLower().Contains(query);
        }
        if (hit) {
          string rectStr = "";
          if (!r.IsEmpty) rectStr = string.Format("{0},{1},{2}x{3}", (int)r.X, (int)r.Y, (int)r.Width, (int)r.Height);
          string pats = "";
          try {
            AutomationPattern[] pl = k.GetSupportedPatterns();
            if (pl != null && pl.Length > 0) {
              var names = new List<string>();
              foreach (AutomationPattern pp in pl) {
                string pn = pp.ProgrammaticName ?? "";
                const string suffix = "PatternIdentifiers.Pattern";
                if (pn.EndsWith(suffix)) pn = pn.Substring(0, pn.Length - suffix.Length);
                names.Add(pn);
              }
              pats = string.Join(",", names.ToArray());
            }
          } catch { }
          UiaNode node = new UiaNode();
          node.@ref = rf;
          try { node.name = c.Name; } catch { node.name = ""; }
          try {
            string tn = c.ControlType.ProgrammaticName ?? "";
            node.type = tn.Replace("ControlType.", "");
          } catch { node.type = ""; }
          node.rect = rectStr;
          node.patterns = pats;
          try { node.off = c.IsOffscreen; } catch { }
          try { node.enabled = c.IsEnabled; } catch { }
          try { node.focusable = c.IsKeyboardFocusable; } catch { }
          rows.Add(node);
        }
        Walk(k, depth + 1, rf, maxDepth, maxNodes, query, rows);
      }
    }

    // ── 元素属性变化事件:订阅 UIA PropertyChanged,系统推送,阻塞等第一个命中 ──
    // 比 Node 侧轮询(watch)省:无 1s 往返;唤醒只发「属性名+新值」一行文字,不发截图。
    // 事件回调跑在 UIA 的线程池线程,不能碰 PowerShell runspace——所以订阅必须落在 C#,
    // 回调里只写静态字段 + Set 事件,主循环在 EvWait 里收。
    static object _evLock = new object();
    static System.Threading.AutoResetEvent _evHit = new System.Threading.AutoResetEvent(false);
    static string _evProp = "", _evTo = "", _evControl = "";
    class EvWatcher {
      public AutomationPropertyChangedEventHandler Self;  // Remove 要传同一个 delegate 实例
      public AutomationProperty[] Props;
      public string[] Names;
      public void OnChanged(object sender, AutomationPropertyChangedEventArgs e) {
        string ctl = "";
        try { ctl = ((AutomationElement)sender).Current.Name; } catch { }
        string prop = "";
        for (int i = 0; i < Props.Length; i++) { if (ReferenceEquals(Props[i], e.Property)) { prop = Names[i]; break; } }
        if (prop == "") { try { prop = e.Property.ProgrammaticName ?? ""; } catch { prop = ""; } }
        lock (_evLock) {
          _evProp = prop;
          _evTo = e.NewValue == null ? "" : e.NewValue.ToString();
          _evControl = ctl;
        }
        _evHit.Set();
      }
    }
    // 返回 "hit"+分隔符+prop+分隔符+to+分隔符+control,或 "timeout"/"stopped"。
    // 分隔符用 \x1f(单元分隔符),文本里几乎不会出现,PS 侧 -split [char]31 还原。
    //
    // 双路订阅:UIA PropertyChanged 在部分机器上对 Win32 控件不转发(实测本机 EDIT 文本变了
    // 却不触发)——所以同时挂一层 Win32 SetWinEventHook(NAMECHANGE/STATECHANGE/VALUECHANGE),
    // 该通道不依赖 UIA provider 健康度,实测同一变化能收到。win-event 命中时 prop 记 "*",
    // to 带全部订阅属性的现值(k=v;…),PS 侧与订阅前快照对比找变了的那个。
    delegate void WinEventDelegate(IntPtr hHook, uint eId, IntPtr hwnd, int idObject, int idChild, uint thread, uint time);
    [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint eventMin, uint eventMax, IntPtr hmodWinEventProc, WinEventDelegate lpfnWinEventProc, uint idProcess, uint idThread, uint dwFlags);
    [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr hWinEventHook);
    // OUTOFCONTEXT 的 win-event 回调以 posted 消息投递到设置 hook 的线程,该线程必须泵消息;
    // 等待循环里手动 PeekMessage+Dispatch,不赌调用方线程是不是 STA
    [StructLayout(LayoutKind.Sequential)] struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public int ptX; public int ptY; }
    [DllImport("user32.dll")] static extern bool PeekMessage(out MSG m, IntPtr w, uint mn, uint mx, uint remove);
    [DllImport("user32.dll")] static extern bool TranslateMessage(ref MSG m);
    [DllImport("user32.dll")] static extern IntPtr DispatchMessage(ref MSG m);
    static void Pump() {
      MSG m;
      while (PeekMessage(out m, IntPtr.Zero, 0, 0, 1)) { TranslateMessage(ref m); DispatchMessage(ref m); }
    }
    static WinEventDelegate _weDel;
    static IntPtr _weHook;
    static IntPtr _weTargetHwnd;
    static void OnWinEvent(IntPtr h, uint eId, IntPtr hwnd, int idObj, int idChild, uint th, uint time) {
      // 只按 hwnd 过滤,不看 idObj:本机退化 UIA 下 EDIT 的 VALUECHANGE 实测带非 0/-9 的 idObj,
      // 过滤它会把命中全滤掉;hwnd 对上目标元素就够了
      if (_weTargetHwnd != IntPtr.Zero && hwnd == _weTargetHwnd) {  // 目标无 HWND(=0)时整路关闭,防 hwnd=0 的事件误命中
        lock (_evLock) { _evProp = "*"; }  // "*" = win-event 命中,主循环据此走回读分支
        _evHit.Set();
      }
    }
    // 读单个属性现值;win-event 命中后回读用(值不在事件里)
    public static string ReadProp(AutomationElement el, string prop) {
      try {
        if (prop == "Name") { var v = el.Current.Name; return v ?? ""; }
        if (prop == "IsOffscreen") return el.Current.IsOffscreen.ToString();
        if (prop == "Value") { ValuePattern vp = el.GetCurrentPattern(ValuePattern.Pattern) as ValuePattern; if (vp != null) return vp.Current.Value; }
        if (prop == "ToggleState") { TogglePattern tp = el.GetCurrentPattern(TogglePattern.Pattern) as TogglePattern; if (tp != null) return tp.Current.ToggleState.ToString(); }
        if (prop == "RangeValue") { RangeValuePattern rp = el.GetCurrentPattern(RangeValuePattern.Pattern) as RangeValuePattern; if (rp != null) return rp.Current.Value.ToString(); }
      } catch { }
      return "(不可读)";
    }
    static string CtlName(AutomationElement el) { try { var n = el.Current.Name; return n ?? ""; } catch { return ""; } }
    public static string EvWait(AutomationElement el, AutomationProperty[] props, string[] names, int timeoutMs, string stopFile) {
      var w = new EvWatcher { Props = props, Names = names };
      w.Self = new AutomationPropertyChangedEventHandler(w.OnChanged);
      lock (_evLock) { _evProp = ""; _evTo = ""; _evControl = ""; }
      _evHit.Reset();
      IntPtr elHwnd = IntPtr.Zero;
      try { elHwnd = (IntPtr)el.Current.NativeWindowHandle; } catch { }
      _weTargetHwnd = elHwnd;
      _weDel = new WinEventDelegate(OnWinEvent);
      _weHook = SetWinEventHook(0x800C, 0x800E, IntPtr.Zero, _weDel, 0, 0, 0);  // NAMECHANGE..VALUECHANGE
      Automation.AddAutomationPropertyChangedEventHandler(el, TreeScope.Element, w.Self, props);
      try {
        var sw = Stopwatch.StartNew();
        string sep = ((char)31).ToString();
        while (true) {
          // Sleep+非阻塞查,不用 WaitOne(带超时阻塞):win-event 回调靠设置线程泵消息,
          // STA 上 Thread.Sleep 与探针脚本(Start-Sleep,实测能收到回调)行为一致
          System.Threading.Thread.Sleep(50);
          Pump();  // 派发 win-event 回调消息
          if (_evHit.WaitOne(0)) {
            lock (_evLock) {
              if (_evProp == "*") {
                // win-event 命中:回读全部订阅属性现值,PS 侧对比快照找变化
                string vals = "";
                for (int i = 0; i < names.Length; i++) vals += names[i] + "=" + ReadProp(el, names[i]) + ";";
                return "hit" + sep + "*" + sep + vals + sep + CtlName(el);
              }
              return "hit" + sep + _evProp + sep + _evTo + sep + _evControl;
            }
          }
          if (!string.IsNullOrEmpty(stopFile) && System.IO.File.Exists(stopFile)) return "stopped";
          if (sw.ElapsedMilliseconds > timeoutMs) return "timeout";
        }
      } finally {
        if (_weHook != IntPtr.Zero) { try { UnhookWinEvent(_weHook); } catch { } _weHook = IntPtr.Zero; }
        try { Automation.RemoveAutomationPropertyChangedEventHandler(el, w.Self); } catch { }
      }
    }
  }
}
