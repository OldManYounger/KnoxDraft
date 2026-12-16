// SPDX-License-Identifier: MPL-2.0
// Keep filesystem choices in a native dialog. The editor's HTTP API never
// accepts installation paths, packages or requests to run the installer.
using System;
using System.Drawing;
using System.IO;
using System.Threading.Tasks;
using System.Windows.Forms;

internal sealed class SetupWindow : Form {
    readonly Color ink = Color.FromArgb(28,40,48);
    readonly Color teal = Color.FromArgb(0,108,95);
    readonly Panel body = new Panel { Dock = DockStyle.Fill, AutoScroll = true };
    readonly Label heading = new Label { Dock = DockStyle.Fill, ForeColor = Color.White, TextAlign = ContentAlignment.MiddleLeft };
    readonly Label step = new Label { Dock = DockStyle.Right, ForeColor = Color.FromArgb(128,235,205), TextAlign = ContentAlignment.MiddleRight, Width = 120 };
    readonly Label status = new Label { Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleLeft };
    readonly Button next = new Button { Name = "next", Width = 160 };
    readonly Button back = new Button { Name = "back", Width = 80, Text = "Back" };
    readonly Button cancel = new Button { Name = "cancel", Width = 80, Text = "Cancel" };
    readonly ToolTip tips = new ToolTip();
    readonly TextBox game = Field("game"), tools = Field("tools"), data = Field("data"), workshop = Field("workshop");
    readonly TextBox suite = Field("suite"), tiles = Field("tiles"), cli = Field("cli"), python = Field("python");
    readonly CheckBox bundle = Check("bundled","Use the private Python runtime already packaged with this application");
    readonly CheckBox cliDownload = Check("downloadCli","Download the missing WorldEd CLI from GitHub (6 MB)");
    readonly CheckBox pyDownload = Check("downloadPython","Download Python from python.org and Pillow from PyPI (20 MB)");
    readonly bool settingsOnly;
    bool confirm, busy, needSuite, needTiles, needCli, needRuntime;
    TableLayoutPanel table;
    internal Locations Selection { get; private set; }

    static TextBox Field(string name) {
        return new TextBox { Name = name, Dock = DockStyle.Fill, MaxLength = 2048, Margin = new Padding(0,5,8,0) };
    }

    static CheckBox Check(string name, string text) {
        return new CheckBox { Name = name, Text = text, AutoSize = true, Margin = new Padding(0,4,0,7) };
    }

    internal SetupWindow(Locations initial, string issue, bool configureOnly) {
        settingsOnly = configureOnly;
        Text = "KnoxDraft  |  Local setup";
        AutoScaleMode = AutoScaleMode.Dpi;
        Font = new Font("Segoe UI",10F);
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.White;
        ForeColor = ink;
        MinimumSize = new Size(660,495);
        ClientSize = new Size(770,Math.Min(658, Screen.PrimaryScreen.WorkingArea.Height - 64));
        var header = new Panel { Dock = DockStyle.Top, Height = 70, Padding = new Padding(24,0,24,0), BackColor = ink };
        heading.Font = new Font(Font.FontFamily,16,FontStyle.Bold);
        header.Controls.Add(heading);
        header.Controls.Add(step);
        var footer = new Panel { Dock = DockStyle.Bottom, Height = 80, Padding = new Padding(22,10,20,10), BackColor = Color.FromArgb(242,246,247) };
        var buttons = new FlowLayoutPanel { FlowDirection = FlowDirection.RightToLeft, Dock = DockStyle.Right,
            Padding = new Padding(0,8,0,0), Width = 350, WrapContents = false };
        foreach (var b in new[]{next,back,cancel}) {
            b.Height = 38;
            b.FlatStyle = FlatStyle.Flat;
            b.FlatAppearance.BorderColor = Color.LightGray;
            b.BackColor = Color.White;
            buttons.Controls.Add(b);
        }
        next.BackColor = teal;
        next.ForeColor = Color.White;
        next.FlatAppearance.BorderSize = 0;
        footer.Controls.Add(status);
        footer.Controls.Add(buttons);
        Controls.Add(body);
        Controls.Add(header);
        Controls.Add(footer);
        cancel.Click += delegate { Close(); };
        back.Click += delegate { Folders(null); };
        next.Click += delegate {
            try {
                if (confirm) Install();
                else Review();
            } catch (Exception ex) { Error(ex); }
        };
        AcceptButton = next;
        CancelButton = cancel;
        FormClosing += delegate(object sender, FormClosingEventArgs e) { if (busy) e.Cancel = true; };
        FormClosed += delegate { tips.Dispose(); };
        pyDownload.CheckedChanged += delegate { python.Enabled = !pyDownload.Checked; };
        cliDownload.CheckedChanged += delegate { cli.Enabled = !cliDownload.Checked; };
        if (initial != null) {
            game.Text = initial.game;
            tools.Text = initial.tools;
            data.Text = initial.data;
            workshop.Text = initial.workshop;
        }
        bundle.Enabled = PortablePython.Available(Launcher.Bundled);
        bundle.Checked = bundle.Enabled && (initial == null || initial.bundled);
        Folders(issue);
    }

