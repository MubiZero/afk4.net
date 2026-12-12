using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using AFK4.Platform.Api.Notifications;
using MailKit.Security;
using Microsoft.Extensions.Options;

namespace AFK4.Platform.Api.Tests.Notifications;

public sealed class MailKitSmtpTransportTests
{
    [Fact]
    public void ResolveSecureOptions_StartTlsRequested_DemandsStartTls()
    {
        Assert.Equal(SecureSocketOptions.StartTls, MailKitSmtpTransport.ResolveSecureOptions(useStartTls: true, port: 587));
    }

    // 465 — implicit TLS. Без явного SslOnConnect сюда попадал бы Auto, а он при неудаче с TLS
    // продолжает без шифрования — и следом уходит пароль ящика.
    [Fact]
    public void ResolveSecureOptions_ImplicitTlsPort_ConnectsOverTlsFromTheStart()
    {
        Assert.Equal(SecureSocketOptions.SslOnConnect, MailKitSmtpTransport.ResolveSecureOptions(useStartTls: false, port: 465));
    }

    [Fact]
    public void ResolveSecureOptions_PlainPortWithoutStartTls_LeavesTheChoiceToMailKit()
    {
        Assert.Equal(SecureSocketOptions.Auto, MailKitSmtpTransport.ResolveSecureOptions(useStartTls: false, port: 25));
    }

    // SMTP-сервер принял соединение и молчит (нет приветствия): письмо не висит две минуты MailKit по умолчанию.
    [Fact]
    public async Task SendAsync_AServerThatNeverGreets_FailsAfterTheConfiguredTimeout()
    {
        using var silent = new TcpListener(IPAddress.Loopback, 0);
        silent.Start();
        var port = ((IPEndPoint)silent.LocalEndpoint).Port;
        var transport = new MailKitSmtpTransport(Options.Create(new NotificationOptions
        {
            SmtpHost = "127.0.0.1",
            SmtpPort = port,
            UseStartTls = false,
            SmtpTimeoutSeconds = 1
        }));
        var message = new SmtpMessage("from@club.test", "Club", "to@player.test", "Reset", "text", "<p>html</p>");

        var timer = Stopwatch.StartNew();
        await Assert.ThrowsAnyAsync<Exception>(() => transport.SendAsync(message, CancellationToken.None));

        Assert.True(timer.Elapsed < TimeSpan.FromSeconds(15), $"waited {timer.Elapsed}");
    }
}
