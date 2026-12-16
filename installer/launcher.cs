// PortalStone.exe: runs the app in the background for the signed-in user, with no console window,
// and starts it again whenever it exits (which is also how a self-update takes effect).
//
//   PortalStone.exe           run (what the sign-in entry does)
//   PortalStone.exe --open    run if needed, then open the page (the Start menu and desktop shortcuts)
//   PortalStone.exe --stop    stop the running copy (setup and uninstall)
//
// Built with the C# compiler that ships with Windows (see scripts/build-installer.mjs), so it must
// stay within C# 5. It reads install.json beside itself, which setup writes.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

static class Launcher
{
    static string home;
    static string logFile;
    static readonly object logLock = new object();

    static int Main(string[] args)
    {
        home = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
        bool open = Array.IndexOf(args, "--open") >= 0;
        bool stop = Array.IndexOf(args, "--stop") >= 0;

        // Named per install folder, so a test copy never talks to the real one.
        string id = "PortalStone-" + Hash(home.ToLowerInvariant());
        bool first;
        using (var mutex = new Mutex(true, "Local\\" + id, out first))
        using (var quit = new EventWaitHandle(false, EventResetMode.ManualReset, "Local\\" + id + "-stop"))
        {
            if (stop)
            {
                if (first) return 0;
                quit.Set();
                try { if (!mutex.WaitOne(30000)) return 1; }
                catch (AbandonedMutexException) { }
                return 0;
            }

            var config = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(
                File.ReadAllText(Path.Combine(home, "install.json")));
            int port = Convert.ToInt32(config["port"]);
            string url = "http://127.0.0.1:" + port + "/";

            if (!first)
            {
                if (open) Process.Start(url);
                return 0;
            }

            quit.Reset();
            string logs = Path.Combine((string)config["data"], "logs");
            Directory.CreateDirectory(logs);
            logFile = Path.Combine(logs, "portalstone.log");

            if (open)
            {
                var opener = new Thread(() => OpenWhenUp(url));
                opener.IsBackground = true;
                opener.Start();
            }

            Supervise(config, port, quit);
            return 0;
        }
    }

    static void Supervise(Dictionary<string, object> config, int port, EventWaitHandle quit)
    {
        int delay = 2;
        while (!quit.WaitOne(0))
        {
            var started = DateTime.UtcNow;
            try
            {
                using (var app = Start(config, port))
                using (var exited = new ManualResetEvent(false))
                {
                    // The process handle, not WaitForExit(): that also waits for the output pipes,
                    // which a running updater can hold open.
                    app.EnableRaisingEvents = true;
                    app.Exited += (s, e) => exited.Set();
                    if (app.HasExited) exited.Set();

                    if (WaitHandle.WaitAny(new WaitHandle[] { quit, exited }) == 0)
                    {
                        try { app.Kill(); app.WaitForExit(10000); }
                        catch (InvalidOperationException) { }
                        return;
                    }
                    Log("app exited with code " + app.ExitCode);
                }
            }
            catch (Exception e)
            {
                Log("could not start the app: " + e.Message);
            }

            // Quick restart normally; back off, up to two minutes, while it keeps dying young.
            delay = (DateTime.UtcNow - started).TotalSeconds > 60 ? 2 : Math.Min(delay * 2, 120);
            quit.WaitOne(delay * 1000);
        }
    }

    static Process Start(Dictionary<string, object> config, int port)
    {
        var arguments = Quote(Path.Combine(home, "portalstone.mjs"))
            + " --port " + port
            + " --db " + Quote((string)config["db"]);
        object wow;
        if (config.TryGetValue("wow", out wow) && !string.IsNullOrEmpty(wow as string))
            arguments += " --install " + Quote((string)wow);

        var info = new ProcessStartInfo(Path.Combine(home, "runtime", "node.exe"), arguments);
        info.WorkingDirectory = home;
        info.UseShellExecute = false;
        info.CreateNoWindow = true;
        info.RedirectStandardOutput = true;
        info.RedirectStandardError = true;
        info.StandardOutputEncoding = Encoding.UTF8;
        info.StandardErrorEncoding = Encoding.UTF8;

        var app = new Process();
        app.StartInfo = info;
        app.OutputDataReceived += (s, e) => Log(e.Data);
        app.ErrorDataReceived += (s, e) => Log(e.Data);
        app.Start();
        app.BeginOutputReadLine();
        app.BeginErrorReadLine();
        return app;
    }

    // A trailing backslash would escape the closing quote.
    static string Quote(string value)
    {
        return "\"" + value.TrimEnd('\\') + "\"";
    }

    static void Log(string line)
    {
        if (line == null) return;
        lock (logLock)
        {
            try
            {
                var file = new FileInfo(logFile);
                if (file.Exists && file.Length > 5 * 1024 * 1024)
                {
                    File.Delete(logFile + ".1");
                    File.Move(logFile, logFile + ".1");
                }
                File.AppendAllText(logFile, DateTime.Now.ToString("s") + " " + line + Environment.NewLine);
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
    }

    static void OpenWhenUp(string url)
    {
        for (int i = 0; i < 60; i++)
        {
            try
            {
                var request = (HttpWebRequest)WebRequest.Create(url + "api/update");
                request.Proxy = null;
                request.Timeout = 2000;
                using (request.GetResponse()) { }
                break;
            }
            catch (WebException) { Thread.Sleep(1000); }
        }
        // Opened even after giving up: a browser error page beats a shortcut that does nothing.
        Process.Start(url);
    }

    static string Hash(string value)
    {
        using (var sha = SHA256.Create())
            return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(value))).Replace("-", "").Substring(0, 16);
    }
}
