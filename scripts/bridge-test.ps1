<#
  GUI Bridge manual test. Run it on the PC where Aria Desktop runs, with the bridge on.

    $env:ARIA_BRIDGE_TOKEN = '<token from Aria Settings > GUI Bridge>'
    powershell -ExecutionPolicy Bypass -File scripts\bridge-test.ps1

  With "Ask every action" on, click Allow on each prompt (or pick "Don't ask" while testing).
  It opens a throwaway Notepad file, clicks into it, types "hello aria", saves it,
  and checks the audit log. Prints PASS or FAIL for each step.
#>
param(
  [string]$Address = '',
  [string]$Token = $env:ARIA_BRIDGE_TOKEN,
  [string]$Log = (Join-Path $env:APPDATA 'aria-desktop\bridge-log.jsonl')
)
$ErrorActionPreference = 'Stop'
$script:failed = 0
function Step([string]$name, [bool]$ok, [string]$info = '') {
  if ($ok) { Write-Host ('PASS  ' + $name + $(if ($info) { '  (' + $info + ')' })) -ForegroundColor Green }
  else { $script:failed++; Write-Host ('FAIL  ' + $name + $(if ($info) { '  (' + $info + ')' })) -ForegroundColor Red }
}
if (-not $Token) { Write-Host 'Set $env:ARIA_BRIDGE_TOKEN to the token shown in Aria Settings > GUI Bridge.' -ForegroundColor Yellow; exit 2 }
if (-not $Address) {
  $ts = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -match '^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.' } | Select-Object -First 1
  if (-not $ts) { Write-Host 'No Tailscale (100.x) address found on this PC.' -ForegroundColor Yellow; exit 2 }
  $Address = 'http://' + $ts.IPAddress + ':47800'
}
$Auth = @{ Authorization = 'Bearer ' + $Token }
function Call([string]$path, $body = $null, [string]$method = 'POST', $headers = $Auth) {
  $p = @{ Uri = $Address + $path; Method = $method; Headers = $headers; TimeoutSec = 45; UseBasicParsing = $true }
  if ($body -ne $null) { $p.Body = ($body | ConvertTo-Json -Compress -Depth 5); $p.ContentType = 'application/json' }
  try { $r = Invoke-WebRequest @p; return @{ code = [int]$r.StatusCode; json = ($r.Content | ConvertFrom-Json) } }
  catch {
    $resp = $_.Exception.Response
    if ($resp) { $code = [int]$resp.StatusCode; $txt = (New-Object IO.StreamReader($resp.GetResponseStream())).ReadToEnd(); try { $j = $txt | ConvertFrom-Json } catch { $j = $null }; return @{ code = $code; json = $j } }
    return @{ code = 0; json = $null; error = $_.Exception.Message }
  }
}
Write-Host "Testing $Address" -ForegroundColor Cyan
$logStart = if (Test-Path $Log) { (Get-Content $Log).Count } else { 0 }

# 1. health
$h = Call '/health' $null 'GET'
Step 'health' ($h.code -eq 200 -and $h.json.bridge -eq 'on') ("v$($h.json.version), screenshot space $($h.json.screenshot.width)x$($h.json.screenshot.height), scale $($h.json.screen.scaleFactor)")
if ($h.code -ne 200) { Write-Host 'The bridge is not reachable; stopping.' -ForegroundColor Red; exit 1 }
$ratio = $h.json.screen.physicalWidth / $h.json.screenshot.width

# 2. wrong token
$bad = Call '/health' $null 'GET' @{ Authorization = 'Bearer wrong-token-wrong-token-wrong' }
Step 'wrong token is refused' ($bad.code -eq 401) "HTTP $($bad.code)"
$none = Call '/health' $null 'GET' @{}
Step 'missing token is refused' ($none.code -eq 401) "HTTP $($none.code)"

# 3. screenshot
$s = Call '/screenshot' @{ quality = 60 }
$okShot = $false
if ($s.code -eq 200) { $bytes = [Convert]::FromBase64String($s.json.image); $okShot = $bytes.Length -gt 1000 -and $bytes[0] -eq 0xFF -and $bytes[1] -eq 0xD8 }
Step 'screenshot' $okShot $(if ($s.code -eq 200) { "$($s.json.width)x$($s.json.height) JPEG, $([math]::Round($bytes.Length / 1024)) KB" } else { "HTTP $($s.code) $($s.json.message)" })

