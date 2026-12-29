# Выкатывает приложение Coolify и ждёт итога: общий шаг для staging и прода.
# Токен и адрес Coolify берутся из окружения (COOLIFY_API_TOKEN, COOLIFY_BASE_URL), в вывод токен не попадает.
param(
    [Parameter(Mandatory)] [string] $AppUuid,
    # Пусто: здоровье не проверяем (у Platform Control своя проверка контейнера в Coolify).
    [string] $HealthUrl = "",
    # Коммит, который обязан ответить в /api/health после выкладки. Пусто: не сверяем.
    [string] $ExpectedCommit = "",
    # Только staging: пуши идут пачкой, и пропавший deployment значит, что нас обогнал более свежий.
    # В проде выпуск один, и пропажа без подтверждения новой версии это провал.
    [switch] $AllowSupersede,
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
# а на его месте оказывается более свежий. Тогда опрос получает 404: на staging это «нас обогнали»,
# следующий запуск доведёт дело сам. Прочие сетевые ошибки — повод повторить, а не валить весь прогон
# с первого раза.
$transientFailures = 0
$finished = $false
$gone = $false
for ($attempt = 1; $attempt -le 80; $attempt++) {
    try {
        $state = Invoke-RestMethod -Method Get -Uri $deploymentUri -Headers $headers -TimeoutSec 60
        $transientFailures = 0
    }
    catch {
        $statusCode = $_.Exception.Response.StatusCode.value__
        if ($statusCode -eq 404) {
            if ($AllowSupersede) {
                Write-Host "::warning::Coolify deployment $deploymentUuid is gone — superseded by a newer push. The newer run owns the deploy."
                exit 0
            }
            if ([string]::IsNullOrWhiteSpace($HealthUrl) -or [string]::IsNullOrWhiteSpace($ExpectedCommit)) {
                throw "Coolify deployment $deploymentUuid is gone (404): nothing proves this release was deployed."
            }
            Write-Host "::warning::Coolify deployment $deploymentUuid is gone (404); only the version at $HealthUrl can confirm it."
            $gone = $true
            break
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

if (-not $finished -and -not $gone) {
    throw "Timed out waiting for Coolify deployment $deploymentUuid."
}
if ($finished) {
    Write-Host "Coolify deployment finished successfully."
}

if ([string]::IsNullOrWhiteSpace($HealthUrl)) {
    exit 0
}

# Новый контейнер принимает запросы не сразу, а /api/health одинаково отвечает и на старой сборке:
# ждём нужный коммит и готовность (база отвечает).
$healthUri = $HealthUrl.Trim()
$problem = ""
for ($attempt = 1; $attempt -le 20; $attempt++) {
    try {
        $health = Invoke-RestMethod -Method Get -Uri $healthUri -TimeoutSec 60
        $ready = Invoke-RestMethod -Method Get -Uri "$healthUri/ready" -TimeoutSec 60
        # Не хеш («unknown» и подобное) значит, что Coolify коммит в сборку не передал.
        $running = [string]$health.commit
        if ($running -notmatch '^[0-9a-f]{40}$') { $running = "" }
        if ($health.status -ne "ok" -or $ready.status -ne "ok") {
            $problem = "Health check did not return status=ok. Response: $($health.status), ready: $($ready.status)"
        }
        elseif ([string]::IsNullOrWhiteSpace($ExpectedCommit) -or $running -eq $ExpectedCommit) {
            Write-Host "Health check passed at $healthUri"
            exit 0
        }
        elseif ([string]::IsNullOrWhiteSpace($running) -and -not $gone) {
            Write-Host "::warning::$healthUri does not report its commit, so the running version is unverified. Enable 'Include Source Commit in Build' in Coolify."
            exit 0
        }
        else {
            $problem = "$healthUri runs commit '$running', expected '$ExpectedCommit'."
        }
    }
    catch {
        $problem = "Health check failed: $($_.Exception.Message)"
    }

    Write-Host "Waiting for the new version (attempt ${attempt}): $problem"
    Start-Sleep -Seconds 15
}

throw $problem
