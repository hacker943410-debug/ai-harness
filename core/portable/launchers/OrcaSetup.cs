using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

internal sealed partial class OrcaSetup : Form
{
    const string NodeHash = "247e9693d316da9857e44990e5e11709f596f18112251b8026ec6eed80bdf38a";
    string project;
    readonly Label status = new Label { Name = "SetupStatus", AutoSize = true };
    readonly Label hint = new Label { Name = "SetupHint", AutoSize = true, MaximumSize = new Size(580, 0) };
    readonly TextBox scope = new TextBox {
        Name = "SetupScope", AccessibleName = "프로젝트와 허용 범위", Dock = DockStyle.Fill,
        Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical
    };
    readonly Button enable = MakeButton("SetupEnable", "연동 켜기");
    readonly Button disable = MakeButton("SetupDisable", "연동 끄기");
    readonly Button close = MakeButton("SetupClose", "닫기");
    string approval;

    [STAThread]
    static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new OrcaSetup());
    }

    static Button MakeButton(string name, string title)
    {
        return new Button { Name = name, Text = title, AccessibleName = title, AutoSize = true, Padding = new Padding(12, 4, 12, 4) };
    }

    OrcaSetup()
    {
        Text = "J Harness | Orca 프로젝트 설정";
        Font = new Font("Malgun Gothic", 10);
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(650, 420);
        MinimumSize = new Size(530, 350);

        project = package;
        var layout = new TableLayoutPanel { ColumnCount = 1, RowCount = 5, Dock = DockStyle.Fill, Padding = new Padding(22) };
        layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        layout.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        var title = new Label { Text = "Orca 프로젝트 채팅 연동", Font = new Font(Font.FontFamily, 16, FontStyle.Bold), AutoSize = true };
        status.Margin = new Padding(3, 10, 3, 10);
        hint.Margin = new Padding(3, 10, 3, 10);
        var actions = new FlowLayoutPanel { FlowDirection = FlowDirection.RightToLeft, Dock = DockStyle.Fill, AutoSize = true };
        actions.Controls.AddRange(new Control[] { close, disable, enable, selectCodex, install, chooseProject });
        layout.Controls.Add(title, 0, 0);
        layout.Controls.Add(status, 0, 1);
        layout.Controls.Add(scope, 0, 2);
        layout.Controls.Add(hint, 0, 3);
        layout.Controls.Add(actions, 0, 4);
        Controls.Add(layout);
        close.DialogResult = DialogResult.Cancel;
        close.Click += (sender, args) => Close();
        CancelButton = close;
        enable.Click += async (sender, args) => await Change("enable");
        disable.Click += async (sender, args) => await Change("disable");
        chooseProject.Click += async (sender, args) => await ChooseProject();
        install.Click += async (sender, args) => await Install();
        selectCodex.Click += async (sender, args) => await ChooseCodex();
        Shown += async (sender, args) => {
            ShowEntry();
            if (!choosingInstall) await RefreshSettings();
        };
    }

    async Task RefreshSettings()
    {
        approval = null;
        enable.Enabled = disable.Enabled = selectCodex.Enabled = false;
        scope.Text = "프로젝트" + Environment.NewLine + project;
        status.Text = "현재 상태 · 확인 중";
        hint.Text = "선택하지 않고 닫으면 현재 설정을 유지합니다.";
        try
        {
            var doctor = await Task.Run(() => RunCore("doctor"));
            var selection = (Dictionary<string, object>)doctor["clientSelection"];
            bool selected = (string)selection["client"] == "codex";
            var state = await Task.Run(() => RunSetting("status"));
            if (IsDisposed) return;
            disable.Enabled = (bool)state["enabled"];
            selectCodex.Enabled = !selected;
            status.Text = disable.Enabled ? "현재 상태 · 연동 켜짐" : "현재 상태 · 연동 꺼짐";
            var reason = (string)state["reason"];
            if (disable.Enabled)
            {
                hint.Text = reason == "READY_FOR_NATIVE_CODEX_CHAT"
                    ? "이 프로젝트에서 새 Orca Codex 채팅을 열고 평소처럼 요청하세요."
                    : "프로젝트 지침을 확인한 뒤 새 채팅을 여세요.";
            }
            var plan = await Task.Run(() => RunSetting("plan"));
            if (IsDisposed) return;
            var files = ((System.Collections.IEnumerable)plan["scope"]).Cast<string>().Select(name => "  " + name);
            scope.Text = string.Join(Environment.NewLine, new[] {
                "프로젝트", project, "", "채팅에서 변경을 제안할 수 있는 파일"
            }.Concat(files).Concat(new[] { "", "실행할 기존 검사", "  " + (string)plan["check"] }));
            approval = (string)plan["approval"];
            enable.Enabled = !disable.Enabled && selected;
            if (!disable.Enabled && !selected)
                hint.Text = "Orca에서 쓸 Codex를 선택한 뒤, 표시된 파일과 검사를 승인해 연동을 켜세요.";
        }
        catch (Exception error)
        {
            if (IsDisposed) return;
            if (!disable.Enabled) status.Text = "현재 상태 · 연동을 켤 수 없음";
            hint.Text = Advice(error.Message);
        }
    }

    async Task Change(string action)
    {
        enable.Enabled = disable.Enabled = close.Enabled = false;
        // Escape/window close must not look like cancellation once the user chose a write.
        FormClosingEventHandler applying = (sender, args) => args.Cancel = true;
        FormClosing += applying;
        var displayed = approval;
        try
        {
            await Task.Run(() => RunSetting(action, action == "enable" ? displayed : null));
            await RefreshSettings();
        }
        catch (Exception error)
        {
            hint.Text = Advice(error.Message);
            if (action == "disable") disable.Enabled = true;
        }
        finally
        {
            FormClosing -= applying;
            close.Enabled = true;
        }
    }

    async Task ChooseCodex()
    {
        selectCodex.Enabled = close.Enabled = false;
        FormClosingEventHandler applying = (sender, args) => args.Cancel = true;
        FormClosing += applying;
        try
        {
            await Task.Run(() => RunCore("select", "codex"));
            await RefreshSettings();
        }
        catch (Exception error)
        {
            selectCodex.Enabled = true;
            hint.Text = Advice(error.Message);
        }
        finally
        {
            close.Enabled = true;
            FormClosing -= applying;
        }
    }

    static string Advice(string reason)
    {
        if (reason.Contains("EXISTING_USER_FILE_PRESERVED"))
            return "이름이 같은 기존 파일을 보존했습니다. 다른 프로젝트를 선택하거나 기존 설치 상태를 확인하세요.";
        if (reason.Contains("APPROVED_INSTALL_PLAN_CHANGED"))
            return "설치 범위를 확인한 뒤 대상 파일이 바뀌었습니다. 폴더를 다시 선택해 범위를 확인하세요.";
        if (reason.Contains("PACKAGE_") || reason.Contains("RUNTIME_HASH_MISMATCH") || reason.Contains("MANIFEST_DIGEST_MISMATCH"))
            return "패키지 버전이나 무결성을 확인할 수 없습니다. 올바른 ZIP과 체크섬을 확인하세요.";
        if (reason == "INSTALL_LAYOUT_REQUIRES_REVIEW")
            return "설치 전에 프로젝트 구조를 확인해야 합니다. 파일 이동을 적용하지 않았습니다.";
        switch (reason)
        {
            case "ORCA_PROJECT_CHECK_CHOICE_REQUIRED":
                return "기존 검사 하나를 찾을 수 없습니다. 프로젝트의 검사와 허용 범위를 먼저 정한 뒤 다시 여세요.";
            case "ORCA_PROJECT_EDIT_SCOPE_REQUIRED":
                return "기존 검사에서 변경할 소스를 확인하지 못했습니다. 검사와 파일 범위를 먼저 확인하세요.";
            case "ORCA_PROJECT_SETTINGS_CHANGED":
            case "ORCA_PROJECT_PLAN_CHANGED":
                return "화면을 연 뒤 허용 범위나 검사가 바뀌었습니다. 창을 다시 열어 새 범위를 확인하세요.";
            case "NATIVE_CODEX_PROJECT_INSTRUCTIONS_REQUIRE_REVIEW":
            case "NATIVE_CODEX_MANAGED_GUIDANCE_CHANGED":
            case "ORCA_PROJECT_SETTINGS_REQUIRE_REVIEW":
                return "프로젝트 지침이나 기존 연동 설정을 확인한 뒤 다시 여세요.";
            case "UPGRADE_IN_PROGRESS_OR_RECOVERY_REQUIRED":
            case "LAYOUT_RECOVERY_REQUIRED":
            case "MANAGED_DEVELOPMENT_RECOVERY_REQUIRED":
            case "MANAGED_DEVELOPMENT_BUSY_OR_RECOVERY_REQUIRED":
                return "진행 중인 프로젝트 작업을 마치거나, 중단된 설치나 작업을 복구한 다음 다시 여세요.";
            default:
                return "프로젝트 폴더와 J Harness 설치 상태를 확인한 뒤 다시 여세요.";
        }
    }

    static void RejectLinks(string file)
    {
        for (string cursor = file; cursor != null; cursor = Path.GetDirectoryName(cursor))
            if ((File.GetAttributes(cursor) & FileAttributes.ReparsePoint) != 0)
                throw new IOException("PROJECT_LINK_REQUIRES_REVIEW");
    }

    Dictionary<string, object> RunSetting(string action, string fingerprint = null)
    {
        if (action == "enable" && (fingerprint == null || !System.Text.RegularExpressions.Regex.IsMatch(fingerprint, "\\A[0-9a-f]{64}\\z")))
            throw new InvalidOperationException("ORCA_PROJECT_PLAN_CHANGED");
        var args = new List<string> { "orca-chat", action };
        if (fingerprint != null) args.Add(fingerprint);
        return RunCore(args.ToArray());
    }

    Dictionary<string, object> RunCore(params string[] args)
    {
        string runtime = Path.Combine(project, @".agents\j-harness");
        string node = Path.Combine(runtime, @"vendor\win-x64\node.exe");
        string entry = Path.Combine(runtime, "portable.mjs");
        RejectLinks(node);
        RejectLinks(entry);
        if (!string.Equals(Digest(node), NodeHash, StringComparison.OrdinalIgnoreCase))
            throw new IOException("BUNDLED_NODE_HASH_MISMATCH");
        return RunCommand(node, project, new[] { entry, "--project", project }.Concat(args), args[0] != "select");
    }

    static string Quote(string value)
    {
        var pattern = "(\\\\*)\"";
        var tail = "(\\\\+)$";
        value = System.Text.RegularExpressions.Regex.Replace(value, pattern, "$1$1\\\"");
        value = System.Text.RegularExpressions.Regex.Replace(value, tail, "$1$1");
        return "\"" + value + "\"";
    }

    static Dictionary<string, object> RunCommand(string file, string cwd, IEnumerable<string> args, bool jsonResponse = true)
    {
        var utf8 = new UTF8Encoding(false);
        var info = new ProcessStartInfo(file, string.Join(" ", args.Select(Quote))) {
            WorkingDirectory = cwd, UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = utf8, StandardErrorEncoding = utf8
        };
        info.EnvironmentVariables.Remove("NODE_OPTIONS");
        info.EnvironmentVariables.Remove("NODE_PATH");
        var json = new JavaScriptSerializer();
        using (var process = Process.Start(info))
        {
            var output = process.StandardOutput.ReadToEndAsync();
            var error = process.StandardError.ReadToEndAsync();
            process.WaitForExit();
            var stdout = output.GetAwaiter().GetResult();
            var stderr = error.GetAwaiter().GetResult();
            if (process.ExitCode == 0) return jsonResponse ? json.Deserialize<Dictionary<string, object>>(stdout) : null;
            string reason = (stdout + "\n" + stderr).Trim();
            if (reason.StartsWith("{"))
            {
                try
                {
                    var payload = json.Deserialize<Dictionary<string, object>>(reason);
                    if (payload.ContainsKey("reason")) reason = (string)payload["reason"];
                }
                catch (ArgumentException) { }
            }
            throw new InvalidOperationException(reason);
        }
    }
}
