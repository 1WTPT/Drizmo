using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("Drizmo")]
[assembly: AssemblyProduct("Drizmo")]
[assembly: AssemblyDescription("Граффити-студия")]
[assembly: AssemblyVersion("1.1.0.0")]
[assembly: AssemblyFileVersion("1.1.0.1")]

internal static class Program
{
    static readonly Assembly Self = Assembly.GetExecutingAssembly();
    internal static readonly string Home = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Drizmo");

    internal static Stream Resource(string id) { return Self.GetManifestResourceStream(id); }

    static byte[] Bytes(string id)
    {
        using (var input = Resource(id))
        using (var output = new MemoryStream())
        {
            input.CopyTo(output);
            return output.ToArray();
        }
    }

    // Keep the native loader locked for reading from validation until shutdown.
    // Never overwrite or load an unexpected file in the user cache.
    static FileStream Extract(string directory, string id, string name)
    {
        var bytes = Bytes(id);
        var path = Path.Combine(directory, name);
        if (!File.Exists(path))
        {
            try
            {
                using (var output = new FileStream(path, FileMode.CreateNew, FileAccess.Write))
                    output.Write(bytes, 0, bytes.Length);
            }
            catch (IOException) { if (!File.Exists(path)) throw; }
        }
        var locked = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
        try
        {
            if (locked.Length != bytes.Length) throw new InvalidDataException(path);
            foreach (byte b in bytes)
                if (locked.ReadByte() != b) throw new InvalidDataException(path);
            return locked;
        }
        catch { locked.Dispose(); throw; }
    }

    [STAThread]
    static void Main(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try
        {
            // Managed WebView2 dependencies stay in memory, not next to the EXE.
            var libraries = new Dictionary<string, Assembly>();
            AppDomain.CurrentDomain.AssemblyResolve += delegate(object sender, ResolveEventArgs e)
            {
                Assembly value;
                return libraries.TryGetValue(e.Name, out value) ? value : null;
            };
            foreach (string id in new[] { "Core", "Forms" })
            {
                var assembly = Assembly.Load(Bytes(id));
                libraries.Add(assembly.FullName, assembly);
            }

            var runtime = Path.Combine(Home, "Runtime", "1.0.2903.40-x64");
            Directory.CreateDirectory(runtime);
            using (Extract(runtime, "License", "WEBVIEW2-LICENSE.txt")) {}
            using (Extract(runtime, "Notice", "WEBVIEW2-NOTICE.txt")) {}
            using (Extract(runtime, "Loader", "WebView2Loader.dll"))
                Run(runtime, args);
        }
        catch (Exception ex)
        {
            MessageBox.Show("Не удалось запустить Drizmo.\n\n" + ex.Message, "Drizmo",
                MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    static void Run(string runtime, string[] args)
    {
        CoreWebView2Environment.SetLoaderDllFolderPath(runtime);
        using (var window = new Studio(args)) Application.Run(window);
    }
}

internal sealed class Studio : Form
{
    [DllImport("dwmapi.dll")]
    static extern int DwmSetWindowAttribute(IntPtr window, int key, ref int value, int length);

    const string Page = "https://drizmo.invalid/";
    const string Headers = "Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\n" +
        "Content-Security-Policy: default-src 'none'; script-src 'unsafe-inline'; " +
        "style-src 'unsafe-inline'; img-src data: blob:; connect-src blob: data:; " +
        "font-src data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'\r\n";
    readonly WebView2 view;
    readonly string[] args;
    readonly HashSet<CoreWebView2DownloadOperation> transfers = new HashSet<CoreWebView2DownloadOperation>();
    CoreWebView2 core;
    bool ready, allowed, pending, waiting, fullscreen;
    DateTime lastRequest;
    Rectangle previousBounds;
    FormWindowState previousState;

    internal Studio(string[] initialArgs)
    {
        args = initialArgs;
        Text = "Drizmo";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.Manual;
        AutoScaleMode = AutoScaleMode.None;
        BackColor = Color.FromArgb(25, 26, 28);
        view = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = BackColor };
        Controls.Add(view);
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        int dark = 1;
        if (DwmSetWindowAttribute(Handle, 20, ref dark, 4) != 0)
            DwmSetWindowAttribute(Handle, 19, ref dark, 4);
    }

    protected override void OnLoad(EventArgs e)
    {
        base.OnLoad(e);
        var screen = Screen.FromControl(this).WorkingArea;
        float scale;
        using (var graphics = CreateGraphics()) scale = graphics.DpiX / 96f;
        Size frame = Size - ClientSize;
        MinimumSize = new Size(Math.Min(screen.Width, (int)(900 * scale) + frame.Width),
                               Math.Min(screen.Height, (int)(600 * scale) + frame.Height));
        bool maximize = screen.Width <= 1400 * scale || screen.Height <= 900 * scale;
        Size = maximize ? new Size(screen.Width * 9 / 10, screen.Height * 9 / 10)
                        : new Size((int)(1400 * scale), (int)(900 * scale));
        Location = new Point(screen.X + (screen.Width - Width) / 2, screen.Y + (screen.Height - Height) / 2);
        if (maximize) WindowState = FormWindowState.Maximized;
    }

    protected override async void OnShown(EventArgs e)
    {
        base.OnShown(e);
        try
        {
            var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Program.Home, "WebView"));
            if (IsDisposed) return;
            await view.EnsureCoreWebView2Async(env);
            if (IsDisposed) return;
            core = view.CoreWebView2;
            var settings = core.Settings;
            settings.AreBrowserAcceleratorKeysEnabled = false;
            settings.AreDefaultContextMenusEnabled = false;
            settings.AreDevToolsEnabled = false;
            settings.AreHostObjectsAllowed = false;
            settings.IsGeneralAutofillEnabled = false;
            settings.IsPasswordAutosaveEnabled = false;
            settings.IsStatusBarEnabled = false;
            settings.IsSwipeNavigationEnabled = false;
            settings.IsZoomControlEnabled = false;
            settings.IsPinchZoomEnabled = false;

            // Give IndexedDB a stable, secure origin without a server, open port or writable HTML.
            core.AddWebResourceRequestedFilter(Page + "*", CoreWebView2WebResourceContext.All);
            core.WebResourceRequested += (s, a) => {
                a.Response = a.Request.Uri == Page
                    ? env.CreateWebResourceResponse(Program.Resource("HTML"), 200, "OK", Headers)
                    : env.CreateWebResourceResponse(null, 404, "Not Found", "");
            };
            core.NavigationStarting += (s, a) => { a.Cancel = ready || a.Uri != Page; };
            core.NewWindowRequested += (s, a) => { a.Handled = true; };
            core.WindowCloseRequested += (s, a) => BeginInvoke(new Action(Close));
            core.PermissionRequested += (s, a) => a.State = CoreWebView2PermissionState.Deny;
            core.ContainsFullScreenElementChanged += (s, a) => Fullscreen(core.ContainsFullScreenElement);
            core.DownloadStarting += Download;
            core.WebMessageReceived += Message;
            core.NavigationCompleted += (s, a) => {
                if (ready) return;
                if (!a.IsSuccess)
                {
                    BeginInvoke(new Action(() => Fatal("Не удалось открыть редактор.")));
                    return;
                }
                ready = true;
                view.Focus();
                if (args.Length > 0) BeginInvoke(new Action(() => OpenArgument(env)));
            };
            // Chromium can discard a second export after a slow image encode. This applies
            // only to the embedded editor. Every export still requires native confirmation.
            await core.Profile.SetPermissionStateAsync(CoreWebView2PermissionKind.MultipleAutomaticDownloads,
                                                       Page, CoreWebView2PermissionState.Allow);
            if (!IsDisposed) core.Navigate(Page);
        }
        catch (WebView2RuntimeNotFoundException)
        {
            Fatal("Для Drizmo требуется Microsoft Edge WebView2 Runtime (x64).\n" +
                  "Установите Evergreen Runtime с сайта Microsoft и снова откройте Drizmo.\n\n" +
                  "https://developer.microsoft.com/microsoft-edge/webview2/");
        }
        catch (Exception ex) { Fatal("Не удалось запустить редактор.\n\n" + ex.Message); }
    }