# 4. move the mouse and check where it landed
Add-Type -AssemblyName System.Windows.Forms
$m = Call '/move' @{ x = 200; y = 150 }
Start-Sleep -Milliseconds 150
$pos = [System.Windows.Forms.Cursor]::Position
$want = @([math]::Round(200 * $ratio), [math]::Round(150 * $ratio))
# PowerShell isn't DPI-aware, so Windows reports the cursor divided by the scale factor.
$sf = [double]$h.json.screen.scaleFactor
$near = { param($a, $b) [math]::Abs($a - $b) -le 1 }
$seen = ((& $near $pos.X $want[0]) -and (& $near $pos.Y $want[1])) -or ((& $near $pos.X ($want[0] / $sf)) -and (& $near $pos.Y ($want[1] / $sf)))
Step 'move' ($m.code -eq 200 -and $seen) "asked 200,150 -> physical $($want[0]),$($want[1]); Windows reports $($pos.X),$($pos.Y) at scale $sf"

# 5. Notepad: focus, click, type, save
$file = Join-Path $env:TEMP ('aria-bridge-test-' + [guid]::NewGuid().ToString('N').Substring(0, 8) + '.txt')
Set-Content -Path $file -Value '' -NoNewline
Start-Process notepad.exe $file
$name = Split-Path $file -Leaf
$target = $null
for ($i = 0; $i -lt 30 -and -not $target; $i++) {
  Start-Sleep -Milliseconds 300
  $w = Call '/windows' @{}
  if ($w.code -eq 200) { $target = $w.json.windows | Where-Object { $_.title -like "*$name*" } | Select-Object -First 1 }
}
Step 'windows lists Notepad' ([bool]$target) $(if ($target) { "$($target.process) at $($target.bounds.x),$($target.bounds.y) $($target.bounds.width)x$($target.bounds.height)" })
if ($target) {
  $f = Call '/focus' @{ titleContains = $name }
  Start-Sleep -Milliseconds 300
  $front = (Call '/windows' @{}).json.windows | Where-Object { $_.focused } | Select-Object -First 1
  $inFront = $f.code -eq 200 -and $front -and $front.title -like "*$name*"
  Step 'focus Notepad' $inFront $(if ($front) { 'in front: ' + $front.title } else { "HTTP $($f.code)" })
  # Never type unless the test file is the window in front.
  if (-not $inFront) { Write-Host 'Notepad is not in front, so the click and typing steps are skipped.' -ForegroundColor Yellow; $target = $null }
}
if ($target) {
  $cx = [math]::Round($target.bounds.x + $target.bounds.width / 2); $cy = [math]::Round($target.bounds.y + $target.bounds.height / 2)
  $c = Call '/click' @{ x = $cx; y = $cy }
  Step 'click in Notepad' ($c.code -eq 200) "at $cx,$cy -> physical $($c.json.physical.x),$($c.json.physical.y)"
  $t = Call '/type' @{ text = 'hello aria' }
  Step 'type "hello aria"' ($t.code -eq 200 -and $t.json.typed -eq 10) "HTTP $($t.code)"
  $k = Call '/key' @{ keys = @('ctrl', 's') }
  Step 'press Ctrl+S' ($k.code -eq 200) "HTTP $($k.code)"
  Start-Sleep -Milliseconds 800
  $text = (Get-Content $file -Raw -ErrorAction SilentlyContinue)
  if ($text) { $text = $text.TrimStart([char]0xFEFF) }
  Step 'Notepad file says "hello aria"' ($text -eq 'hello aria') ('file has: "' + $text + '"')
  Call '/key' @{ keys = @('ctrl', 'w') } | Out-Null
}

# 6. audit log
Start-Sleep -Milliseconds 300
$new = if (Test-Path $Log) { Get-Content $Log | Select-Object -Skip $logStart } else { @() }
$entries = $new | ForEach-Object { $_ | ConvertFrom-Json }
foreach ($e in @('/screenshot', '/move', '/windows', '/focus', '/click', '/type', '/key')) {
  $hit = $entries | Where-Object { $_.endpoint -eq $e -and $_.result -ne 'unauthorized' } | Select-Object -Last 1
  Step "audit log has $e" ([bool]$hit) $(if ($hit) { "$($hit.summary) -> $($hit.result)" })
}
$unauth = $entries | Where-Object { $_.result -eq 'unauthorized' }
Step 'audit log records the refused token' ([bool]$unauth)
Step 'audit log never contains the typed text' (-not ($new -join "`n").Contains('hello aria'))
Step 'audit log never contains the token' (-not ($new -join "`n").Contains($Token))
Remove-Item $file -ErrorAction SilentlyContinue

Write-Host ''
if ($script:failed) { Write-Host "$script:failed step(s) failed." -ForegroundColor Red; exit 1 } else { Write-Host 'All steps passed.' -ForegroundColor Green }
