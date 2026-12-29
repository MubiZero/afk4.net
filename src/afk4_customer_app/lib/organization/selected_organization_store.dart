import 'dart:convert';

import 'package:shared_preferences/shared_preferences.dart';

import 'organization.dart';

/// Запоминает выбранный клуб между запусками: спрашивать его при каждом открытии приложения —
/// то же, что спрашивать логин заново.
///
/// Хранится в обычных настройках, а не в защищённом хранилище: это не секрет, а предпочтение.
/// Токены сессии живут отдельно и в Keychain/Keystore.
class SelectedOrganizationStore {
  const SelectedOrganizationStore();

  static const String _key = 'afk4.player.selectedOrganization';

  /// Клуб, выбранный гостем до конца входа. Отдельно от клуба вошедшего: тот переживает выход из
  /// аккаунта, а устройство бывает общим.
  static const String _guestKey = 'afk4.player.guestOrganization';

  Future<Organization?> read() => _read(_key);

  Future<Organization?> readGuest() => _read(_guestKey);

  Future<Organization?> _read(String key) async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(key);
    if (raw == null) return null;
    try {
      return Organization.fromJson(jsonDecode(raw) as Map<String, dynamic>);
    } catch (_) {
      // Формат мог измениться между версиями приложения. Спросить клуб заново неприятно,
      // но лучше, чем падать на старте с непонятной ошибкой.
      await prefs.remove(key);
      return null;
    }
  }

  Future<void> write(Organization organization) => _write(_key, organization);

  Future<void> writeGuest(Organization organization) => _write(_guestKey, organization);

  Future<void> _write(String key, Organization organization) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(key, jsonEncode(organization.toJson()));
  }

  Future<void> clearGuest() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_guestKey);
  }

  Future<void> clear() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_key);
  }
}