    void Fatal(string message)
    {
        if (IsDisposed) return;
        MessageBox.Show(this, message, "Drizmo", MessageBoxButtons.OK, MessageBoxIcon.Error);
        allowed = true;
        Close();
    }

    async void OpenArgument(CoreWebView2Environment env)
    {
        try
        {
            string path = Path.GetFullPath(args[0]);
            if (!String.Equals(Path.GetExtension(path), ".drizmo", StringComparison.OrdinalIgnoreCase)
                || !File.Exists(path) || core.Source != Page) throw new IOException();
            // Only a read-only handle to the explicitly supplied project crosses the bridge.
            var handle = env.CreateWebFileSystemFileHandle(path, CoreWebView2FileSystemHandlePermission.ReadOnly);
            await core.ExecuteScriptAsync(@"
                chrome.webview.addEventListener('message', async function load(event) {
                    if (event.data !== 'drizmo-open') return;
                    chrome.webview.removeEventListener('message', load);
                    try { await window.drizmoOpenFile(await event.additionalObjects[0].getFile()); }
                    catch (error) { alert('Не удалось открыть проект. Выберите файл .drizmo в меню Drizmo.'); }
                });");
            if (!IsDisposed && core.Source == Page)
                core.PostWebMessageAsJson("\"drizmo-open\"", new List<object> { handle });
        }
        catch
        {
            if (!IsDisposed) MessageBox.Show(this, "Выберите файл .drizmo через меню проекта.", "Drizmo");
        }
    }

    void Fullscreen(bool enable)
    {
        if (fullscreen == enable) return;
        fullscreen = enable;
        if (enable)
        {
            previousState = WindowState;
            previousBounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            var screen = Screen.FromControl(this).Bounds;
            WindowState = FormWindowState.Normal;
            FormBorderStyle = FormBorderStyle.None;
            Bounds = screen;
        }
        else
        {
            FormBorderStyle = FormBorderStyle.Sizable;
            Bounds = previousBounds;
            WindowState = previousState;
        }
        view.Focus();
    }

    void Download(object sender, CoreWebView2DownloadStartingEventArgs e)
    {
        e.Handled = true;
        var transfer = e.DownloadOperation;
        if (!transfer.Uri.StartsWith("blob:" + Page, StringComparison.Ordinal) || core.Source != Page)
        {
            e.Cancel = true;
            return;
        }
        var deferral = e.GetDeferral();
        transfers.Add(transfer);
        // WebView2 callbacks do not support nested message loops. Defer the modal dialog.
        BeginInvoke(new Action(() => {
            var result = "cancelled";
            string name = Path.GetFileName(e.ResultFilePath);
            bool started = false;
            try
            {
                var ext = Path.GetExtension(name).ToLowerInvariant();
                if (ext != ".drizmo" && ext != ".png" && ext != ".jpg" && ext != ".jpeg" && ext != ".webp")
                    throw new InvalidDataException();
                using (var dialog = new SaveFileDialog())
                {
                    dialog.Title = ext == ".drizmo" ? "Сохранить проект" : "Экспортировать рисунок";
                    dialog.FileName = name;
                    dialog.DefaultExt = ext.Substring(1);
                    dialog.AddExtension = true;
                    dialog.OverwritePrompt = true;
                    dialog.RestoreDirectory = true;
                    dialog.Filter = (ext == ".drizmo" ? "Проект Drizmo" : ext.Substring(1).ToUpperInvariant())
                        + " (*" + ext + ")|*" + ext;
                    if (dialog.ShowDialog(this) == DialogResult.OK)
                    {
                        e.ResultFilePath = dialog.FileName;
                        transfer.StateChanged += DownloadChanged;
                        started = true;
                    }
                }
            }
            catch { result = "failed"; }
            finally
            {
                e.Cancel = !started;
                deferral.Complete();
                if (!started) Finished(transfer, result, name);
            }
        }));
    }

    void DownloadChanged(object sender, object args)
    {
        var transfer = (CoreWebView2DownloadOperation)sender;
        if (transfer.State == CoreWebView2DownloadState.InProgress) return;
        transfer.StateChanged -= DownloadChanged;
        Finished(transfer, transfer.State == CoreWebView2DownloadState.Completed ? "saved" : "failed",
                 Path.GetFileName(transfer.ResultFilePath));
    }

    void Finished(CoreWebView2DownloadOperation transfer, string status, string name)
    {
        transfers.Remove(transfer);
        if (IsDisposed) return;
        core.PostWebMessageAsJson(new JavaScriptSerializer().Serialize(new {
            type = "drizmo-download", status = status, name = name
        }));
        if (status != "saved") pending = false;
        if (pending && transfers.Count == 0)
        {
            pending = false;
            BeginInvoke(new Action(Close));
        }
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        base.OnFormClosing(e);
        if (allowed || !ready || e.CloseReason == CloseReason.WindowsShutDown) return;
        e.Cancel = true;
        if (transfers.Count > 0) { pending = true; return; }
        if (waiting)
        {
            if ((DateTime.UtcNow - lastRequest).TotalSeconds >= 12) AskForceClose();
            return;
        }
        waiting = true;
        lastRequest = DateTime.UtcNow;
        BeginInvoke(new Action(RequestClose));
    }

    async void RequestClose()
    {
        try
        {
            var result = await core.ExecuteScriptAsync(@"
                void (async () => {
                    try {
                        const ok = !window.drizmoBeforeClose || await window.drizmoBeforeClose();
                        chrome.webview.postMessage(ok === true ? 'drizmo-close' : 'drizmo-stay');
                    } catch (error) { chrome.webview.postMessage('drizmo-error'); }
                })();
                true;");
            if (result != "true" && waiting && !IsDisposed) AskForceClose();
        }
        catch { if (waiting && !IsDisposed) AskForceClose(); }
    }

    void Message(object sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!waiting || e.Source != Page) return;
        var message = e.WebMessageAsJson;
        if (message == "\"drizmo-stay\"") waiting = false;
        else if (message == "\"drizmo-error\"") BeginInvoke(new Action(AskForceClose));
        else if (message == "\"drizmo-close\"")
        {
            waiting = false;
            if (transfers.Count > 0) { pending = true; return; }
            allowed = true;
            BeginInvoke(new Action(Close));
        }
    }

    void AskForceClose()
    {
        waiting = false;
        if (MessageBox.Show(this, "Не удалось подтвердить сохранение черновика. Закрыть Drizmo без сохранения?",
            "Drizmo", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2)
            == DialogResult.Yes)
        {
            allowed = true;
            BeginInvoke(new Action(Close));
        }
    }
}