    void Page(string title, bool review) {
        confirm = review;
        step.Text = review ? "STEP  2  /  2" : "STEP  1  /  2";
        heading.Text = title;
        next.Text = review ? (settingsOnly ? "Apply setup" : "Apply and open") : "Review setup";
        back.Visible = review;
        if (table != null) {
            foreach (var field in new Control[]{game,tools,data,workshop,suite,tiles,cli,python,bundle,pyDownload,cliDownload})
                table.Controls.Remove(field);
            table.Dispose();
        }
        table = new TableLayoutPanel { Dock = DockStyle.Top, AutoSize = true, Padding = new Padding(24,13,24,14), ColumnCount = 3 };
        table.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute,155));
        table.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,100));
        table.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute,94));
        body.Controls.Add(table);
        status.ForeColor = teal;
        status.Text = review ? "Settings are saved only after verification." : "Your choices stay on this PC.";
    }

    void Wide(Control item) {
        table.Controls.Add(item,0,table.RowCount++);
        table.SetColumnSpan(item,3);
    }

    void Note(string text, bool bold = false) {
        var label = new Label { Text = text, AutoSize = true, UseMnemonic = false,
            Font = new Font(Font, bold ? FontStyle.Bold : FontStyle.Regular),
            ForeColor = bold ? teal : Color.FromArgb(69,84,94),
            Margin = new Padding(0,bold ? 12 : 3,0,6) };
        label.MaximumSize = new Size(Math.Max(520,body.ClientSize.Width-82),0);
        Wide(label);
    }

    void Row(string title, TextBox field, string filter = null) {
        int row = table.RowCount++;
        table.Controls.Add(new Label { AutoSize = true, Text = title, Margin = new Padding(0,7,0,6) },0,row);
        table.Controls.Add(field,1,row);
        var browse = new Button { Text = "Browse…", Name = field.Name+"Browse", Dock = DockStyle.Fill,
                                  Height = 32, Margin = new Padding(1,3,0,3) };
        browse.Enabled = field.Enabled;
        field.EnabledChanged += delegate { if (!browse.IsDisposed) browse.Enabled = field.Enabled; };
        browse.Click += delegate {
            if (filter == null) {
                using (var picker = new FolderBrowserDialog { Description = title,
                    ShowNewFolderButton = field == data || field == tools }) {
                    if (picker.ShowDialog(this) == DialogResult.OK) field.Text = picker.SelectedPath;
                }
            } else {
                using (var picker = new OpenFileDialog { Title = title, Filter = filter, RestoreDirectory = true,
                                                        CheckFileExists = true, AddExtension = false }) {
                    if (picker.ShowDialog(this) == DialogResult.OK) field.Text = picker.FileName;
                }
            }
        };
        table.Controls.Add(browse,2,row);
    }

    void Folders(string issue) {
        Page("Choose your folders",false);
        if (!String.IsNullOrEmpty(issue)) Note("Setup needs attention. " + issue);
        Note("Select local folders manually. The editor does not search Steam libraries or your personal Zomboid profile.");
        Note("Read-only sources",true);
        Row("Game folder",game);
        Note("Choose the folder containing ProjectZomboid64.exe and media.");
        Row("Workshop (optional)",workshop);
        Note("Leave blank to skip subscriptions. Select the 108600 folder only for mod and overlap checks.");
        Note("Installation and storage",true);
        Row("Dependencies",tools);
        Note("Use a dedicated folder for PZMappingTools, Tiles and the private runtime. To reuse an earlier installation, choose its tools folder.");
        Row("Working folder",data);
        Note("Stores projects, exports, caches and test profiles. Choose the parent of projects to keep existing maps.");
        var here = new LinkLabel { Name = "useApp", Text = "Use the KnoxDraft folder for working files",
                                   AutoSize = true, LinkColor = teal, Margin = new Padding(0,1,0,6) };
        here.LinkClicked += delegate { data.Text = Launcher.Root; };
        Wide(here);
        if (bundle.Enabled) Wide(bundle);
        body.AutoScrollPosition = Point.Empty;
    }

    void Review() {
        // Revisiting the location step always requires fresh download consent.
        pyDownload.Checked = false;
        cliDownload.Checked = false;
        Selection = new Locations { game = game.Text.Trim(), tools = tools.Text.Trim(), data = data.Text.Trim(),
            workshop = workshop.Text.Trim(), bundled = bundle.Checked };
        Selection.Validate();
        var root = Selection.tools;
        needSuite = !Directory.Exists(Path.Combine(root,"PZMappingTools"));
        needTiles = !Directory.Exists(Path.Combine(root,"Tiles"));
        needCli = !File.Exists(Path.Combine(root,"PZMappingTools/bin/PZWorldEd_cli.exe"));
        needRuntime = !PortablePython.Available(Selection.Runtime());
        if (needRuntime && (File.Exists(Selection.Runtime()) || Directory.Exists(Selection.Runtime())))
            throw new IOException("The private runtime failed verification. Select a new empty dependencies folder. " +
                                  "Your maps and old files will be left in place.");
        Page("Review dependencies",true);
        Note("Install only in the chosen locations. Setup verifies package hashes and reuses existing components. Downloads are optional and off by default.");
        Note("Mapping resources",true);
        Note("Destination  ·  " + root);
        if (needSuite) Row("Mapping tools ZIP",suite,"PZ Mapping Tools build 20261119d|*.zip");
        if (needTiles) Row("Tilesheets ZIP",tiles,"Tilesheets 42.22|*.zip");
        if (needSuite || needTiles) Note("Supply PZ Mapping Tools build 20261119d and authorized 42.22 tilesheets for missing components. See README.md for package details.");
        if (needCli) {
            Row("WorldEd CLI",cli,"WorldEd command-line compiler|PZWorldEd_cli.exe");
            Wide(cliDownload);
        }
        if (!needSuite && !needTiles && !needCli) Note("Existing tools, tiles and compiler will be verified.");
        Note("Private Python and Pillow",true);
        Note("Runtime  ·  " + Selection.Runtime());
        if (needRuntime) {
            Row("Packages folder",python);
            Wide(pyDownload);
            Note("Offline setup needs both the Python 3.14.11 embedded ZIP and the Pillow 13.0.0 Windows x64 wheel. No system Python or global packages will be changed.");
        } else Note("The existing runtime matched its verified file list. Python remains private to this app.");
        Note("Working files  ·  " + Selection.data);
        Note("Only use tools and runtimes you trust. No automatic updates or Workshop uploads. You can run Setup KnoxDraft.cmd again to change folders.");
        body.AutoScrollPosition = Point.Empty;
    }

    static string Required(TextBox field, bool needed, string name, bool folder = false) {
        if (!needed) return null;
        var path = field.Text.Trim();
        if (path.Length == 0 || !(folder ? Directory.Exists(PortablePython.Local(path)) : File.Exists(PortablePython.Local(path))))
            throw new IOException("Select " + name + " before continuing.");
        return path;
    }

    async void Install() {
        try {
            bool fetchCli = needCli && cliDownload.Checked;
            bool fetchPython = needRuntime && pyDownload.Checked;
            var request = new {
                paths = Selection,
                suiteZip = Required(suite,needSuite,"the mapping tools ZIP"),
                tilesZip = Required(tiles,needTiles,"the tilesheets ZIP"),
                cli = Required(cli,needCli && !fetchCli,"PZWorldEd_cli.exe or its download option"),
                downloadCli = fetchCli
            };
            string packages = Required(python,needRuntime && !fetchPython,"the offline Python and Pillow folder or the download option",true);
            busy = true;
            body.Enabled = next.Enabled = back.Enabled = cancel.Enabled = false;
            status.Text = "Verifying components…";
            var progress = new Progress<string>(s => status.Text = s);
            await Task.Run(delegate {
                Action<string> report = ((IProgress<string>)progress).Report;
                if (needRuntime) PortablePython.Install(Selection.Runtime(),packages,fetchPython,report);
                Launcher.Python(Selection,"--configure",request,report);
            });
            busy = false;
            DialogResult = DialogResult.OK;
            Close();
        } catch (Exception ex) {
            busy = false;
            body.Enabled = next.Enabled = back.Enabled = cancel.Enabled = true;
            Error(ex);
        }
    }

    void Error(Exception ex) {
        status.Text = "Check your selection and try again.";
        status.ForeColor = Color.Firebrick;
        MessageBox.Show(this,ex.Message,"Setup needs attention",MessageBoxButtons.OK,MessageBoxIcon.Warning);
    }
}
