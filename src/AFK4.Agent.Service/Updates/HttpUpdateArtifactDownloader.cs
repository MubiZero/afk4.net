using System.Net;
using System.Net.Http.Headers;
using AFK4.Shared.Contracts.Updates;
using Microsoft.Extensions.Options;

namespace AFK4.Agent.Service.Updates;

public sealed class HttpUpdateArtifactDownloader(
    IHttpClientFactory httpClientFactory,
    IOptions<AgentOptions> options) : IUpdateArtifactDownloader
{
    public const string PartialExtension = ".partial";

    public async Task<DownloadedUpdateArtifact> DownloadAsync(
        ComponentUpdateInstructionDto instruction,
        CancellationToken cancellationToken)
    {
        if (!Uri.TryCreate(instruction.ArtifactUri, UriKind.Absolute, out var artifactUri))
        {
            throw new InvalidOperationException("Update artifact URI must be absolute.");
        }

        Directory.CreateDirectory(options.Value.UpdateStagingDirectory);
        DeleteStaleTemporaryFiles(options.Value.UpdateStagingDirectory);
        var filePath = Path.Combine(
            options.Value.UpdateStagingDirectory,
            CreateArtifactFileName(instruction, artifactUri));
        if (File.Exists(filePath))
        {
            var existingLength = new FileInfo(filePath).Length;
            if (instruction.SizeBytes > 0 && existingLength == instruction.SizeBytes)
            {
                return new DownloadedUpdateArtifact(instruction, filePath, existingLength);
            }

            File.Delete(filePath);
        }

        // Недокачанное копится в одном файле на пакет и после обрыва докачивается с места разрыва
        // (Range): на медленном канале клуба 60 МБ иначе начинались бы заново каждые пять минут.
        // Размер пакета известен из подписанных метаданных, целостность проверяет хеш после загрузки.
        var partialPath = $"{filePath}{PartialExtension}";
        var resumable = instruction.SizeBytes > 0;
        var resumeFrom = resumable && File.Exists(partialPath) ? new FileInfo(partialPath).Length : 0;
        if (resumeFrom <= 0 || resumeFrom >= instruction.SizeBytes)
        {
            TryDelete(partialPath);
            resumeFrom = 0;
        }

        // Предел — на тишину, а не на всю загрузку: медленная, но живая сеть клуба докачает пакет,
        // а соединение, которое замолчало, больше не вешает цикл обновлений до перезапуска службы.
        var stallTimeout = options.Value.UpdateDownloadStallTimeout;
        using var stall = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        stall.CancelAfter(stallTimeout);
        var completed = false;

        try
        {
            var client = httpClientFactory.CreateClient("updates");
            using var request = new HttpRequestMessage(HttpMethod.Get, artifactUri);
            if (resumeFrom > 0)
            {
                request.Headers.Range = new RangeHeaderValue(resumeFrom, null);
            }

            using var response = await client.SendAsync(
                request,
                HttpCompletionOption.ResponseHeadersRead,
                stall.Token);
            if (resumeFrom > 0 && response.StatusCode == HttpStatusCode.RequestedRangeNotSatisfiable)
            {
                // Недокачанный файл не сходится с тем, что лежит на сервере: следующая проверка начнёт с нуля.
                TryDelete(partialPath);
                throw new IOException("Update artifact could not be resumed; the download restarts on the next check.");
            }

            response.EnsureSuccessStatusCode();
            // Сервер мог проигнорировать Range и отдать пакет целиком: тогда пишем с начала.
            var append = resumeFrom > 0
                && response.StatusCode == HttpStatusCode.PartialContent
                && response.Content.Headers.ContentRange?.From == resumeFrom;

            using (var source = await response.Content.ReadAsStreamAsync(stall.Token))
            using (var target = new FileStream(
                partialPath,
                append ? FileMode.Append : FileMode.Create,
                FileAccess.Write,
                FileShare.None,
                bufferSize: 81920,
                useAsync: true))
            {
                var buffer = new byte[81920];
                int read;
                while ((read = await source.ReadAsync(buffer, stall.Token)) > 0)
                {
                    await target.WriteAsync(buffer.AsMemory(0, read), cancellationToken);
                    stall.CancelAfter(stallTimeout);
                }

                await target.FlushAsync(cancellationToken);
            }

            var downloadedLength = new FileInfo(partialPath).Length;
            if (instruction.SizeBytes > 0 && downloadedLength != instruction.SizeBytes)
            {
                TryDelete(partialPath);
                throw new IOException("Downloaded update artifact size does not match package metadata.");
            }

            File.Move(partialPath, filePath, overwrite: true);
            completed = true;

            return new DownloadedUpdateArtifact(
                instruction,
                filePath,
                downloadedLength);
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            // Повторится на следующей проверке: TimeoutException координатор считает временным сбоем.
            throw new TimeoutException($"Update download was silent for {stallTimeout}.");
        }
        finally
        {
            // Без известного размера докачивать не к чему: такой обрывок не оставляем.
            if (!completed && !resumable)
            {
                TryDelete(partialPath);
            }
        }
    }

    /// <summary>
    /// Недокачанные пакеты остаются только после жёсткого обрыва (служба убита посреди загрузки): имя у каждой
    /// попытки новое, и сами они не уберутся. Свежие не трогаем: рядом может качаться другой пакет.
    /// </summary>
    private static void DeleteStaleTemporaryFiles(string directory)
    {
        foreach (var path in Directory.EnumerateFiles(directory, "*.tmp", SearchOption.TopDirectoryOnly))
        {
            if (DateTime.UtcNow - File.GetLastWriteTimeUtc(path) > TimeSpan.FromHours(1))
            {
                TryDelete(path);
            }
        }

        // Недокачанный пакет живёт до суток: дольше его раскатку, скорее всего, сменила новая.
        foreach (var path in Directory.EnumerateFiles(directory, $"*{PartialExtension}", SearchOption.TopDirectoryOnly))
        {
            if (DateTime.UtcNow - File.GetLastWriteTimeUtc(path) > TimeSpan.FromDays(1))
            {
                TryDelete(path);
            }
        }
    }

    private static string CreateArtifactFileName(ComponentUpdateInstructionDto instruction, Uri artifactUri)
    {
        var extension = Path.GetExtension(artifactUri.LocalPath);
        if (string.IsNullOrWhiteSpace(extension))
        {
            extension = ".pkg";
        }

        return $"{Sanitize(instruction.Component)}-{Sanitize(instruction.Version)}-{instruction.UpdatePackageId:N}{extension}";
    }

    private static string Sanitize(string value)
    {
        var invalid = Path.GetInvalidFileNameChars();
        var chars = value
            .Trim()
            .Select(character => invalid.Contains(character) ? '_' : character)
            .ToArray();

        return new string(chars);
    }

    private static void TryDelete(string path)
    {
        try
        {
            if (File.Exists(path))
            {
                File.Delete(path);
            }
        }
        catch (IOException)
        {
        }
        catch (UnauthorizedAccessException)
        {
        }
    }
}
