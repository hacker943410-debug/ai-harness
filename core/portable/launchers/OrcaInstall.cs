using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Threading.Tasks;
using System.Windows.Forms;

internal sealed partial class OrcaSetup
{
    readonly string package = Path.GetFullPath(AppDomain.CurrentDomain.BaseDirectory).TrimEnd(Path.DirectorySeparatorChar);
    readonly Button chooseProject = MakeButton("SetupChooseProject", "프로젝트 폴더 선택");
    readonly Button install = MakeButton("SetupInstall", "설치 승인");
    readonly Button selectCodex = MakeButton("SetupSelectCodex", "Codex 선택");
    bool choosingInstall;
    string planSha256;

    void ShowEntry()
    {
        choosingInstall = File.Exists(Path.Combine(package, "Install-JHarnessLocal.ps1")) &&
                          !File.Exists(Path.Combine(package, @".ai\harness-project.json"));
        chooseProject.Visible = install.Visible = choosingInstall;
        enable.Visible = disable.Visible = selectCodex.Visible = !choosingInstall;
        install.Enabled = false;
        if (choosingInstall)
        {
            status.Text = "현재 상태 · 설치할 프로젝트를 선택하세요";
            scope.Text = "패키지 버전  " + OrcaSetupPins.Version + Environment.NewLine + package;
            hint.Text = "폴더를 선택하면 먼저 설치할 파일과 영향을 보여 줍니다.";
        }
    }

    async Task ChooseProject()
    {
        using (var picker = new FolderBrowserDialog {
            Description = "J Harness를 설치할 기존 프로젝트 폴더를 선택하세요.",
            SelectedPath = project ?? package,
            ShowNewFolderButton = false
        })
        {
            if (picker.ShowDialog(this) != DialogResult.OK) return;
            project = Path.GetFullPath(picker.SelectedPath);
        }
        chooseProject.Enabled = install.Enabled = false;
        planSha256 = null;
        try
        {
            status.Text = "현재 상태 · 설치 범위 확인 중";
            scope.Text = project;
            var plan = await Task.Run(() => RunInstaller("Plan", null));
            if (IsDisposed) return;
            if ((string)plan["result"] != "PLAN_ONLY_NOT_INSTALLED")
                throw new InvalidOperationException("INSTALL_PLAN_UNAVAILABLE");
            var structure = (Dictionary<string, object>)plan["structure"];
            if ((string)structure["status"] != "CONFORMING" || (bool)structure["interrupted"])
                throw new InvalidOperationException("INSTALL_LAYOUT_REQUIRES_REVIEW");
            planSha256 = (string)plan["planSha256"];
            scope.Text = string.Join(Environment.NewLine, new[] {
                "설치할 프로젝트", project, "", "설치 버전  " + OrcaSetupPins.Version, "",
                "프로젝트에 추가하거나 갱신하는 항목",
                "  J Harness 실행 파일과 작업 기록",
                "  프로젝트 설정과 AGENTS.md의 하네스 안내",
                "", "기존 소스 및 검사에는 손대지 않습니다.",
                "Codex 선택과 Orca의 파일 편집 범위 승인은 설치 뒤에 진행합니다."
            });
            status.Text = "현재 상태 · 설치 범위를 확인하세요";
            hint.Text = "대상과 버전이 맞으면 설치를 승인하세요. 닫으면 설치하지 않습니다.";
            install.Enabled = true;
        }
        catch (Exception error)
        {
            if (IsDisposed) return;
            status.Text = "현재 상태 · 설치할 수 없음";
            hint.Text = Advice(error.Message);
        }
        finally { if (!IsDisposed) chooseProject.Enabled = true; }
    }

    async Task Install()
    {
        if (planSha256 == null) return;
        chooseProject.Enabled = install.Enabled = close.Enabled = false;
        FormClosingEventHandler applying = (sender, args) => args.Cancel = true;
        FormClosing += applying;
        try
        {
            status.Text = "현재 상태 · 설치 중";
            var result = await Task.Run(() => RunInstaller("Install", planSha256));
            if ((string)result["result"] != "V8_PROJECT_INSTALL_COMPLETE" || (string)result["effective"] != "READY_LOCAL")
                throw new InvalidOperationException("INSTALL_RESULT_UNCONFIRMED");
            choosingInstall = false;
            chooseProject.Visible = install.Visible = false;
            enable.Visible = disable.Visible = selectCodex.Visible = true;
            await RefreshSettings();
        }
        catch (Exception error)
        {
            status.Text = "현재 상태 · 설치 완료를 확인하지 못함";
            hint.Text = Advice(error.Message);
            chooseProject.Enabled = true;
        }
        finally
        {
            planSha256 = null;
            close.Enabled = true;
            FormClosing -= applying;
        }
    }

    Dictionary<string, object> RunInstaller(string action, string approval)
    {
        foreach (var pin in OrcaSetupPins.Files)
        {
            string source = Path.Combine(package, pin.Key);
            RejectLinks(source);
            if (!string.Equals(Digest(source), pin.Value, StringComparison.OrdinalIgnoreCase))
                throw new IOException("PACKAGE_FILE_DIGEST_MISMATCH");
        }
        string powerShell = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows),
            @"System32\WindowsPowerShell\v1.0\powershell.exe");
        string script = Path.Combine(package, "Install-JHarnessLocal.ps1");
        var hash = OrcaSetupPins.Files[".agents/j-harness/manifest.json"];
        var args = new List<string> {
            "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
            "-File", script, "-Action", action, "-ProjectPath", project, "-ExpectedManifestSha256", hash
        };
        if (action == "Install")
        {
            if (approval == null || !System.Text.RegularExpressions.Regex.IsMatch(approval, "\\A[0-9a-f]{64}\\z"))
                throw new InvalidOperationException("APPROVED_INSTALL_PLAN_REQUIRED");
            args.AddRange(new[] { "-ApproveInstall", "-ExpectedPlanSha256", approval });
        }
        var result = RunCommand(powerShell, package, args);
        if ((string)result["productVersion"] != OrcaSetupPins.Version || (string)result["manifestSha256"] != hash ||
            !string.Equals((string)result["project"], project, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("APPROVED_PACKAGE_OR_PROJECT_MISMATCH");
        return result;
    }

    static string Digest(string file)
    {
        using (var bytes = File.OpenRead(file))
        using (var hasher = SHA256.Create())
            return BitConverter.ToString(hasher.ComputeHash(bytes)).Replace("-", "");
    }
}