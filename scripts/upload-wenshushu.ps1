param(
    [Parameter(Mandatory = $true)]
    [string]$FilePath
)

$ErrorActionPreference = 'Stop'
if (-not (Test-Path $FilePath)) { throw "File not found: $FilePath" }

$fileInfo = Get-Item $FilePath
$fileName = $fileInfo.Name
$fileSize = [int64]$fileInfo.Length
$blockSize = 4 * 1024 * 1024 # 4 MiB chunks

function ConvertTo-Base58([byte[]]$bytes) {
    $alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
    $bi = [System.Numerics.BigInteger]::Zero
    foreach ($b in $bytes) {
        $bi = ($bi * 256) + $b
    }
    $chars = New-Object System.Collections.Generic.List[char]
    $fiftyEight = [System.Numerics.BigInteger]::new(58)
    while ($bi -gt [System.Numerics.BigInteger]::Zero) {
        $rem = [System.Numerics.BigInteger]::Zero
        $bi = [System.Numerics.BigInteger]::DivRem($bi, $fiftyEight, [ref]$rem)
        $chars.Add($alphabet[[int]$rem])
    }
    foreach ($b in $bytes) {
        if ($b -eq 0) { $chars.Add('1') } else { break }
    }
    $chars.Reverse()
    return (-join $chars)
}

function Get-WssACode([string]$ts, [string]$token, [string]$jsonBody) {
    $utf8 = [System.Text.UTF8Encoding]::new($false)
    $md5 = [System.Security.Cryptography.MD5]::Create()
    $rawBytes = $utf8.GetBytes($jsonBody + $token)
    $hashBytes = $md5.ComputeHash($rawBytes)
    $md5Hex = ([BitConverter]::ToString($hashBytes) -replace '-', '').ToLowerInvariant()
    $b58Str = ConvertTo-Base58 ($utf8.GetBytes($md5Hex))
    $plain = $utf8.GetBytes($b58Str)

    $rev = $ts.ToCharArray()
    [Array]::Reverse($rev)
    $ivChars = New-Object char[] 8
    for ($i = 0; $i -lt 5; $i++) {
        $idx = [int][string]$rev[$i]
        $ivChars[$i] = $ts[$idx]
    }
    $ivChars[5] = '0'; $ivChars[6] = '0'; $ivChars[7] = '0'
    $ivBytes = [System.Text.Encoding]::ASCII.GetBytes((-join $ivChars))

    $des = [System.Security.Cryptography.DES]::Create()
    $des.Mode = [System.Security.Cryptography.CipherMode]::CBC
    $des.Padding = [System.Security.Cryptography.PaddingMode]::PKCS7
    $des.Key = $ivBytes
    $des.IV = $ivBytes
    $enc = $des.CreateEncryptor()
    $cipher = $enc.TransformFinalBlock($plain, 0, $plain.Length)
    $des.Dispose()
    return [Convert]::ToBase64String($cipher)
}

$handler = [System.Net.Http.HttpClientHandler]::new()
$handler.UseProxy = $false
$client = [System.Net.Http.HttpClient]::new($handler)
$client.Timeout = [TimeSpan]::FromSeconds(60)

function Invoke-WssPost([string]$url, [string]$json, [string]$token = '', [string]$reqTime = '', [string]$aCode = '') {
    $req = [System.Net.Http.HttpRequestMessage]::new([System.Net.Http.HttpMethod]::Post, $url)
    $req.Headers.TryAddWithoutValidation('Prod', 'com.wenshushu.web.pc') | Out-Null
    $req.Headers.TryAddWithoutValidation('Accept', 'application/json, text/plain, */*') | Out-Null
    $req.Headers.TryAddWithoutValidation('Referer', 'https://www.wenshushu.cn/') | Out-Null
    $req.Headers.TryAddWithoutValidation('Origin', 'https://www.wenshushu.cn') | Out-Null
    $req.Headers.TryAddWithoutValidation('Accept-Language', 'zh-CN, en;q=0.9') | Out-Null
    $req.Headers.TryAddWithoutValidation('User-Agent', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_6) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/11.1.2 Safari/605.1.15') | Out-Null
    if ($token) { $req.Headers.TryAddWithoutValidation('x-token', $token) | Out-Null }
    if ($reqTime) { $req.Headers.TryAddWithoutValidation('req-time', $reqTime) | Out-Null }
    if ($aCode) { $req.Headers.TryAddWithoutValidation('a-code', $aCode) | Out-Null }
    $req.Content = [System.Net.Http.StringContent]::new($json, [System.Text.UTF8Encoding]::new($false), 'application/json')
    $resp = $client.SendAsync($req).GetAwaiter().GetResult()
    $body = $resp.Content.ReadAsStringAsync().GetAwaiter().GetResult()
    return ($body | ConvertFrom-Json)
}

function Invoke-WssGet([string]$url) {
    $req = [System.Net.Http.HttpRequestMessage]::new([System.Net.Http.HttpMethod]::Get, $url)
    $req.Headers.TryAddWithoutValidation('Prod', 'com.wenshushu.web.pc') | Out-Null
    $req.Headers.TryAddWithoutValidation('Referer', 'https://www.wenshushu.cn/') | Out-Null
    $req.Headers.TryAddWithoutValidation('User-Agent', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_6) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/11.1.2 Safari/605.1.15') | Out-Null
    $resp = $client.SendAsync($req).GetAwaiter().GetResult()
    $body = $resp.Content.ReadAsStringAsync().GetAwaiter().GetResult()
    return ($body | ConvertFrom-Json)
}

