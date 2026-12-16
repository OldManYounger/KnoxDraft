// SPDX-License-Identifier: MPL-2.0
// The Windows setup owns a private CPython and Pillow runtime. Never invoke a
// system interpreter, pip, or an executable supplied in an unchecked archive.
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

internal static class PortablePython {
    internal const string PythonFile = "python-3.14.11-embed-amd64.zip";
    internal const string PillowFile = "pillow-13.0.0-cp314-cp314-win_amd64.whl";
    private const string PythonUrl = "https://www.python.org/ftp/python/3.14.11/" + PythonFile;
    private const string PillowUrl = "https://files.pythonhosted.org/packages/50/e2/7ad17747517e4c813dca78257d6bb593466f8231baf1384bc98d92745edb/" + PillowFile;
    private const string PythonHash = "52b9775fe08eb7344068fb2ea161482cd78fdccbbe921603271cd60aaaec5964";
    private const string PillowHash = "f7cbb7a64e7ec664775195e4f81923bc8a93d9451b963f844e59118f63147a7a";

    // Walk from the drive down so even a redirected parent is refused before
    // looking for files underneath it. Missing leaves are valid during setup.
    internal static string Local(string path) {
        if (String.IsNullOrWhiteSpace(path) || !Regex.IsMatch(path, @"^[A-Za-z]:[\\/]"))
            throw new IOException("Choose an absolute local folder.");
        string full = Path.GetFullPath(path);
        string root = Path.GetPathRoot(full);
        if (new DriveInfo(root).DriveType == DriveType.Network)
            throw new IOException("Choose a local drive.");
        string current = root;
        foreach (string part in full.Substring(root.Length).Split('\\')) {
            if (part.Length == 0) continue;
            current = Path.Combine(current, part);
            try {
                if ((File.GetAttributes(current) & FileAttributes.ReparsePoint) != 0)
                    throw new IOException("Choose a folder without links or redirects. " + current);
            } catch (FileNotFoundException) {
                break;
            } catch (DirectoryNotFoundException) {
                break;
            }
        }
        return full.Length == root.Length ? full : full.TrimEnd('\\');
    }

    // Sorted SHA-256 inventory of both verified archive contents plus versions.json.
    // Recompute from pinned packages using desktop/package_hashes.py for an upgrade.
    private const string RuntimeHash = "e166a823d8e041d423f311f5ef9335e43713ed4d3edb411e2932164b359bd115";

    private static string ExpectedHash(string root) {
        if (String.Equals(root, Launcher.Bundled, StringComparison.OrdinalIgnoreCase)) {
            var seal = new FileInfo(Local(Path.Combine(Launcher.Cache, "runtime.seal")));
            if (seal.Exists && seal.Length <= 4096) {
                try {
                    string value = Encoding.ASCII.GetString(ProtectedData.Unprotect(File.ReadAllBytes(seal.FullName),
                        null, DataProtectionScope.CurrentUser));
                    if (Regex.IsMatch(value, "^runtime:[a-f0-9]{64}$")) return value.Substring(8);
                } catch (CryptographicException) { }
            }
            throw new IOException("Rebuild the developer bundle with desktop/build.py or select the official runtime.");
        }
        return RuntimeHash;
    }

    // Open without write or delete sharing. Keep the verified files locked until
    // this interpreter exits, including modules Python imports later in the session.
    private sealed class RuntimeFiles : IDisposable {
        readonly List<FileStream> files = new List<FileStream>();
        readonly SortedDictionary<string,string> hashes = new SortedDictionary<string,string>(StringComparer.Ordinal);
        long remaining = 96L * 1024 * 1024;
        int entries = 1024;

        private static string Hex(byte[] digest) {
            return BitConverter.ToString(digest).Replace("-", "").ToLowerInvariant();
        }

        public void Verify(string root, string expected) {
            using (var sha = new SHA256CryptoServiceProvider()) {
                Visit(root, new DirectoryInfo(root), sha);
                var manifest = new StringBuilder();
                foreach (var entry in hashes)
                    manifest.Append(entry.Value).Append("  ").Append(entry.Key).Append('\n');
                if (Hex(sha.ComputeHash(Encoding.UTF8.GetBytes(manifest.ToString()))) != expected)
                    throw new IOException("Private Python or Pillow files differ from the verified package. " +
                                          "Choose an empty dependencies folder or rebuild the developer bundle.");
            }
        }

        private void Visit(string root, DirectoryInfo dir, HashAlgorithm sha) {
            foreach (var item in dir.EnumerateFileSystemInfos()) {
                if (--entries < 0 || (item.Attributes & FileAttributes.ReparsePoint) != 0)
                    throw new IOException("Unexpected files or links in the private runtime.");
                if (item is DirectoryInfo) {
                    Visit(root, (DirectoryInfo)item, sha);
                    continue;
                }
                var stream = new FileStream(item.FullName, FileMode.Open, FileAccess.Read, FileShare.Read);
                files.Add(stream);
                remaining -= stream.Length;
                if (remaining < 0) throw new IOException("Private runtime exceeds the expected size.");
                string name = item.FullName.Substring(root.Length + 1).Replace('\\', '/');
                hashes.Add(name, Hex(sha.ComputeHash(stream)));
            }
        }

        public void Dispose() {
            foreach (var file in files) file.Dispose();
        }
    }

