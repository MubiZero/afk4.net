# Выкатывает приложение Coolify и ждёт итога: общий шаг для staging и прода.
# Токен и адрес Coolify берутся из окружения (COOLIFY_API_TOKEN, COOLIFY_BASE_URL), в вывод токен не попадает.
param(
    [Parameter(Mandatory)] [string] $AppUuid,
    # Пусто: здоровье не проверяем (у Platform Control своя проверка контейнера в Coolify).
    [string] $HealthUrl = "",
    [switch] $ForceRebuild
)

$ErrorActionPreference = "Stop"

foreach ($name in @("COOLIFY_API_TOKEN", "COOLIFY_BASE_URL")) {
    if ([string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($name))) {
        throw "Required GitHub secret or variable is missing: $name"
    }
}
if ([string]::IsNullOrWhiteSpace($AppUuid)) {
    throw "Coolify application UUID is empty: check the GitHub variable that carries it."
}

$coolifyBaseUrl = $env:COOLIFY_BASE_URL.Trim().TrimEnd("/")
$appUuid = $AppUuid.Trim()
$headers = @{ Authorization = "Bearer $env:COOLIFY_API_TOKEN" }
$force = $ForceRebuild.IsPresent.ToString().ToLowerInvariant()
$deployUri = "$coolifyBaseUrl/api/v1/deploy?uuid=$([System.Uri]::EscapeDataString($appUuid))&force=$force"

Write-Host "Triggering Coolify deployment for app UUID $appUuid"
# POST, а не GET: Coolify сменил метод у этого эндпоинта и на GET отвечает
# «This endpoint has changed to a POST request» — деплой при этом не запускается.
$response = Invoke-RestMethod -Method Post -Uri $deployUri -Headers $headers -TimeoutSec 60
$deployment = @($response.deployments)[0]
if ($null -eq $deployment -or [string]::IsNullOrWhiteSpace([string]$deployment.deployment_uuid)) {
    $responseJson = $response | ConvertTo-Json -Depth 10
    throw "Coolify did not return a deployment_uuid. Response: $responseJson"
}

$deploymentUuid = [string]$deployment.deployment_uuid
Write-Host "Coolify deployment queued: deployment_uuid=$deploymentUuid"

$deploymentUri = "$coolifyBaseUrl/api/v1/deployments/$([System.Uri]::EscapeDataString($deploymentUuid))"
$successStatuses = @("finished", "success", "succeeded")
$failureStatuses = @("failed", "error", "cancelled", "canceled")

# Пуши идут пачкой (мерж десятка PR подряд), и Coolify подменяет очередь: наш deployment исчезает,
# а на его месте оказывается более свежий. Тогда опрос получает 404 — это не поломка деплоя, а «нас
# обогнали»: следующий запуск доведёт дело сам. Прочие сетевые ошибки — повод повторить, а не валить
# весь прогон с первого раза.
$transientFailures = 0
$finished = $false
for ($attempt = 1; $attempt -le 80; $attempt++) {
    try {
        $state = Invoke-RestMethod -Method Get -Uri $deploymentUri -Headers $headers -TimeoutSec 60
        $transientFailures = 0
    }
    catch {
        $statusCode = $_.Exception.Response.StatusCode.value__
        if ($statusCode -eq 404) {
            Write-Host "::warning::Coolify deployment $deploymentUuid is gone — superseded by a newer push. The newer run owns the deploy."
            exit 0
        }

        $transientFailures++
        if ($transientFailures -ge 3) {
            throw "Coolify deployment status could not be read three times in a row: $($_.Exception.Message)"
        }

        Write-Host "Coolify deployment status read failed (attempt ${attempt}, transient ${transientFailures}): $($_.Exception.Message)"
        Start-Sleep -Seconds 15
        continue
    }

    $status = ([string]$state.status).ToLowerInvariant()
    Write-Host "Coolify deployment $deploymentUuid status attempt ${attempt}: $status"

    if ($successStatuses -contains $status) {
        $finished = $true
        break
    }

    if ($failureStatuses -contains $status) {
        throw "Coolify deployment $deploymentUuid failed with status '$status'."
    }

    Start-Sleep -Seconds 15
}

if (-not $finished) {
    throw "Timed out waiting for Coolify deployment $deploymentUuid."
}
Write-Host "Coolify deployment finished successfully."

if (-not [string]::IsNullOrWhiteSpace($HealthUrl)) {
    $health = Invoke-RestMethod -Method Get -Uri $HealthUrl.Trim() -TimeoutSec 60
    if ($health.status -ne "ok") {
        $healthJson = $health | ConvertTo-Json -Depth 10
        throw "Health check did not return status=ok. Response: $healthJson"
    }

    Write-Host "Health check passed at $HealthUrl"
}
