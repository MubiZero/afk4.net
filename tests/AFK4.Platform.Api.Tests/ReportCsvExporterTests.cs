using AFK4.Platform.Api.Audit;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Platform.Analytics;
using AFK4.Platform.Api.Reports;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Reports;

namespace AFK4.Platform.Api.Tests;

public sealed class ReportCsvExporterTests
{
    private static readonly Guid OrganizationId = Guid.Parse("0c04d6c0-bfa8-4e26-9263-fc0d307d0f08");
    private static readonly Guid BranchId = Guid.Parse("acfc0212-967f-4d84-94be-9003387b09c2");
    private static readonly Guid ShiftId = Guid.Parse("11111111-1111-4111-8111-111111111111");
    private static readonly Guid ManagerId = Guid.Parse("22222222-2222-4222-8222-222222222222");
    private static readonly Guid StaffUserId = Guid.Parse("3db1367b-88c6-4b1c-99c3-bcbb5f4d5134");

    // Файл читает владелец: по-русски, в сомони, по времени клуба, без идентификаторов.
    private static readonly ReportCsvContext Russian = new(
        "ru",
        BranchLocalTime.ResolveZone("Asia/Dushanbe"),
        new Dictionary<Guid, string> { [StaffUserId] = "Фаррух" },
        new Dictionary<Guid, string>());

    [Fact]
    public void ExportSalesReport_WritesCostOfGoodsColumns()
    {
        var report = new SalesReportResultDto(
            [
                new SalesReportRowDto(
                    Guid.Parse("77777777-7777-4777-8777-777777777777"),
                    OrganizationId,
                    BranchId,
                    ShiftId,
                    StaffUserId,
                    "refunded",
                    new MoneyDto("TJS", 2400),
                    new MoneyDto("TJS", 2400),
                    new MoneyDto("TJS", -2400),
                    1,
                    2,
                    DateTimeOffset.Parse("2026-05-14T12:00:00Z"),
                    DateTimeOffset.Parse("2026-05-14T12:01:00Z"),
                    DateTimeOffset.Parse("2026-05-14T12:02:00Z"),
                    null,
                    new MoneyDto("TJS", 800),
                    new MoneyDto("TJS", -800),
                    new MoneyDto("TJS", 0))
            ],
            50,
            new MoneyDto("TJS", 2400),
            new MoneyDto("TJS", -2400),
            new MoneyDto("TJS", 0),
            new MoneyDto("TJS", 800),
            new MoneyDto("TJS", -800),
            new MoneyDto("TJS", 0));

        var csv = ReportCsvExporter.ExportSalesReport(report, Russian);

        Assert.StartsWith(
            "Создан,Оплачен,Возвращён,Сотрудник,Статус,Сумма,Оплачено,Возвращено,Позиций,Кол-во,Себестоимость,Валюта\r\n",
            csv);
        Assert.Contains("2026-05-14 17:00,2026-05-14 17:01,2026-05-14 17:02,Фаррух,Возвращён,24.00,24.00,-24.00,1,2,0.00,TJS\r\n", csv);
    }

    [Fact]
    public void ExportSalesReport_MixedPaymentRefund_WritesOneReconciledSaleRow()
    {
        var saleId = Guid.Parse("88888888-8888-4888-8888-888888888888");
        var report = new SalesReportResultDto(
            [
                new SalesReportRowDto(
                    saleId,
                    OrganizationId,
                    BranchId,
                    ShiftId,
                    StaffUserId,
                    "refunded",
                    new MoneyDto("TJS", 10_000),
                    new MoneyDto("TJS", 10_000),
                    new MoneyDto("TJS", -10_000),
                    1,
                    2,
                    DateTimeOffset.Parse("2026-05-14T12:00:00Z"),
                    DateTimeOffset.Parse("2026-05-14T12:01:00Z"),
                    DateTimeOffset.Parse("2026-05-14T12:02:00Z"),
                    null,
                    new MoneyDto("TJS", 3_000),
                    new MoneyDto("TJS", -3_000),
                    new MoneyDto("TJS", 0))
            ],
            50,
            new MoneyDto("TJS", 10_000),
            new MoneyDto("TJS", -10_000),
            new MoneyDto("TJS", 0),
            new MoneyDto("TJS", 3_000),
            new MoneyDto("TJS", -3_000),
            new MoneyDto("TJS", 0));

        var csv = ReportCsvExporter.ExportSalesReport(report, Russian);

        Assert.Equal(2, csv.Split("\r\n", StringSplitOptions.RemoveEmptyEntries).Length);
        Assert.Contains("Фаррух,Возвращён,100.00,100.00,-100.00,1,2,0.00,TJS", csv);
        Assert.DoesNotContain(saleId.ToString("D"), csv);
    }