Write-Output "Uploading $fileName ($fileSize bytes) to Wenshushu..."
$login = Invoke-WssPost 'https://www.wenshushu.cn/ap/login/anonymous' '{"dev_info":"{}"}'
if ($login.code -ne 0) { throw "Login failed: $($login | ConvertTo-Json -Compress)" }
$token = $login.data.token

$tResp = Invoke-WssGet 'https://www.wenshushu.cn/ag/time'
$reqTime = [string]$tResp.data.time

$addSendBody = (@{
    sender            = ''
    remark            = ''
    isextension       = $false
    trafficStatus     = 0
    notPreview        = $false
    downPreCountLimit = 0
    notDownload       = $false
    notSaveTo         = $false
    pwd               = ''
    expire            = '1'
    recvs             = @('social', 'public')
    file_size         = $fileSize
    file_count        = 1
} | ConvertTo-Json -Compress)
$aCode = Get-WssACode $reqTime $token $addSendBody
$sendResp = Invoke-WssPost 'https://www.wenshushu.cn/ap/task/addsend' $addSendBody $token $reqTime $aCode
if ($sendResp.code -ne 0) { throw "addsend failed: $($sendResp | ConvertTo-Json -Compress)" }
$bid = $sendResp.data.bid
$ufileid = $sendResp.data.ufileid
$tid = $sendResp.data.tid

$upIdBody = (@{
    boxid      = $bid
    preid      = $ufileid
    linkid     = $tid
    utype      = 'sendcopy'
    originUpid = ''
    length     = $fileSize
    count      = 1
} | ConvertTo-Json -Compress)
$upResp = Invoke-WssPost 'https://www.wenshushu.cn/ap/uploadv2/getupid' $upIdBody $token
if ($upResp.code -ne 0) { throw "getupid failed: $($upResp | ConvertTo-Json -Compress)" }
$upId = $upResp.data.upId

$totalParts = [int][Math]::Ceiling($fileSize / [double]$blockSize)
$sw = [System.Diagnostics.Stopwatch]::StartNew()
$fs = [System.IO.File]::OpenRead($FilePath)
try {
    $putClient = [System.Net.Http.HttpClient]::new($handler)
    $putClient.Timeout = [TimeSpan]::FromSeconds(120)
    $inFlight = New-Object System.Collections.Generic.List[object]
    $maxParallel = 6

    for ($part = 1; $part -le $totalParts; $part++) {
        $remaining = $fileSize - $fs.Position
        $chunkLen = [int][Math]::Min([int64]$blockSize, $remaining)
        $buf = New-Object byte[] $chunkLen
        $readTotal = 0
        while ($readTotal -lt $chunkLen) {
            $n = $fs.Read($buf, $readTotal, $chunkLen - $readTotal)
            if ($n -le 0) { break }
            $readTotal += $n
        }
        $psBody = (@{
            ispart = $true
            fname  = $fileName
            partnu = $part
            fsize  = $chunkLen
            upId   = $upId
        } | ConvertTo-Json -Compress)
        $psResp = Invoke-WssPost 'https://www.wenshushu.cn/ap/uploadv2/psurl' $psBody $token
        if ($psResp.code -ne 0) { throw "psurl part $part failed: $($psResp | ConvertTo-Json -Compress)" }
        $putUrl = $psResp.data.url

        $content = [System.Net.Http.ByteArrayContent]::new($buf)
        $content.Headers.ContentType = [System.Net.Http.Headers.MediaTypeHeaderValue]::new('application/octet-stream')
        $task = $putClient.PutAsync($putUrl, $content)
        $inFlight.Add(@{ part = $part; task = $task })

        if ($inFlight.Count -ge $maxParallel -or $part -eq $totalParts) {
            foreach ($item in $inFlight) {
                $r = $item.task.GetAwaiter().GetResult()
                if (-not $r.IsSuccessStatusCode) {
                    throw "PUT part $($item.part) failed: $($r.StatusCode)"
                }
                $r.Dispose()
            }
            $inFlight.Clear()
        }
    }
} finally {
    $fs.Dispose()
}
$sw.Stop()
Write-Output ("Uploaded {0} parts in {1:F1}s" -f $totalParts, $sw.Elapsed.TotalSeconds)

$compBody = (@{
    ispart   = $true
    fname    = $fileName
    location = @{ boxid = $bid; preid = $ufileid }
    upId     = $upId
} | ConvertTo-Json -Depth 4 -Compress)
$compResp = Invoke-WssPost 'https://www.wenshushu.cn/ap/uploadv2/complete' $compBody $token
if ($compResp.code -ne 0) { throw "complete failed: $($compResp | ConvertTo-Json -Compress)" }

for ($i = 0; $i -lt 30; $i++) {
    $procResp = Invoke-WssPost 'https://www.wenshushu.cn/ap/ufile/getprocess' (@{ processId = $upId } | ConvertTo-Json -Compress) $token
    if ($procResp.data.rst -eq 'success') { break }
    Start-Sleep -Seconds 1
}

$copyBody = (@{ bid = $bid; ufileid = $ufileid; tid = $tid } | ConvertTo-Json -Compress)
$copyResp = Invoke-WssPost 'https://www.wenshushu.cn/ap/task/copysend' $copyBody $token
if ($copyResp.code -ne 0) { throw "copysend failed: $($copyResp | ConvertTo-Json -Compress)" }
Write-Output ("PUBLIC_URL: {0}" -f $copyResp.data.public_url)
Write-Output ("MANAGE_URL: {0}" -f $copyResp.data.mgr_url)
