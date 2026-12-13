// SPDX-License-Identifier: MPL-2.0
// Drive the real Windows wizard in an isolated, newly copied checkout.
// Compile alongside desktop/*.cs with /main:SetupSmoke. Never launch the game.
using System;
using System.Drawing;
using System.IO;
using System.Windows.Forms;

internal static class SetupSmoke {
    static Control Find(Form form, string name) {
        return form.Controls.Find(name, true)[0];
    }

    static void Click(Form form, string name) {
        ((Button)Find(form,name)).PerformClick();
    }

    static void Capture(Form form, string name) {
        using (var bitmap = new Bitmap(form.Width, form.Height)) {
            form.DrawToBitmap(bitmap,form.ClientRectangle);
            bitmap.Save(Path.Combine(Launcher.Root,"build",name+".png"),System.Drawing.Imaging.ImageFormat.Png);
        }
    }

    [STAThread]
    static int Main(string[] args) {
        if (args.Length != 7 || File.Exists(Launcher.Config) ||
            !File.Exists(Path.Combine(Launcher.Root,"build","setup-test-only"))) return 2;
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using (var timer = new Timer { Interval = 90000 }) {
            timer.Tick += delegate { Environment.Exit(3); };
            timer.Start();
            using (var window = new SetupWindow(null,null,true)) {
                window.Shown += delegate {
                    if (Find(window,"game").Text != "" || Find(window,"workshop").Text != "")
                        throw new Exception("An input was discovered instead of supplied.");
                    Capture(window,"locations");
                    Click(window,"cancel");
                };
                window.ShowDialog();
            }
            if (File.Exists(Launcher.Config)) throw new Exception("Cancel persisted settings.");
            using (var window = new SetupWindow(null,null,true)) {
                window.Shown += delegate {
                    int i = 0;
                    foreach (var key in new[]{"game","tools","data"}) Find(window,key).Text = args[i++];
                    Click(window,"next");
                    foreach (var key in new[]{"downloadPython","downloadCli"}) {
                        var option = (CheckBox)Find(window,key);
                        if (option.Checked) throw new Exception("Unexpected download default.");
                        option.Checked = true;
                    }
                    Click(window,"back");
                    Click(window,"next");
                    Capture(window,"components");
                    foreach (var key in new[]{"downloadPython","downloadCli"})
                        if (((CheckBox)Find(window,key)).Checked) throw new Exception("Downloads enabled.");
                    foreach (var key in new[]{"suite","tiles","cli","python"}) Find(window,key).Text = args[i++];
                    Click(window,"next");
                };
                if (window.ShowDialog() != DialogResult.OK || !File.Exists(Launcher.Config)) return 4;
            }
            Console.WriteLine("PASS offline setup, manual paths, cancel, back and apply");
            return 0;
        }
    }
}
