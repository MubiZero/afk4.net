using System.Text.Json.Serialization;
using AFK4.Shared.Contracts.Sessions;
using AFK4.Shared.Contracts.Shell;

namespace AFK4.Agent.Service.Enforcement;

public sealed record AgentRuntimeState(
    string State,
    bool IsLocked,
    Guid? ActiveSessionId,
    DateTimeOffset? LeaseExpiresAtUtc,
    DateTimeOffset UpdatedAtUtc,
    // Проводник для техника запустил агент — значит, при возврате в зал его и закрывать. Если
    // проводник работал до обслуживания (ПК ещё не переведён в киоск), он чужой и остаётся.
    bool MaintenanceDesktopOpened = false,
    // Когда ПК открылся игроку. По нему уборка отличает запущенное за сессию от того, что работало
    // раньше: утилиты мыши и звука, стартовавшие при входе в Windows, закрывать нельзя.
    DateTimeOffset? SessionStartedAtUtc = null,
    // Сессия идёт по офлайн-аренде Панели: сервер её не знает, и оплаченный срок аренды жёсткий,
    // льготное окно после обрыва связи на неё не распространяется. Состояние переживает перезапуск,
    // а подписанной аренды после него уже нет, поэтому признак хранится здесь.
    bool OfflineLease = false,
    // ПК заперт, а сессия жива (пауза, блокировка администратором, лимит долга): программы и входы
    // гостя на месте, уборка ждёт настоящего конца. В файлах прежних версий признака нет — false.
    bool SessionHeld = false)
{
    /// <summary>Закрыть экран, не заканчивая сессию: кто играл и с какого времени, запоминается.</summary>
    public static AgentRuntimeState Held(AgentRuntimeState running, DateTimeOffset updatedAtUtc) =>
        Locked(updatedAtUtc) with
        {
            ActiveSessionId = running.ActiveSessionId,
            SessionStartedAtUtc = running.SessionStartedAtUtc,
            OfflineLease = running.OfflineLease,
            SessionHeld = true
        };

    public static AgentRuntimeState Locked(DateTimeOffset updatedAtUtc)
    {
        return new AgentRuntimeState(
            PlayerShellStateNames.Locked,
            IsLocked: true,
            ActiveSessionId: null,
            LeaseExpiresAtUtc: null,
            updatedAtUtc);
    }

    /// <summary>
    /// Связь с платформой потеряна, но гость продолжает играть по уже подписанной аренде.
    ///
    /// Это состояние было заведено в контракте, оболочка умеет его показывать («связь потеряна,
    /// сессия продолжается»), а ставить его было некому: агент знал только «заперто» и
    /// «играем». Игрок узнавал об обрыве по внезапно погасшему экрану в конце льготного окна.
    /// </summary>
    public static AgentRuntimeState Grace(
        Guid sessionId,
        DateTimeOffset? leaseExpiresAtUtc,
        DateTimeOffset updatedAtUtc,
        DateTimeOffset? sessionStartedAtUtc = null,
        bool offlineLease = false)
    {
        return new AgentRuntimeState(
            PlayerShellStateNames.Grace,
            IsLocked: false,
            sessionId,
            leaseExpiresAtUtc,
            updatedAtUtc,
            SessionStartedAtUtc: sessionStartedAtUtc,
            OfflineLease: offlineLease);
    }

    /// <summary>
    /// ПК на обслуживании: открыт для техника, игрокам вход закрыт (спека оболочки, §6.5).
    /// <c>IsLocked</c> остаётся true: для платформы и обновлений это «за ПК нет игрока», а не
    /// «экран заперт». Состояние живёт файлом — перезапуск службы не возвращает машину в зал.
    /// </summary>
    public static AgentRuntimeState Maintenance(DateTimeOffset updatedAtUtc, bool desktopOpened = false)
    {
        return new AgentRuntimeState(
            PlayerShellStateNames.Maintenance,
            IsLocked: true,
            ActiveSessionId: null,
            LeaseExpiresAtUtc: null,
            updatedAtUtc,
            desktopOpened);
    }

    /// <summary>За ПК играют: по аренде или в льготном окне после обрыва связи.</summary>
    [JsonIgnore]
    public bool SessionRuns => State is PlayerShellStateNames.Active or PlayerShellStateNames.Grace;

    /// <summary>Сессия на этом ПК не кончилась: играют или экран закрыт на время.</summary>
    [JsonIgnore]
    public bool HasSession => SessionRuns || SessionHeld;

    public bool Holds(Guid sessionId) => SessionHeld && ActiveSessionId == sessionId;

    public static AgentRuntimeState Active(
        SessionLeaseDto lease,
        DateTimeOffset updatedAtUtc,
        DateTimeOffset? sessionStartedAtUtc = null)
    {
        return new AgentRuntimeState(
            PlayerShellStateNames.Active,
            IsLocked: false,
            lease.SessionId,
            lease.ExpiresAtUtc,
            updatedAtUtc,
            SessionStartedAtUtc: sessionStartedAtUtc ?? updatedAtUtc,
            OfflineLease: OfflineLeaseSigning.TryGetKeyId(lease.SignatureAlgorithm, out _));
    }
}
