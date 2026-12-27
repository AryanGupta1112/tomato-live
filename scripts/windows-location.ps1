# Explicitly opt in to a single real fix. No coordinates or tokens go to the console.
param([switch]$ShareWithLocalDemo)
$ErrorActionPreference = 'Stop'
if (-not $ShareWithLocalDemo) { throw 'Run with -ShareWithLocalDemo only on a private demo stack.' }
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$locator = [Windows.Devices.Geolocation.Geolocator,Windows.Devices.Geolocation,ContentType=WindowsRuntime]::new()
$geoType = [Windows.Devices.Geolocation.Geoposition,Windows.Devices.Geolocation,ContentType=WindowsRuntime]
$method = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
$operation = $locator.GetGeopositionAsync([TimeSpan]::FromSeconds(10),[TimeSpan]::FromSeconds(45))
$geoTask = $method.MakeGenericMethod($geoType).Invoke($null,@($operation))
if (-not $geoTask.Wait(50000)) { throw 'Location timed out' }
$fix = $geoTask.Result.Coordinate
if ($fix.PositionSource -in @('Default','Obfuscated','Unknown')) { throw 'No device location available' }
$base = 'http://127.0.0.1:3001/api'
$auth = Invoke-RestMethod -Uri "$base/auth/login" -Method Post -ContentType application/json -Body '{"email":"rider@tomato.live","password":"tomato-demo-123"}'
$headers = @{Authorization="Bearer $($auth.access_token)"}
$endpoint = "$base/riders/$($auth.user.entity_id)"
$point = @{lat=$fix.Point.Position.Latitude; lng=$fix.Point.Position.Longitude}
try {
    $response = Invoke-RestMethod -Uri "$endpoint/location" -Method Post -Headers $headers -ContentType application/json -Body ($point | ConvertTo-Json -Compress)
    if ($response.rider_id -ne $auth.user.entity_id -or [Math]::Abs($response.lat-$point.lat) -gt 0.000001 -or [Math]::Abs($response.lng-$point.lng) -gt 0.000001) { throw 'Location mismatch' }
    Write-Output "Real Windows fix accepted by local API. Source $($fix.PositionSource)"
} finally {
    $null = Invoke-RestMethod -Uri "$endpoint/offline" -Method Post -Headers $headers
}