    [Fact]
    public void ExportShiftReport_WritesHeaderAndRows()
    {
        var report = new ShiftReportResultDto(
            [
                new ShiftReportRowDto(
                    ShiftId,
                    OrganizationId,
                    BranchId,
                    StaffUserId,
                    null,
                    "open",
                    new MoneyDto("TJS", 50000),
                    new MoneyDto("TJS", 1500),
                    new MoneyDto("TJS", 2400),
                    new MoneyDto("TJS", -500),
                    new MoneyDto("TJS", 10000),
                    new MoneyDto("TJS", 63400),
                    null,
                    null,
                    DateTimeOffset.Parse("2026-05-14T09:00:00Z"),
                    null,
                    // Из 24 наличными за игру 15: бар в выгрузке, как на экране, получает остаток.
                    GameCashTotal: new MoneyDto("TJS", 1500),
                    SignOffStaffUserId: ManagerId,
                    SignOffReason: "недостача")
            ],
            Limit: 50);

        var csv = ReportCsvExporter.ExportShiftReport(report, Russian);

        Assert.StartsWith("Открыта,Закрыта,Открыл,Закрыл,Статус,", csv);
        Assert.Contains("Бар наличными,Игра наличными,", csv);
        Assert.DoesNotContain("op.", csv);
        Assert.Contains("2026-05-14 14:00,,Фаррух,,Открыта,500.00,15.00,9.00,15.00,-5.00,100.00,634.00,,,", csv);
        Assert.Contains(",недостача,TJS\r\n", csv);
    }

    [Fact]
    public void ExportOperatorActionReport_EscapesCsvValues()
    {
        var report = new OperatorActionReportResultDto(
            [
                new OperatorActionReportRowDto(
                    ManagerId,
                    "Manager, \"One\"",
                    "pos.sale.refund",
                    "Succeeded",
                    Count: 2,
                    FirstAtUtc: DateTimeOffset.Parse("2026-05-14T10:00:00Z"),
                    LastAtUtc: DateTimeOffset.Parse("2026-05-14T11:00:00Z"))
            ],
            Limit: 50,
            TotalActionCount: 2);

        var csv = ReportCsvExporter.ExportOperatorActionReport(report, new ReportCsvContext(
            "ru",
            BranchLocalTime.ResolveZone("Asia/Dushanbe"),
            new Dictionary<Guid, string> { [ManagerId] = "Manager, \"One\"" },
            new Dictionary<Guid, string>()));

        Assert.Contains("\"Manager, \"\"One\"\"\"", csv);
        Assert.Contains("Возврат по чеку,Выполнено,2,2026-05-14 15:00,2026-05-14 16:00", csv);
    }

