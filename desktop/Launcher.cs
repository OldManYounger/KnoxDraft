// SPDX-License-Identifier: MPL-2.0
// Windows first-run setup and isolated editor host. No administrator privileges.
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;

[assembly: AssemblyTitle("KnoxDraft")]
[assembly: AssemblyProduct("KnoxDraft")]
[assembly: AssemblyVersion("2.1.0.0")]

internal sealed class Locations {
    public int version = 1;
    public string game, tools, data, workshop;
    public bool bundled;

    internal string Runtime() {
        return bundled ? Launcher.Bundled : Path.Combine(tools, "MapperRuntime");
    }

    internal static bool Contains(string parent, string path) {
        return (path + "\\").StartsWith(parent + "\\", StringComparison.OrdinalIgnoreCase);
    }

    // Reject unsafe destinations before creating a runtime or downloading anything.
    internal void Validate() {
        game = PortablePython.Local(game);
        tools = PortablePython.Local(tools);
        data = PortablePython.Local(data);
        if (!String.IsNullOrEmpty(workshop)) {
            workshop = PortablePython.Local(workshop);
            if (!Directory.Exists(workshop) || Path.GetFileName(workshop) != "108600")
                throw new IOException("Select the Workshop folder named 108600 or leave the field blank.");
        } else workshop = null;
        foreach (string input in new[] {game, workshop}) {
            if (input == null) continue;
            if (Contains(input, tools) || Contains(input, data) || Contains(input, Launcher.Root)
                || Contains(tools, input) || Contains(data, input))
                throw new IOException("Keep game and Workshop folders separate from dependencies and working files.");
        }
        if (Contains(tools, data) || Contains(tools, Launcher.Root) || data == Path.GetPathRoot(data))
            throw new IOException("Choose a dedicated dependencies folder and a separate working folder.");
        foreach (string parent in new[]{data, Launcher.Root}) {
            foreach (string folder in new[]{"projects","build","test-environment","dist",".git","backend","frontend","lua"}) {
                if (Contains(Path.Combine(parent,folder),tools))
                    throw new IOException("Keep dependencies outside projects, builds and app internals.");
            }
        }
        foreach (string file in new[]{"ProjectZomboid64.exe","media/tile_definitions/newtiledefinitions.tiles",
                                      "media/maps/Muldraugh, KY/objects.lua","media/maps/Muldraugh, KY/pyramid.zip"}) {
            if (!File.Exists(PortablePython.Local(Path.Combine(game,file))))
                throw new IOException("Select the Build 42 game folder. Missing " + file);
        }
    }
}


internal static class Launcher {
    internal static readonly string Root = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "..", ".."));
    internal static readonly string Bundled = Path.Combine(Root, "build/desktop/runtime");
    internal static readonly string Config = Path.Combine(Root, "mapper.local.json");

    internal static int Python(Locations paths, string mode, object payload, Action<string> progress) {
        bool setup = mode == "--configure" || mode == "--check";
        var info = new ProcessStartInfo(Path.Combine(paths.Runtime(), "python.exe"));
        info.Arguments = "-I -B \"" + Path.Combine(Root,"backend","start_mapper.py") + "\" " + mode;
        info.WorkingDirectory = Root;
        info.UseShellExecute = false;
        info.CreateNoWindow = mode != "--browser" && mode != "--alder";
        info.RedirectStandardInput = payload != null;
        info.RedirectStandardError = setup;
        info.RedirectStandardOutput = setup;
        if (setup) info.StandardOutputEncoding = Encoding.UTF8;
        using (var host = Process.Start(info)) {
            if (setup) {
                var error = host.StandardError.ReadToEndAsync();
                if (payload != null) {
                    byte[] data = Encoding.UTF8.GetBytes(new JavaScriptSerializer().Serialize(payload));
                    host.StandardInput.BaseStream.Write(data, 0, data.Length);
                    host.StandardInput.Close();
                }
                string line, last = "Could not validate the installation.";
                while ((line = host.StandardOutput.ReadLine()) != null) {
                    last = line;
                    if (progress != null) progress(line);
                }
                host.WaitForExit();
                if (host.ExitCode != 0) {
                    string message = error.Result.Trim();
                    throw new IOException(message.Length == 0 ? last : message);
                }
            } else host.WaitForExit();
            return host.ExitCode;
        }
    }

    [STAThread]
    static int Main(string[] args) {
        string mode = args.Length == 0 ? "--desktop" : args[0];
        bool test = mode == "--smoke" || mode == "--window-smoke";
        if (args.Length > 1 || (!test && mode != "--desktop" && mode != "--browser" &&
                               mode != "--setup" && mode != "--alder" && mode != "--check")) return 2;
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try {
            Locations paths = null;
            string issue = null;
            try {
                if (File.Exists(Config)) {
                    if (new FileInfo(PortablePython.Local(Config)).Length > 32768)
                        throw new IOException("Invalid settings file.");
                    paths = new JavaScriptSerializer().Deserialize<Locations>(File.ReadAllText(Config));
                    if (paths == null || paths.version != 1) throw new IOException("Invalid saved settings.");
                    if (mode != "--setup") {
                        paths.Validate();
                        if (!PortablePython.Available(paths.Runtime()))
                            throw new IOException("The private runtime is missing or incomplete.");
                        Python(paths,"--check",null,null);
                    }
                }
            } catch (Exception ex) {
                issue = ex.Message;
            }
            if (paths == null || issue != null || mode == "--setup") {
                if (test || mode == "--check") return 1;
                using (var wizard = new SetupWindow(paths, issue, mode == "--setup")) {
                    if (wizard.ShowDialog() != DialogResult.OK) return 0;
                    paths = wizard.Selection;
                }
            }
            if (mode == "--setup" || mode == "--check") return 0;
            return Python(paths,mode,null,null);
        } catch (Exception ex) {
            if (!test && mode != "--check")
                MessageBox.Show(ex.Message, "KnoxDraft", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
