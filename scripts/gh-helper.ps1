param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('whoami', 'repos', 'ensure-repo', 'push-files', 'dispatch', 'runs', 'jobs', 'job-log', 'annotations', 'clone', 'set-visibility', 'download-artifact')]
    [string]$Action,
    [string]$Repo = 'paseo-ios15',
    [string]$Workflow = 'build-native-ios15-ipa.yml',
    [string]$PaseoRef = 'v0.12.0',
    [string]$IosTarget = '15.0',
    [string]$RunId = '',
    [string]$JobId = '',
    [string]$ArtifactName = '',
    [string]$OutDir = 'D:\llama.cpp\paseo\dist',
    [string]$CommitMsg = 'Update Paseo iOS 15.0 downgrade build workflow',
    [int]$Tail = 120,
    [ValidateSet('public', 'private')]
    [string]$Visibility = 'private'
)

$ErrorActionPreference = 'Stop'
$Owner = 'lendy1241-pixel'

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class WinCred {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct CREDENTIAL {
        public uint Flags;
        public uint Type;
        public string TargetName;
        public string Comment;
        public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
        public uint CredentialBlobSize;
        public IntPtr CredentialBlob;
        public uint Persist;
        public uint AttributeCount;
        public IntPtr Attributes;
        public string TargetAlias;
        public string UserName;
    }

    [DllImport("advapi32.dll", EntryPoint = "CredReadW", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CredRead(string target, uint type, uint reservedFlag, out IntPtr credentialPtr);

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern void CredFree(IntPtr buffer);

    public static string ReadGenericSecret(string target) {
        IntPtr ptr;
        if (!CredRead(target, 1, 0, out ptr)) return null;
        try {
            var cred = Marshal.PtrToStructure<CREDENTIAL>(ptr);
            if (cred.CredentialBlob == IntPtr.Zero || cred.CredentialBlobSize == 0) return null;
            byte[] bytes = new byte[cred.CredentialBlobSize];
            Marshal.Copy(cred.CredentialBlob, bytes, 0, (int)cred.CredentialBlobSize);
            string utf8 = Encoding.UTF8.GetString(bytes).TrimEnd('\0');
            if (utf8.StartsWith("go-keyring-base64:")) {
                return Encoding.UTF8.GetString(Convert.FromBase64String(utf8.Substring("go-keyring-base64:".Length))).Trim();
            }
            if (utf8.StartsWith("gho_") || utf8.StartsWith("ghp_") || utf8.StartsWith("github_pat_")) {
                return utf8.Trim();
            }
            string utf16 = Encoding.Unicode.GetString(bytes).TrimEnd('\0');
            if (utf16.StartsWith("go-keyring-base64:")) {
                return Encoding.UTF8.GetString(Convert.FromBase64String(utf16.Substring("go-keyring-base64:".Length))).Trim();
            }
            return utf16.Trim();
        } finally {
            CredFree(ptr);
        }
    }
}
"@

$token = [WinCred]::ReadGenericSecret("gh:github.com:$Owner")
if (-not $token) { throw "Could not read GitHub credential from Windows Credential Manager" }

$headers = @{
    Authorization          = "Bearer $token"
    Accept                 = "application/vnd.github+json"
    'User-Agent'           = "paseo-ios15-builder"
    'X-GitHub-Api-Version' = "2022-11-28"
}

function Invoke-GhApi([string]$Method, [string]$Path, $Body = $null) {
    $uri = if ($Path -match '^https://') { $Path } else { "https://api.github.com$Path" }
    $params = @{ Method = $Method; Uri = $uri; Headers = $headers }
    if ($null -ne $Body) {
        $params.ContentType = 'application/json; charset=utf-8'
        $params.Body = [System.Text.Encoding]::UTF8.GetBytes(($Body | ConvertTo-Json -Depth 10 -Compress))
    }
    return Invoke-RestMethod @params
}

switch ($Action) {
    'whoami' {
        $me = Invoke-GhApi GET '/user'
        Write-Output "LOGIN: $($me.login)"
    }
    'repos' {
        $repos = Invoke-GhApi GET '/user/repos?per_page=30&sort=updated'
        foreach ($r in $repos) {
            Write-Output ("{0} (private={1}, default={2})" -f $r.full_name, $r.private, $r.default_branch)
        }
    }
    'ensure-repo' {
        try {
            $r = Invoke-GhApi GET "/repos/$Owner/$Repo"
            Write-Output "REPO_EXISTS: $($r.full_name) (private=$($r.private), default=$($r.default_branch))"
        } catch {
            $created = Invoke-GhApi POST '/user/repos' @{
                name        = $Repo
                private     = $true
                auto_init   = $true
                description = 'Paseo iOS 15.0 TrollStore native downgrade cloud build'
            }
            Write-Output "REPO_CREATED: $($created.full_name) (private=$($created.private))"
        }
        try {
            Invoke-GhApi PUT "/repos/$Owner/$Repo/actions/permissions" @{
                enabled         = $true
                allowed_actions = 'all'
            } | Out-Null
            Write-Output "ACTIONS_ENABLED"
        } catch {
            Write-Output "ACTIONS_NOTE: $($_.Exception.Message)"
        }
    }
    'push-files' {
        $ref = Invoke-GhApi GET "/repos/$Owner/$Repo/git/ref/heads/main"
        $headSha = $ref.object.sha
        $commit = Invoke-GhApi GET "/repos/$Owner/$Repo/git/commits/$headSha"
        $baseTree = $commit.tree.sha

        $root = 'D:\llama.cpp\paseo'
        $files = @(
            '.github/workflows/build-native-ios15-ipa.yml',
            '.github/workflows/build-trollstore-ipa.yml',
            'scripts/patch-v0120-ios15.mjs',
            'scripts/hybrid-patches/react-native+0.81.5.patch',
            'scripts/hybrid-patches/react-native-gesture-handler+2.28.0.patch',
            'scripts/hybrid-patches/host-password-prompt.tsx',
            'scripts/hybrid-patches/live-dictation/providers/types.ts',
            'scripts/hybrid-patches/live-dictation/providers/doubao.ts',
            'scripts/hybrid-patches/live-dictation/providers/index.ts',
            'scripts/hybrid-patches/live-dictation/settings.ts',
            'scripts/hybrid-patches/live-dictation/use-live-dictation.ts',
            'scripts/hybrid-patches/live-dictation/live-mic-icon.tsx',
            'scripts/hybrid-patches/live-dictation/live-dictation-settings.tsx',
            'scripts/hybrid-patches/motion/haptics.ts',
            'scripts/hybrid-patches/motion/press-scale.tsx',
            'scripts/hybrid-patches/motion/trailing-action.tsx',
            'scripts/hybrid-patches/motion/send-bubble.tsx',
            'scripts/hybrid-patches/svg-preview.tsx',
            'scripts/hybrid-patches/Paseo-push.entitlements',
            'scripts/hybrid-patches/icon-light-blue.png',
            'scripts/hybrid-patches/splash-icon-light-blue.png',
            'scripts/gh-helper.ps1',
            'scripts/upload-wenshushu.ps1',
            'ios-shell/project.yml',
            'ios-shell/Sources/Info.plist',
            'ios-shell/Sources/PaseoIOS15App.swift',
            'ios15-polyfill.js',
            'patcher.mjs',
            'server.mjs',
            'package.json',
            'README.md'
        )
        $treeEntries = @()
        foreach ($rel in $files) {
            $full = Join-Path $root ($rel -replace '/', '\')
            if (-not (Test-Path $full)) { continue }
            $bytes = [System.IO.File]::ReadAllBytes($full)
            $blob = Invoke-GhApi POST "/repos/$Owner/$Repo/git/blobs" @{
                content  = [Convert]::ToBase64String($bytes)
                encoding = 'base64'
            }
            $treeEntries += @{
                path = $rel
                mode = '100644'
                type = 'blob'
                sha  = $blob.sha
            }
            Write-Output "BLOB: $rel ($($blob.sha.Substring(0,7)))"
        }
        $newTree = Invoke-GhApi POST "/repos/$Owner/$Repo/git/trees" @{
            base_tree = $baseTree
            tree      = $treeEntries
        }
        $newCommit = Invoke-GhApi POST "/repos/$Owner/$Repo/git/commits" @{
            message = $CommitMsg
            tree    = $newTree.sha
            parents = @($headSha)
        }
        Invoke-GhApi PATCH "/repos/$Owner/$Repo/git/refs/heads/main" @{
            sha   = $newCommit.sha
            force = $false
        } | Out-Null
        Write-Output "PUSHED_COMMIT: $($newCommit.sha)"
    }
    'dispatch' {
        Invoke-GhApi POST "/repos/$Owner/$Repo/actions/workflows/$Workflow/dispatches" @{
            ref    = 'main'
            inputs = @{
                paseo_ref        = $PaseoRef
                ios_target       = $IosTarget
                upload_temp_link = 'false'
            }
        } | Out-Null
        Write-Output "DISPATCHED: $Workflow (ref=$PaseoRef, ios=$IosTarget) on $Owner/$Repo"
    }
    'runs' {
        $runs = Invoke-GhApi GET "/repos/$Owner/$Repo/actions/runs?per_page=5"
        foreach ($r in $runs.workflow_runs) {
            Write-Output ("RUN #{0} | {1} | status={2} | conclusion={3} | {4}" -f $r.id, $r.name, $r.status, $r.conclusion, $r.created_at)
        }
    }
    'jobs' {
        $jobs = Invoke-GhApi GET "/repos/$Owner/$Repo/actions/runs/$RunId/jobs"
        foreach ($j in $jobs.jobs) {
            Write-Output ("JOB #{0} | {1} | status={2} | conclusion={3}" -f $j.id, $j.name, $j.status, $j.conclusion)
            foreach ($s in $j.steps) {
                Write-Output ("  [{0}/{1}] {2}" -f $s.status, $s.conclusion, $s.name)
            }
        }
    }
    'job-log' {
        $uri = "https://api.github.com/repos/$Owner/$Repo/actions/jobs/$JobId/logs"
        $resp = Invoke-WebRequest -UseBasicParsing -Headers $headers -Uri $uri
        $lines = ($resp.Content -split "`n")
        if ($Tail -gt 0) { $lines | Select-Object -Last $Tail } else { $lines }
    }
    'clone' {
        # Full clone (all history) for audits; token passed as a header, never stored in the remote URL.
        $basic = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes("x-access-token:$token"))
        git -c credential.helper= -c "http.extraHeader=Authorization: Basic $basic" clone --quiet "https://github.com/$Owner/$Repo.git" $OutDir
        if ($LASTEXITCODE -ne 0) { throw "git clone failed ($LASTEXITCODE)" }
        Write-Output "CLONED_TO: $OutDir"
    }
    'set-visibility' {
        $r = Invoke-GhApi PATCH "/repos/$Owner/$Repo" @{ private = ($Visibility -eq 'private') }
        Write-Output "VISIBILITY: $($r.full_name) private=$($r.private) url=$($r.html_url)"
    }
    'annotations' {
        # Why a job failed without a log (e.g. runner/billing/quota problems): check-run annotations.
        $notes = Invoke-GhApi GET "/repos/$Owner/$Repo/check-runs/$JobId/annotations"
        foreach ($n in $notes) {
            Write-Output ("[{0}] {1}: {2}" -f $n.annotation_level, $n.title, $n.message)
        }
        if (-not $notes) { Write-Output "NO_ANNOTATIONS" }
    }
    'download-artifact' {
        New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
        $arts = Invoke-GhApi GET "/repos/$Owner/$Repo/actions/runs/$RunId/artifacts"
        foreach ($a in $arts.artifacts) {
            Write-Output ("ARTIFACT: {0} ({1} bytes) id={2}" -f $a.name, $a.size_in_bytes, $a.id)
            if (-not $ArtifactName -or $a.name -eq $ArtifactName) {
                $zipPath = Join-Path $OutDir ($a.name + '.zip')
                Invoke-WebRequest -UseBasicParsing -Headers $headers -Uri $a.archive_download_url -OutFile $zipPath
                Write-Output "SAVED_ZIP: $zipPath"
                Expand-Archive -Path $zipPath -DestinationPath $OutDir -Force
                Write-Output "EXTRACTED_TO: $OutDir"
            }
        }
    }
}