    internal static IDisposable OpenVerified(string runtime) {
        string root = Local(runtime);
        if (!Directory.Exists(root)) throw new IOException("The private Python runtime is missing.");
        var files = new RuntimeFiles();
        try {
            files.Verify(root, ExpectedHash(root));
            return files;
        } catch {
            files.Dispose();
            throw;
        }
    }

    public static bool Available(string runtime) {
        try {
            using (OpenVerified(runtime)) return true;
        } catch (IOException) { return false; }
          catch (UnauthorizedAccessException) { return false; }
          catch (ArgumentException) { return false; }
          catch (NotSupportedException) { return false; }
    }

    private static void ReadExact(Stream stream, byte[] bytes, string name) {
        int position = 0;
        while (position < bytes.Length) {
            int count = stream.Read(bytes, position, bytes.Length - position);
            if (count == 0) throw new InvalidDataException("Incomplete package " + name);
            position += count;
        }
        if (stream.ReadByte() != -1) throw new InvalidDataException("Unexpected size for " + name);
    }

    private static MemoryStream Package(string folder, string name, string url, string expected,
                                        int length, bool download, Action<string> progress) {
        string source = folder == null ? null : Local(Path.Combine(folder, name));
        byte[] bytes = new byte[length];
        if (source != null && File.Exists(source)) {
            progress("Verifying " + name);
            using (var input = File.OpenRead(source)) ReadExact(input, bytes, name);
        } else {
            if (!download) throw new FileNotFoundException("Select a folder containing " + name +
                " or allow the Python and Pillow downloads.");
            progress("Downloading " + name);
            // Older .NET Framework defaults can select TLS 1.0. Restore the
            // launcher's own setting once this one HTTPS request is finished.
            var previous = ServicePointManager.SecurityProtocol;
            try {
                ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
                var request = (HttpWebRequest)WebRequest.Create(url);
                request.AllowAutoRedirect = false;
                request.Timeout = request.ReadWriteTimeout = 60000;
                using (var response = (HttpWebResponse)request.GetResponse()) {
                    if (response.StatusCode != HttpStatusCode.OK)
                        throw new IOException("Could not download " + name);
                    using (var input = response.GetResponseStream()) ReadExact(input, bytes, name);
                }
            } finally {
                ServicePointManager.SecurityProtocol = previous;
            }
        }
        using (var hash = SHA256.Create()) {
            string digest = BitConverter.ToString(hash.ComputeHash(bytes)).Replace("-", "");
            if (!digest.Equals(expected, StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("SHA-256 verification failed for " + name);
        }
        return new MemoryStream(bytes, false);
    }

    private static void Unpack(Stream stream, string stage) {
        using (var archive = new ZipArchive(stream, ZipArchiveMode.Read, true)) {
            foreach (var file in archive.Entries) {
                string name = file.FullName;
                if (!Regex.IsMatch(name, @"^[A-Za-z0-9_./-]+$") || name.StartsWith("/") || name.Contains(".."))
                    throw new InvalidDataException("Invalid path in runtime package.");
                string path = Local(Path.Combine(stage, name));
                if (!path.StartsWith(stage + "\\", StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("Runtime path outside the staging folder.");
                Directory.CreateDirectory(Path.GetDirectoryName(path));
                using (var input = file.Open())
                using (var output = new FileStream(path, FileMode.CreateNew, FileAccess.Write))
                    input.CopyTo(output);
            }
        }
    }

    public static void Install(string runtime, string archiveFolder, bool download, Action<string> progress) {
        runtime = Local(runtime);
        if (Available(runtime)) return;
        if (File.Exists(runtime) || Directory.Exists(runtime))
            throw new IOException("The runtime location is occupied. Choose a different install folder.");
        string folder = String.IsNullOrWhiteSpace(archiveFolder) ? null : Local(archiveFolder);
        if (folder != null && !Directory.Exists(folder))
            throw new DirectoryNotFoundException("Cannot read the selected packages folder. " + folder);
        string parent = Path.GetDirectoryName(runtime);
        if (parent == null || new DriveInfo(Path.GetPathRoot(runtime)).AvailableFreeSpace < 48L * 1024 * 1024)
            throw new IOException("Choose an install location with at least 48 MiB free for Python and Pillow.");
        if (progress == null) progress = delegate { };
        using (var python = Package(folder, PythonFile, PythonUrl, PythonHash, 12663205, download, progress))
        using (var pillow = Package(folder, PillowFile, PillowUrl, PillowHash, 7281830, download, progress)) {
            progress("Installing private Python and Pillow...");
            Directory.CreateDirectory(Local(parent));
            string temp = ".zm-" + Guid.NewGuid().ToString("N");
            string stage = Local(Path.Combine(parent, temp));
            if (Directory.Exists(stage)) throw new IOException("Staging folder already exists.");
            Directory.CreateDirectory(stage);
            try {
                Unpack(python, stage);
                Unpack(pillow, stage);
                File.WriteAllText(Path.Combine(stage, "versions.json"),
                                  "{\"python\":\"3.14.11\",\"pillow\":\"13.0.0\"}");
                if (!Available(stage)) throw new InvalidDataException("Incomplete portable runtime.");
                Directory.Move(Local(stage), Local(runtime));
            } finally {
                if (Directory.Exists(stage) && Local(stage) == Path.Combine(parent, temp))
                    Directory.Delete(stage, true);
            }
        }
    }
}