    // Выгрузка «Выручки» — всё, что владелец видит на экране: иначе сверять таблицу с экраном нечем.
    [Fact]
    public void ExportRevenue_CarriesEveryFigureOfTheScreen()
    {
        var day = new DateOnly(2026, 7, 29);
        static MoneyDto Money(long minorUnits) => new("TJS", minorUnits);
        var report = new OrganizationAdminRevenueReportDto(
            new OrganizationAdminReportPeriodDto(day, day, "Asia/Dushanbe",
                DateTimeOffset.Parse("2026-07-28T19:00:00Z"), DateTimeOffset.Parse("2026-07-29T19:00:00Z")),
            Money(7_000), Money(-500), Money(6_500), Money(1_500), 3_600, Money(5_000), Money(0),
            new OrganizationAdminRevenueComparisonDto(Money(4_000), 2_500, 62.5m),
            [new("gameplay", Money(1_500)), new("pos", Money(5_000))],
            [new("cash", "cash", Money(3_000)), new("card_manual", "card_manual", Money(2_000))],
            [new(StaffUserId.ToString("D"), "Фаррух", Money(6_500))]);

        var lines = ReportCsvExporter.Export(report, Russian).Split("\r\n", StringSplitOptions.RemoveEmptyEntries);

        Assert.Equal(
        [
            "Раздел,Статья,Сумма,Валюта,С,По",
            "Итого,Выручка без вычета возвратов,70.00,TJS,2026-07-29,2026-07-29",
            "Итого,Возвраты,-5.00,TJS,2026-07-29,2026-07-29",
            "Итого,Чистая выручка,65.00,TJS,2026-07-29,2026-07-29",
            "Источник,Выручка за игру,15.00,TJS,2026-07-29,2026-07-29",
            "Источник,Товары и услуги,50.00,TJS,2026-07-29,2026-07-29",
            "К предыдущему периоду,Чистая выручка,40.00,TJS,2026-07-28,2026-07-28",
            "К предыдущему периоду,Расхождение,25.00,TJS,2026-07-29,2026-07-29",
            "Оплата товаров,Наличные,30.00,TJS,2026-07-29,2026-07-29",
            "Оплата товаров,Карта,20.00,TJS,2026-07-29,2026-07-29",
            "Сотрудники,Фаррух,65.00,TJS,2026-07-29,2026-07-29"
        ], lines);
    }

    // Служебные записи кассы и платежи читаются словами, а комментарий-формула в Excel не исполняется.
    [Fact]
    public void ExportCashOperations_NamesOperationsAndNeutralizesFormulas()
    {
        CashOperationReportRowDto Row(string source, string type, long amount, string reason) => new(
            Guid.NewGuid(), OrganizationId, BranchId, ShiftId, StaffUserId, source, type, new MoneyDto("TJS", amount), reason,
            DateTimeOffset.Parse("2026-05-14T12:00:00Z"));
        var report = new CashOperationReportResultDto(
            [
                Row("cash_movement", "cash_out", -1_000, "=HYPERLINK(1)"),
                Row("pos_payment", "payment", 2_500, "session checkout"),
                Row("ledger_entry", "top_up", 5_000, "")
            ],
            50, new MoneyDto("TJS", 7_500), new MoneyDto("TJS", -1_000), new MoneyDto("TJS", 6_500));

        var csv = ReportCsvExporter.ExportCashOperationReport(report, Russian);

        Assert.Contains("Фаррух,Изъятие,'=HYPERLINK(1),-10.00,TJS", csv);
        Assert.Contains("Фаррух,Оплата,Расчёт по сессии,25.00,TJS", csv);
        Assert.Contains("Пополнение", csv);
    }

    // Каждый код журнала уходит в выгрузку словами, на всех трёх языках; старые записи тоже.
    [Theory]
    [InlineData("ru")]
    [InlineData("en")]
    [InlineData("tg")]
    public void AuditAction_NamesEveryServerActionAndTheLegacySpellings(string locale)
    {
        var context = new ReportCsvContext(locale, TimeZoneInfo.Utc, new Dictionary<Guid, string>(), new Dictionary<Guid, string>());
        var codes = typeof(AuditActionNames).GetFields()
            .Where(field => field.IsLiteral)
            .Select(field => (string)field.GetRawConstantValue()!)
            .Concat(["pos.sale.create", "pos.sale.refund", "pos.sale.void", "session.start", "session.extend", "session.end", "identity.staff.create"]);

        Assert.Equal([], codes.Where(code => context.AuditAction(code) == code || context.AuditAction(code).StartsWith("audit.", StringComparison.Ordinal)).ToArray());
        Assert.Equal("что-то.новое", context.AuditAction("что-то.новое"));
    }
}
