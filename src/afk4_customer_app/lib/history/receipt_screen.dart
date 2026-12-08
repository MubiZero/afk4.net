import 'package:flutter/material.dart';

import '../l10n/locale_context.dart';
import '../api/contracts.dart';
import '../api/player_api_client.dart';
import '../format/date_time.dart';
import '../l10n/app_localizations.dart';
import '../money/money.dart';
import '../shell/load_failure.dart';
import '../shell/empty_state.dart';
import '../shell/skeleton.dart';
import '../theme/space.dart';
import '../shell/app_scaffold.dart';

/// Чек одного визита: время, покупки и итог.
class ReceiptScreen extends StatefulWidget {
  const ReceiptScreen({
    super.key,
    required this.api,
    required this.sessionId,
    this.clock = DateTime.now,
  });

  final PlayerApiClient api;
  final String sessionId;
  final DateTime Function() clock;

  @override
  State<ReceiptScreen> createState() => _ReceiptScreenState();
}

enum _Load { loading, missing, failed, ready }

class _ReceiptScreenState extends State<ReceiptScreen> {
  _Load _state = _Load.loading;
  PlayerVisitReceiptDto? _receipt;

  @override
  void initState() {
    super.initState();
    _fetch();
  }

  Future<void> _fetch() async {
    try {
      final receipt = await widget.api.getVisitReceipt(widget.sessionId);
      if (!mounted) return;
      setState(() {
        _receipt = receipt;
        _state = _Load.ready;
      });
    } on PlayerApiException catch (error) {
      if (!mounted) return;
      // «Чека нет» и «не смогли загрузить» — разные новости: первое означает, что смотреть
      // нечего, второе — что стоит повторить позже.
      setState(() => _state = error.statusCode == 404 ? _Load.missing : _Load.failed);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);

    return Scaffold(
      appBar: nestedAppBar(context, title: l.customerReceiptTitle),
      body: switch (_state) {
        _Load.loading => ListSkeleton(rows: 1, rowHeight: 280, label: l.a11yLoadingReceipt),
        _Load.missing => EmptyState(
          icon: Icons.receipt_long_outlined,
          title: l.customerReceiptNotFound,
        ),
        _Load.failed => LoadFailure(message: l.customerReceiptLoadError, onRetry: _fetch),
        _Load.ready => _ReceiptBody(receipt: _receipt!, now: widget.clock()),
      },
    );
  }
}

class _ReceiptBody extends StatelessWidget {
  const _ReceiptBody({required this.receipt, required this.now});

  final PlayerVisitReceiptDto receipt;
  final DateTime now;

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final theme = Theme.of(context);
    final locale = context.languageCode;
    String money(int minorUnits) => formatMoney(minorUnits, receipt.currencyCode, locale: locale);

    return ListView(
      padding: const EdgeInsets.all(Space.s4),
      children: [
        Card(
          child: Padding(
            padding: const EdgeInsets.all(Space.s4),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Text(receipt.receiptNumber, style: theme.textTheme.titleMedium),
                    Text(
                      formatDateTime(l, receipt.createdAtUtc, locale, now: now),
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: theme.colorScheme.onSurfaceVariant,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: Space.s1),
                Text(
                  '${receipt.seatName} · '
                  '${formatVisitDuration(l, receipt.startedAtUtc, receipt.endedAtUtc, now: now)}',
                  style: theme.textTheme.bodyMedium?.copyWith(
                    color: theme.colorScheme.onSurfaceVariant,
                  ),
                ),
                const Divider(height: Space.s6),
                _Row(label: l.customerReceiptTime, value: money(receipt.timeChargeMinorUnits)),
                for (final line in receipt.posLines)
                  _Row(
                    label: l.customerCommonLineQuantity(line.productName, '${line.quantity}'),
                    value: money(line.lineTotalMinorUnits),
                  ),
                const Divider(height: Space.s6),
                _Row(
                  label: l.customerReceiptTotal,
                  value: money(receipt.grandTotalMinorUnits),
                  emphasized: true,
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }
}

class _Row extends StatelessWidget {
  const _Row({required this.label, required this.value, this.emphasized = false});

  final String label;
  final String value;
  final bool emphasized;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final style = emphasized ? theme.textTheme.titleMedium : theme.textTheme.bodyMedium;

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: Space.s1),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Expanded(
            child: Text(
              label,
              style: emphasized
                  ? style
                  : style?.copyWith(color: theme.colorScheme.onSurfaceVariant),
            ),
          ),
          Text(value, style: style),
        ],
      ),
    );
  }
}
