import 'package:flutter/material.dart';

import '../l10n/locale_context.dart';
import '../api/contracts.dart';
import '../api/player_api_client.dart';
import '../format/date_time.dart';
import '../l10n/app_localizations.dart';
import '../money/money.dart';
import 'cursor_list.dart';
import 'cursor_list_view.dart';
import '../theme/space.dart';

/// Покупки в баре: когда, что и на сколько.
class PurchasesTab extends StatefulWidget {
  const PurchasesTab({super.key, required this.api, this.onRefresh});

  final PlayerApiClient api;

  /// Что ещё перечитать тем же жестом «потянуть вниз» — остаток над списком. Раньше жест
  /// обновлял только сам список, а цифра баланса над ним оставалась прежней.
  final Future<void> Function()? onRefresh;

  @override
  State<PurchasesTab> createState() => _PurchasesTabState();
}

class _PurchasesTabState extends State<PurchasesTab> {
  late final CursorListController<PlayerPurchaseDto> _list = CursorListController(
    (cursor) => widget.api.getPurchases(cursor: cursor),
  );

  @override
  void dispose() {
    _list.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    return CursorListView<PlayerPurchaseDto>(
      controller: _list,
      onRefresh: widget.onRefresh,
      loadingLabel: l.a11yLoadingPurchases,
      errorText: l.customerHistoryPurchasesError,
      emptyText: l.customerHistoryNoPurchases,
      emptyIcon: Icons.local_cafe_outlined,
      itemBuilder: (context, purchase) => _PurchaseCard(purchase: purchase),
    );
  }
}

class _PurchaseCard extends StatelessWidget {
  const _PurchaseCard({required this.purchase});

  final PlayerPurchaseDto purchase;

  @override
  Widget build(BuildContext context) {
    final l = L.of(context);
    final theme = Theme.of(context);
    final locale = context.languageCode;

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(Space.s4),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text(
                  formatDateTime(l, purchase.createdAtUtc, locale),
                  style: theme.textTheme.bodyMedium?.copyWith(
                    color: theme.colorScheme.onSurfaceVariant,
                  ),
                ),
                Text(
                  formatMoney(purchase.totalMinorUnits, purchase.currencyCode, locale: locale),
                  style: theme.textTheme.titleMedium,
                ),
              ],
            ),
            const SizedBox(height: Space.s2),
            for (final line in purchase.lines)
              Text(
                l.customerCommonLineQuantity(line.productName, '${line.quantity}'),
                style: theme.textTheme.bodyMedium,
              ),
          ],
        ),
      ),
    );
  }
}
