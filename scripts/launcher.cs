using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

static class Program
{
    static string FindNode()
    {
        var pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
        foreach (var dir in pathEnv.Split(';'))
        {
            if (string.IsNullOrWhiteSpace(dir)) continue;
            var cand = Path.Combine(dir.Trim(), "node.exe");
            if (File.Exists(cand)) return cand;
        }
        var defaults = new[]
        {
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "nodejs", "node.exe"),
        };
        foreach (var cand in defaults)
            if (File.Exists(cand)) return cand;
        return null;
    }

    [STAThread]
    static void Main()
    {
        try
        {
            var baseDir = AppDomain.CurrentDomain.BaseDirectory;
            var script = Path.Combine(baseDir, "scripts", "desktop.mjs");
            if (!File.Exists(script))
            {
                MessageBox.Show("找不到启动脚本：\n" + script, "Vibe剪映", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }
            var node = FindNode();
            if (node == null)
            {
                MessageBox.Show("未检测到 Node.js，请先安装 Node.js 后再运行。", "Vibe剪映", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }
            var psi = new ProcessStartInfo
            {
                FileName = node,
                Arguments = "\"" + script + "\"",
                WorkingDirectory = baseDir,
                UseShellExecute = false,
                CreateNoWindow = true,
            };
            Process.Start(psi);
        }
        catch (Exception ex)
        {
            MessageBox.Show("启动 Vibe剪映 失败：\n" + ex.Message, "Vibe剪映", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }
}
