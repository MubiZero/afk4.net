using Microsoft.EntityFrameworkCore.Storage.ValueConversion;

namespace AFK4.Platform.Api.Data;

/// <summary>
/// Npgsql пишет в <c>timestamptz</c> только UTC. Клиент из Душанбе вправе прислать <c>+05:00</c>: это тот же
/// момент, и он приводится к UTC по дороге в базу, а не роняет запрос.
/// </summary>
internal sealed class UtcDateTimeOffsetConverter()
    : ValueConverter<DateTimeOffset, DateTimeOffset>(value => value.ToUniversalTime(), value => value);
